import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { randomInt } from 'node:crypto';
import { and, asc, eq, gt, isNull, lt, lte, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { affectedRows, insertedId, isDuplicateEntry } from './database';
import type { Bindings, Database } from './database';
import {
  emailAuthChallenges,
  passkeys,
  sessions,
  users,
  webauthnChallenges,
} from './schema';

export type ApiEnvironment = {
  Bindings: Bindings;
  Variables: { db: Database };
};
const lifetime = 60 * 60 * 24 * 7;
const challengeLifetimeMs = 5 * 60 * 1000;
const otpAttempts = 5;
const emailInput = z.object({
  email: z.string().trim().toLowerCase().max(254).email(),
});
const loginInput = emailInput.partial();
const challengeInput = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const emailCodeInput = z.object({
  token: challengeInput,
  code: z.string().regex(/^\d{6}$/),
});
const enrollmentInput = z.object({ proof: challengeInput });
const removalInput = z.object({
  id: z
    .string()
    .regex(/^[1-9]\d{0,19}$/)
    .transform(BigInt)
    .refine((id) => id <= 18446744073709551615n),
});
const base64Url = z.string().regex(/^[A-Za-z0-9_-]+$/);
const credentialInput = z.object({
  id: base64Url.max(1024),
  rawId: base64Url.max(1024),
  type: z.literal('public-key'),
  clientExtensionResults: z.object({}).passthrough(),
});
const registrationInput = z.object({
  challenge: challengeInput,
  credential: credentialInput.extend({
    response: z.object({
      clientDataJSON: base64Url,
      attestationObject: base64Url,
      transports: z
        .array(
          z.enum([
            'ble',
            'cable',
            'hybrid',
            'internal',
            'nfc',
            'smart-card',
            'usb',
          ]),
        )
        .optional(),
    }),
  }),
});
const authenticationInput = z.object({
  challenge: challengeInput,
  credential: credentialInput.extend({
    response: z.object({
      clientDataJSON: base64Url,
      authenticatorData: base64Url,
      signature: base64Url,
      userHandle: base64Url.optional(),
    }),
  }),
});

function relyingParty(c: Context<ApiEnvironment>) {
  const url = new URL(c.req.url);
  if (
    url.protocol !== 'https:' &&
    (url.protocol !== 'http:' || url.hostname !== 'localhost')
  ) {
    throw new HTTPException(403, {
      message:
        'パスキーを使うにはHTTPSで開いてください。ローカル開発では http://localhost:3000 を使えます。',
    });
  }
  if (c.req.header('Origin') !== url.origin) {
    throw new HTTPException(403, { message: '許可されていないオリジンです。' });
  }
  return { origin: url.origin, rpID: url.hostname };
}

const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
const decode = (encoded: string) =>
  new Uint8Array(Buffer.from(encoded, 'base64url'));
const randomBytes = () => crypto.getRandomValues(new Uint8Array(32));
const digest = async (value: string) =>
  Buffer.from(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)),
  ).toString('hex');
const cookieName = (c: Context<ApiEnvironment>) =>
  new URL(c.req.url).protocol === 'https:'
    ? '__Host-vibeforge_session'
    : 'vibeforge_session';

function sessionCookie(
  c: Context<ApiEnvironment>,
  token: string,
  maxAge: number,
) {
  const name = cookieName(c);
  setCookie(c, name, token, {
    httpOnly: true,
    secure: name.startsWith('__Host-'),
    sameSite: 'Lax',
    path: '/',
    maxAge,
  });
}

export async function currentUser(c: Context<ApiEnvironment>) {
  const token = getCookie(c, cookieName(c));
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const [user] = await c.var.db
    .select({ id: users.id, email: users.email })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.tokenDigest, await digest(token)),
        gt(sessions.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return user ?? null;
}

async function consumeChallenge(
  db: Database,
  challenge: string,
  kind: 'enroll' | 'login',
) {
  const where = and(
    eq(webauthnChallenges.challenge, challenge),
    eq(webauthnChallenges.kind, kind),
    gt(webauthnChallenges.expiresAt, new Date()),
  );
  const [record] = await db
    .select()
    .from(webauthnChallenges)
    .where(where)
    .limit(1);
  if (record) {
    const result = await db.delete(webauthnChallenges).where(where);
    if (affectedRows(result) === 1) return record;
  }
  throw new HTTPException(400, {
    message: '認証の有効期限が切れました。操作をやり直してください。',
  });
}

async function saveChallenge(
  db: Database,
  challenge: string,
  kind: 'enroll' | 'login',
  email?: string,
  webauthnUserId?: string,
) {
  const now = new Date();
  await db
    .delete(webauthnChallenges)
    .where(lte(webauthnChallenges.expiresAt, now))
    .limit(100);
  await db.insert(webauthnChallenges).values({
    challenge,
    kind,
    email,
    webauthnUserId,
    expiresAt: new Date(+now + challengeLifetimeMs),
    createdAt: now,
    updatedAt: now,
  });
}

async function verified<T>(verify: () => Promise<T>) {
  try {
    return await verify();
  } catch {
    throw new HTTPException(400, {
      message: 'パスキーを確認できませんでした。操作をやり直してください。',
    });
  }
}

const makeSession = async (token: string, userId: bigint, now: Date) => ({
  userId,
  tokenDigest: await digest(token),
  expiresAt: new Date(+now + lifetime * 1000),
  createdAt: now,
  updatedAt: now,
});

export async function startSession(c: Context<ApiEnvironment>, userId: bigint) {
  const token = encode(randomBytes());
  await c.var.db
    .insert(sessions)
    .values(await makeSession(token, userId, new Date()));
  sessionCookie(c, token, lifetime);
}

export const auth = new Hono<ApiEnvironment>();

function isLocalDevelopment(c: Context<ApiEnvironment>) {
  return (
    new URL(c.req.url).hostname === 'localhost' && !c.env.TIDB_DATABASE_URL
  );
}

function requireMockEmail(c: Context<ApiEnvironment>) {
  if (!isLocalDevelopment(c)) {
    throw new HTTPException(503, {
      message: 'メールでの本人確認は現在ローカル開発環境で利用できます。',
    });
  }
}

auth.get('/session', async (c) => {
  const user = await currentUser(c);
  return c.json({
    user: user ? { email: user.email } : null,
    emailCodeAvailable: isLocalDevelopment(c),
  });
});

auth.post('/email/request', async (c) => {
  relyingParty(c);
  requireMockEmail(c);
  const { email } = emailInput.parse(await c.req.json());
  const now = new Date();
  const token = encode(randomBytes());
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  await c.var.db
    .delete(emailAuthChallenges)
    .where(lte(emailAuthChallenges.expiresAt, now))
    .limit(100);
  await c.var.db.insert(emailAuthChallenges).values({
    email,
    tokenDigest: await digest(token),
    codeDigest: await digest(token + code),
    expiresAt: new Date(+now + challengeLifetimeMs),
    createdAt: now,
    updatedAt: now,
  });
  return c.json({ token, mockCode: code });
});

auth.post('/email/verify', async (c) => {
  relyingParty(c);
  requireMockEmail(c);
  const { token, code } = emailCodeInput.parse(await c.req.json());
  const now = new Date();
  const proof = encode(randomBytes());
  const codeDigest = await digest(token + code);
  const eligible = and(
    eq(emailAuthChallenges.tokenDigest, await digest(token)),
    gt(emailAuthChallenges.expiresAt, now),
    lt(emailAuthChallenges.failedAttempts, otpAttempts),
  );
  const result = await c.var.db
    .update(emailAuthChallenges)
    .set({
      tokenDigest: await digest(proof),
      codeDigest: null,
      expiresAt: new Date(+now + challengeLifetimeMs),
      updatedAt: now,
    })
    .where(and(eligible, eq(emailAuthChallenges.codeDigest, codeDigest)));
  if (!affectedRows(result)) {
    await c.var.db
      .update(emailAuthChallenges)
      .set({
        failedAttempts: sql`${emailAuthChallenges.failedAttempts} + 1`,
        updatedAt: now,
      })
      .where(eligible);
    throw new HTTPException(400, {
      message:
        '確認コードが無効です。有効期限切れや入力上限の場合はコードを再発行してください。',
    });
  }
  return c.json({ proof });
});

auth.post('/register/options', async (c) => {
  const { rpID } = relyingParty(c);
  requireMockEmail(c);
  const { proof } = enrollmentInput.parse(await c.req.json());
  const now = new Date();
  const where = and(
    eq(emailAuthChallenges.tokenDigest, await digest(proof)),
    isNull(emailAuthChallenges.codeDigest),
    gt(emailAuthChallenges.expiresAt, now),
  );
  const [confirmed] = await c.var.db
    .select({ email: emailAuthChallenges.email })
    .from(emailAuthChallenges)
    .where(where)
    .limit(1);
  if (
    !confirmed ||
    !affectedRows(await c.var.db.delete(emailAuthChallenges).where(where))
  ) {
    throw new HTTPException(400, {
      message: 'メールの確認をやり直してください。',
    });
  }
  const { email } = confirmed;
  const [user] = await c.var.db
    .select({ id: users.id, handle: users.webauthnUserId })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  const credentials = user
    ? await c.var.db
        .select({ id: passkeys.credentialId })
        .from(passkeys)
        .where(eq(passkeys.userId, user.id))
    : [];
  const userID = user ? decode(user.handle) : randomBytes();
  const options = await generateRegistrationOptions({
    rpName: 'VibeForge',
    rpID,
    userID,
    userName: email,
    userDisplayName: `VibeForge (${email})`,
    excludeCredentials: credentials,
    attestationType: 'none',
    preferredAuthenticatorType: 'localDevice',
    authenticatorSelection: {
      residentKey: 'required',
      userVerification: 'required',
    },
  });
  await saveChallenge(
    c.var.db,
    options.challenge,
    'enroll',
    email,
    encode(userID),
  );
  return c.json({ options, existingAccount: Boolean(user) });
});

auth.post('/register/verify', async (c) => {
  const { origin, rpID } = relyingParty(c);
  requireMockEmail(c);
  const { challenge, credential } = registrationInput.parse(await c.req.json());
  const record = await consumeChallenge(c.var.db, challenge, 'enroll');
  if (!record.email || !record.webauthnUserId)
    throw new Error('Registration challenge lacks user information.');
  const email = record.email;
  const webauthnUserId = record.webauthnUserId;
  const verification = await verified(() =>
    verifyRegistrationResponse({
      response: credential,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    }),
  );
  if (!verification.verified || !verification.registrationInfo) {
    throw new HTTPException(400, {
      message: 'パスキーを登録できませんでした。',
    });
  }
  const key = verification.registrationInfo.credential;
  const credentialHash = await digest(key.id);
  const token = encode(randomBytes());
  const now = new Date();
  try {
    await c.var.db.transaction(async (tx) => {
      const [account] = await tx
        .select({ id: users.id, handle: users.webauthnUserId })
        .from(users)
        .where(eq(users.email, email))
        .limit(1)
        .for('update');
      if (account && account.handle !== webauthnUserId) {
        throw new HTTPException(409, {
          message:
            'アカウントの状態が変わりました。メールの確認をやり直してください。',
        });
      }
      const userId =
        account?.id ??
        insertedId(
          await tx.insert(users).values({
            email,
            webauthnUserId,
            emailVerificationStatus: 'mock_verified',
            createdAt: now,
            updatedAt: now,
          }),
        );
      await tx.insert(passkeys).values({
        userId,
        credentialId: key.id,
        credentialHash,
        publicKey: encode(key.publicKey),
        signCount: key.counter,
        transports: key.transports ?? [],
        createdAt: now,
        updatedAt: now,
      });
      await tx.insert(sessions).values(await makeSession(token, userId, now));
    });
  } catch (error) {
    if (isDuplicateEntry(error)) {
      throw new HTTPException(409, {
        message: 'このメールアドレスまたはパスキーは登録済みです。',
      });
    }
    throw error;
  }
  sessionCookie(c, token, lifetime);
  return c.json({ user: { email } }, 201);
});

auth.post('/login/options', async (c) => {
  const { rpID } = relyingParty(c);
  const body = await c.req.text();
  const { email } = loginInput.parse(body ? JSON.parse(body) : {});
  const local = isLocalDevelopment(c);
  const registeredPasskeys = c.var.db
    .select({ id: passkeys.credentialId })
    .from(passkeys);
  const credentials = email
    ? await registeredPasskeys
        .innerJoin(users, eq(users.id, passkeys.userId))
        .where(eq(users.email, email))
    : local
      ? await registeredPasskeys
      : undefined;
  if (local && !credentials?.length) {
    throw new HTTPException(400, {
      message:
        '使えるパスキーが見つかりません。メールコードで登録・端末追加を行ってください。',
    });
  }
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: 'required',
    allowCredentials: credentials?.length
      ? credentials
      : email
        ? [{ id: encode(randomBytes()) }]
        : undefined,
  });
  await saveChallenge(c.var.db, options.challenge, 'login', email);
  return c.json(options);
});

auth.post('/login/verify', async (c) => {
  const { origin, rpID } = relyingParty(c);
  const { challenge, credential: response } = authenticationInput.parse(
    await c.req.json(),
  );
  const { email: requestedEmail } = await consumeChallenge(
    c.var.db,
    challenge,
    'login',
  );
  const userHandle = response.response.userHandle;
  const discoverableLogin = !requestedEmail && !isLocalDevelopment(c);
  const [record] = await c.var.db
    .select({
      key: passkeys,
      email: users.email,
      userHandle: users.webauthnUserId,
    })
    .from(passkeys)
    .innerJoin(users, eq(users.id, passkeys.userId))
    .where(eq(passkeys.credentialHash, await digest(response.id)))
    .limit(1);
  if (
    !record ||
    (requestedEmail && record.email !== requestedEmail) ||
    ((discoverableLogin || userHandle !== undefined) &&
      userHandle !== record.userHandle)
  ) {
    throw new HTTPException(400, {
      message: '登録済みのパスキーを確認できませんでした。',
    });
  }
  const { key, email } = record;
  const verification = await verified(() =>
    verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      credential: {
        id: key.credentialId,
        publicKey: decode(key.publicKey),
        counter: key.signCount,
      },
      requireUserVerification: true,
    }),
  );
  if (!verification.verified)
    throw new HTTPException(400, {
      message: 'パスキーでログインできませんでした。',
    });
  const token = encode(randomBytes());
  const now = new Date();
  await c.var.db.transaction(async (tx) => {
    const result = await tx
      .update(passkeys)
      .set({
        signCount: verification.authenticationInfo.newCounter,
        updatedAt: now,
      })
      .where(
        and(eq(passkeys.id, key.id), eq(passkeys.signCount, key.signCount)),
      );
    if (!affectedRows(result))
      throw new HTTPException(409, { message: '再度ログインしてください。' });
    await tx.insert(sessions).values(await makeSession(token, key.userId, now));
  });
  sessionCookie(c, token, lifetime);
  return c.json({ user: { email } });
});

auth.post('/logout', async (c) => {
  relyingParty(c);
  const token = getCookie(c, cookieName(c));
  if (token)
    await c.var.db
      .delete(sessions)
      .where(eq(sessions.tokenDigest, await digest(token)));
  sessionCookie(c, '', 0);
  return c.json({ user: null });
});

auth.get('/passkeys', async (c) => {
  const user = await currentUser(c);
  if (!user)
    throw new HTTPException(401, { message: 'ログインしてください。' });
  const keys = await c.var.db
    .select({ id: passkeys.id, createdAt: passkeys.createdAt })
    .from(passkeys)
    .where(eq(passkeys.userId, user.id))
    .orderBy(asc(passkeys.createdAt), asc(passkeys.id));
  return c.json({
    passkeys: keys.map((key) => ({
      id: String(key.id),
      createdAt: key.createdAt.toISOString(),
    })),
    canRemoveLast: isLocalDevelopment(c),
  });
});

auth.post('/passkeys/remove', async (c) => {
  relyingParty(c);
  const user = await currentUser(c);
  if (!user)
    throw new HTTPException(401, { message: 'ログインしてください。' });
  const { id } = removalInput.parse(await c.req.json());
  await c.var.db.transaction(async (tx) => {
    await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, user.id))
      .for('update');
    const where = eq(passkeys.userId, user.id);
    const keys = await tx
      .select({ id: passkeys.id })
      .from(passkeys)
      .where(where)
      .limit(2)
      .for('update');
    if (keys.length === 1 && keys[0].id === id && !isLocalDevelopment(c)) {
      throw new HTTPException(409, {
        message: 'ログインできるよう、パスキーを1件以上残してください。',
      });
    }
    if (
      !affectedRows(
        await tx.delete(passkeys).where(and(where, eq(passkeys.id, id))),
      )
    ) {
      throw new HTTPException(404, { message: 'パスキーが見つかりません。' });
    }
  });
  return c.json({ removed: true });
});

export { relyingParty };
