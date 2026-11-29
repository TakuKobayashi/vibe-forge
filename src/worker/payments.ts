import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import Stripe from 'stripe';
import { z } from 'zod';
import { currentUser, relyingParty } from './auth';
import type { ApiEnvironment } from './auth';
import { isDuplicateEntry, openDatabase } from './database';
import type { Bindings, Database } from './database';
import { projectPayments, projects, webhookEvents } from './schema';

const projectIdInput = z
  .string()
  .regex(/^[1-9][0-9]{0,19}$/)
  .transform(BigInt)
  .refine((id) => id <= 18446744073709551615n);
const stripeClient = (secret: string) =>
  new Stripe(secret, {
    httpClient: Stripe.createFetchHttpClient(),
    timeout: 10000,
  });
const webhookStripe = stripeClient('unused_for_webhook_verification');
const stripeCrypto = Stripe.createSubtleCryptoProvider();
const testKey = (env: Bindings) =>
  /^(?:sk|rk)_test_/.test(env.STRIPE_TEST_SECRET_KEY ?? '') &&
  env.STRIPE_WEBHOOK_SECRET
    ? env.STRIPE_TEST_SECRET_KEY
    : undefined;

async function latestPayment(db: Database, projectId: bigint) {
  const [payment] = await db
    .select()
    .from(projectPayments)
    .where(eq(projectPayments.projectId, projectId))
    .orderBy(desc(projectPayments.id))
    .limit(1);
  return payment;
}

export const payments = new Hono<ApiEnvironment>();
payments.use('/:projectId/payment', async (c, next) => {
  if (c.req.method === 'POST') relyingParty(c);
  const database = await openDatabase(c.env);
  if (!database)
    throw new HTTPException(503, {
      message: 'データベースが構成されていません。',
    });
  c.set('db', database.db);
  try {
    const user = await currentUser(c);
    if (!user)
      throw new HTTPException(401, { message: 'ログインしてください。' });
    const projectId = projectIdInput.parse(c.req.param('projectId'));
    const [project] = await database.db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.userId, user.id)))
      .limit(1);
    if (!project)
      throw new HTTPException(404, { message: '案件が見つかりません。' });
    await next();
  } finally {
    await database.close();
  }
});

payments.get('/:projectId/payment', async (c) => {
  const id = projectIdInput.parse(c.req.param('projectId'));
  const payment = await latestPayment(c.var.db, id);
  return c.json({
    available: !!testKey(c.env),
    status: payment?.status ?? null,
  });
});

payments.post('/:projectId/payment', async (c) => {
  const secret = testKey(c.env);
  if (!secret)
    throw new HTTPException(503, {
      message: 'Stripeのテスト決済が構成されていません。',
    });
  const projectId = projectIdInput.parse(c.req.param('projectId'));
  const origin = new URL(c.req.url).origin;
  const db = c.var.db;
  const payment = await db.transaction(async (tx) => {
    const [project] = await tx
      .select({ amount: projects.budget })
      .from(projects)
      .where(eq(projects.id, projectId))
      .for('update');
    if (!project)
      throw new HTTPException(404, { message: '案件が見つかりません。' });
    const existing = await latestPayment(tx, projectId);
    if (
      existing &&
      existing.status !== 'expired' &&
      existing.status !== 'canceled'
    )
      return existing;
    if (project.amount < 50 || project.amount > 99_999_999) {
      throw new HTTPException(400, {
        message: 'テスト決済に対応する予算は50円〜99,999,999円です。',
      });
    }
    const now = new Date();
    await tx.insert(projectPayments).values({
      projectId,
      amount: project.amount,
      reference: crypto.randomUUID(),
      origin,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    });
    return (await latestPayment(tx, projectId))!;
  });
  if (payment.status !== 'pending')
    throw new HTTPException(409, {
      message: 'この案件の仮押さえは既に完了しています。',
    });
  if (payment.checkoutUrl) return c.json({ url: payment.checkoutUrl });
  if (Date.now() - +payment.createdAt >= 23 * 60 * 60 * 1000)
    throw new HTTPException(409, {
      message:
        '前回のCheckoutの状態を確認できません。Stripeのイベントを確認してください。',
    });
  const metadata = { vibeforge_payment: payment.reference };
  let checkout: Stripe.Checkout.Session;
  try {
    checkout = await stripeClient(secret).checkout.sessions.create(
      {
        mode: 'payment',
        allowed_payment_method_types: ['card'],
        adaptive_pricing: { enabled: false },
        client_reference_id: payment.reference,
        line_items: [
          {
            price_data: {
              currency: 'jpy',
              unit_amount: payment.amount,
              product_data: { name: `VibeForge 案件 #${projectId}` },
            },
            quantity: 1,
          },
        ],
        payment_intent_data: { capture_method: 'manual', metadata },
        metadata,
        success_url: `${payment.origin}/?payment=${projectId}`,
        cancel_url: `${payment.origin}/?payment=${projectId}`,
      },
      { idempotencyKey: `vibeforge-${payment.reference}` },
    );
  } catch {
    throw new HTTPException(502, {
      message: 'Stripe Checkoutを開始できませんでした。再試行してください。',
    });
  }
  if (
    checkout.livemode ||
    !checkout.url ||
    !checkout.url.startsWith('https://checkout.stripe.com/')
  ) {
    throw new HTTPException(502, {
      message: 'StripeのテストCheckoutを確認できませんでした。',
    });
  }
  await db
    .update(projectPayments)
    .set({
      checkoutId: checkout.id,
      checkoutUrl: checkout.url,
      updatedAt: new Date(),
    })
    .where(eq(projectPayments.id, payment.id));
  return c.json({ url: checkout.url });
});

export const stripeWebhook = new Hono<ApiEnvironment>();
stripeWebhook.post('/stripe', async (c) => {
  const secret = c.env.STRIPE_WEBHOOK_SECRET;
  if (!secret)
    throw new HTTPException(503, {
      message: 'Stripe Webhookが構成されていません。',
    });
  const signature = c.req.header('Stripe-Signature');
  if (!signature) throw new HTTPException(400, { message: '署名が必要です。' });
  let event: Stripe.Event;
  try {
    event = await webhookStripe.webhooks.constructEventAsync(
      await c.req.text(),
      signature,
      secret,
      undefined,
      stripeCrypto,
    );
  } catch {
    throw new HTTPException(400, {
      message: 'Webhookの署名を検証できませんでした。',
    });
  }
  const database = await openDatabase(c.env);
  if (!database)
    throw new HTTPException(503, {
      message: 'データベースが構成されていません。',
    });
  try {
    await database.db.transaction(async (tx) => {
      const now = new Date();
      try {
        await tx.insert(webhookEvents).values({
          provider: 'stripe',
          externalId: event.id,
          eventType: event.type,
          createdAt: now,
          updatedAt: now,
        });
      } catch (error) {
        if (isDuplicateEntry(error)) return;
        throw error;
      }
      if (event.livemode !== false) return;
      if (event.type === 'checkout.session.expired') {
        const session = event.data.object;
        const reference = session.metadata?.vibeforge_payment;
        if (
          !reference ||
          session.amount_total === null ||
          session.currency !== 'jpy'
        )
          return;
        await tx
          .update(projectPayments)
          .set({ status: 'expired', updatedAt: now })
          .where(
            and(
              eq(projectPayments.reference, reference),
              eq(projectPayments.amount, session.amount_total),
              eq(projectPayments.status, 'pending'),
              or(
                isNull(projectPayments.checkoutId),
                eq(projectPayments.checkoutId, session.id),
              ),
            ),
          );
        return;
      }
      if (
        event.type !== 'payment_intent.amount_capturable_updated' &&
        event.type !== 'payment_intent.succeeded' &&
        event.type !== 'payment_intent.canceled'
      )
        return;
      const intent = event.data.object;
      const reference = intent.metadata?.vibeforge_payment;
      if (
        !reference ||
        intent.currency !== 'jpy' ||
        intent.capture_method !== 'manual'
      )
        return;
      const status =
        event.type === 'payment_intent.amount_capturable_updated' &&
        intent.status === 'requires_capture' &&
        intent.amount_capturable === intent.amount
          ? 'authorized'
          : event.type === 'payment_intent.succeeded' &&
              intent.status === 'succeeded' &&
              intent.amount_received === intent.amount
            ? 'paid'
            : event.type === 'payment_intent.canceled' &&
                intent.status === 'canceled'
              ? 'canceled'
              : null;
      if (!status) return;
      const eligible: Array<typeof projectPayments.$inferSelect.status> =
        status === 'authorized' ? ['pending'] : ['pending', 'authorized'];
      await tx
        .update(projectPayments)
        .set({ intentId: intent.id, status, updatedAt: now })
        .where(
          and(
            eq(projectPayments.reference, reference),
            eq(projectPayments.amount, intent.amount),
            inArray(projectPayments.status, eligible),
            or(
              isNull(projectPayments.intentId),
              eq(projectPayments.intentId, intent.id),
            ),
          ),
        );
    });
    return c.json({ received: true });
  } finally {
    await database.close();
  }
});
