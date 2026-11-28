import { desc, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import Stripe from 'stripe';
import { ZodError } from 'zod';
import { projectInput } from '../shared/projects';
import type { Project } from '../shared/projects';
import { auth, currentUser, relyingParty } from './auth';
import type { ApiEnvironment } from './auth';
import { insertedId, openDatabase } from './database';
import { githubWebhook, projectGitHub } from './github';
import { projects, webhookEvents } from './schema';

export const app = new Hono<ApiEnvironment>().basePath('/api');

app.use('*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
});

app.onError((error, c) => {
  if (error instanceof HTTPException)
    return c.json({ error: error.message }, error.status);
  if (error instanceof ZodError || error instanceof SyntaxError) {
    return c.json({ error: '入力内容を確認してください。' }, 400);
  }
  console.error({
    message: 'API request failed',
    path: c.req.path,
    error: error.name,
  });
  return c.json({ error: 'サーバーで処理できませんでした。' }, 500);
});
app.notFound((c) => c.json({ error: 'APIが見つかりません。' }, 404));
app.get('/health', (c) => c.json({ status: 'ok' }));

const stripe = new Stripe('unused_for_webhook_verification', {
  httpClient: Stripe.createFetchHttpClient(),
});
const stripeCrypto = Stripe.createSubtleCryptoProvider();

app.use('/webhooks/stripe', bodyLimit({ maxSize: 1024 * 1024 }));
app.post('/webhooks/stripe', async (c) => {
  const secret = c.env.STRIPE_WEBHOOK_SECRET;
  if (!secret)
    return c.json({ error: 'Stripe Webhookが構成されていません。' }, 503);
  const signature = c.req.header('Stripe-Signature');
  if (!signature) return c.json({ error: '署名が必要です。' }, 400);
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      await c.req.text(),
      signature,
      secret,
      undefined,
      stripeCrypto,
    );
  } catch {
    return c.json({ error: 'Webhookの署名を検証できませんでした。' }, 400);
  }
  const database = await openDatabase(c.env);
  if (!database)
    return c.json({ error: 'データベースが構成されていません。' }, 503);
  try {
    const now = new Date();
    await database.db
      .insert(webhookEvents)
      .values({
        provider: 'stripe',
        externalId: event.id,
        eventType: event.type,
        createdAt: now,
        updatedAt: now,
      })
      .onDuplicateKeyUpdate({ set: { id: sql`${webhookEvents.id}` } });
    return c.json({ received: true });
  } finally {
    await database.close();
  }
});

app.use('/webhooks/github', bodyLimit({ maxSize: 1024 * 1024 }));
app.route('/webhooks', githubWebhook);

app.use('*', bodyLimit({ maxSize: 64 * 1024 }));
app.use('/auth/*', async (c, next) => {
  const database = await openDatabase(c.env);
  if (!database)
    return c.json({ error: 'データベースが構成されていません。' }, 503);
  c.set('db', database.db);
  try {
    await next();
  } finally {
    await database.close();
  }
});
app.route('/auth', auth);
app.route('/projects', projectGitHub);

app.get('/projects', async (c) => {
  const database = await openDatabase(c.env);
  if (!database)
    return c.json({ error: 'データベースが構成されていません。' }, 503);
  try {
    const rows = await database.db
      .select({
        id: projects.id,
        title: projects.title,
        description: projects.description,
        category: projects.category,
        budget: projects.budget,
        deadline: projects.deadline,
        createdAt: projects.createdAt,
      })
      .from(projects)
      .orderBy(desc(projects.createdAt), desc(projects.id))
      .limit(100);
    return c.json({
      projects: rows.map((row): Project => ({
        ...projectInput.parse(row),
        id: String(row.id),
        createdAt: row.createdAt.toISOString(),
      })),
    });
  } finally {
    await database.close();
  }
});

app.post('/projects', async (c) => {
  relyingParty(c);
  const database = await openDatabase(c.env);
  if (!database)
    return c.json({ error: 'データベースが構成されていません。' }, 503);
  c.set('db', database.db);
  try {
    const user = await currentUser(c);
    if (!user)
      return c.json({ error: '案件を登録するにはログインしてください。' }, 401);
    const input = projectInput.parse(await c.req.json());
    const now = new Date();
    const result = await database.db.insert(projects).values({
      ...input,
      userId: user.id,
      createdAt: now,
      updatedAt: now,
    });
    return c.json(
      {
        project: {
          ...input,
          id: String(insertedId(result)),
          createdAt: now.toISOString(),
        } satisfies Project,
      },
      201,
    );
  } finally {
    await database.close();
  }
});

export default {
  fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path === '/api' || path.startsWith('/api/'))
      return app.fetch(request, env, ctx);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<ApiEnvironment['Bindings']>;
