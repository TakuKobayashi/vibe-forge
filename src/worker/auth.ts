import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server'
import { and, eq, gt, lte } from 'drizzle-orm'
import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import type { Bindings, Database } from './database'
import { passkeys, sessions, users, webauthnChallenges } from './schema'

export type ApiEnvironment = { Bindings: Bindings; Variables: { db: Database } }
const lifetime = 60 * 60 * 24 * 7
const emailInput = z.object({
  email: z.string().trim().toLowerCase().max(254).email(),
})
const challengeInput = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const base64Url = z.string().regex(/^[A-Za-z0-9_-]+$/)
const credentialInput = z.object({
  id: base64Url.max(1024),
  rawId: base64Url.max(1024),
  type: z.literal('public-key'),
  clientExtensionResults: z.object({}).passthrough(),
})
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
})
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
})

function relyingParty(c: Context<ApiEnvironment>) {
  if (!c.env.APP_ORIGIN)
    throw new HTTPException(503, { message: '認証が構成されていません。' })
  const url = new URL(c.env.APP_ORIGIN)
  if (
    url.protocol !== 'https:' &&
    (url.protocol !== 'http:' || url.hostname !== 'localhost')
  ) {
    throw new Error('APP_ORIGIN must use HTTPS outside localhost.')
  }
  if (c.req.header('Origin') !== url.origin) {
    throw new HTTPException(403, { message: '許可されていないオリジンです。' })
  }
  return { origin: url.origin, rpID: url.hostname }
}

const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url')
const decode = (encoded: string) =>
  new Uint8Array(Buffer.from(encoded, 'base64url'))
const randomBytes = () => crypto.getRandomValues(new Uint8Array(32))
const digest = async (value: string) =>
  Buffer.from(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)),
  ).toString('hex')
const cookieName = (c: Context<ApiEnvironment>) =>
  c.env.APP_ORIGIN?.startsWith('https:')
    ? '__Host-vibeforge_session'
    : 'vibeforge_session'

function sessionCookie(
  c: Context<ApiEnvironment>,
  token: string,
  maxAge: number,
) {
  const name = cookieName(c)
  setCookie(c, name, token, {
    httpOnly: true,
    secure: name.startsWith('__Host-'),
    sameSite: 'Lax',
    path: '/',
    maxAge,
  })
}

export async function currentUser(c: Context<ApiEnvironment>) {
  const token = getCookie(c, cookieName(c))
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null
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
    .limit(1)
  return user ?? null
}

async function consumeChallenge(
  db: Database,
  challenge: string,
  kind: 'register' | 'login',
) {
  const where = and(
    eq(webauthnChallenges.challenge, challenge),
    eq(webauthnChallenges.kind, kind),
    gt(webauthnChallenges.expiresAt, new Date()),
  )
  const [record] = await db
    .select()
    .from(webauthnChallenges)
    .where(where)
    .limit(1)
  if (record) {
    const [result] = await db.delete(webauthnChallenges).where(where)
    if (result.affectedRows === 1) return record
  }
  throw new HTTPException(400, {
    message: '認証の有効期限が切れました。操作をやり直してください。',
  })
}

async function saveChallenge(
  db: Database,
  challenge: string,
  kind: 'register' | 'login',
  email?: string,
  webauthnUserId?: string,
) {
  const now = new Date()
  await db
    .delete(webauthnChallenges)
    .where(lte(webauthnChallenges.expiresAt, now))
    .limit(100)
  await db.insert(webauthnChallenges).values({
    challenge,
    kind,
    email,
    webauthnUserId,
    expiresAt: new Date(+now + 300_000),
    createdAt: now,
    updatedAt: now,
  })
}

async function verified<T>(verify: () => Promise<T>) {
  try {
    return await verify()
  } catch {
    throw new HTTPException(400, {
      message: 'パスキーを確認できませんでした。操作をやり直してください。',
    })
  }
}

const makeSession = async (token: string, userId: bigint, now: Date) => ({
  userId,
  tokenDigest: await digest(token),
  expiresAt: new Date(+now + lifetime * 1000),
  createdAt: now,
  updatedAt: now,
})

export const auth = new Hono<ApiEnvironment>()

auth.get('/session', async (c) => {
  const user = await currentUser(c)
  return c.json({ user: user ? { email: user.email } : null })
})

auth.post('/register/options', async (c) => {
  const { rpID } = relyingParty(c)
  const { email } = emailInput.parse(await c.req.json())
  const userID = randomBytes()
  const options = await generateRegistrationOptions({
    rpName: 'VibeForge',
    rpID,
    userID,
    userName: email,
    attestationType: 'none',
    authenticatorSelection: {
      residentKey: 'required',
      userVerification: 'required',
    },
  })
  await saveChallenge(
    c.var.db,
    options.challenge,
    'register',
    email,
    encode(userID),
  )
  return c.json(options)
})

auth.post('/register/verify', async (c) => {
  const { origin, rpID } = relyingParty(c)
  const { challenge, credential } = registrationInput.parse(await c.req.json())
  const record = await consumeChallenge(c.var.db, challenge, 'register')
  if (!record.email || !record.webauthnUserId)
    throw new Error('Registration challenge lacks user information.')
  const email = record.email
  const webauthnUserId = record.webauthnUserId
  const verification = await verified(() =>
    verifyRegistrationResponse({
      response: credential,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    }),
  )
  if (!verification.verified || !verification.registrationInfo) {
    throw new HTTPException(400, {
      message: 'パスキーを登録できませんでした。',
    })
  }
  const key = verification.registrationInfo.credential
  const credentialHash = await digest(key.id)
  const token = encode(randomBytes())
  const now = new Date()
  try {
    await c.var.db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          email,
          webauthnUserId,
          emailVerificationStatus: 'mock_verified',
          createdAt: now,
          updatedAt: now,
        })
        .$returningId()
      await tx.insert(passkeys).values({
        userId: user.id,
        credentialId: key.id,
        credentialHash,
        publicKey: encode(key.publicKey),
        signCount: key.counter,
        transports: key.transports ?? [],
        createdAt: now,
        updatedAt: now,
      })
      await tx.insert(sessions).values(await makeSession(token, user.id, now))
    })
  } catch (error) {
    const cause = error instanceof Error ? (error.cause ?? error) : error
    if (
      typeof cause === 'object' &&
      cause &&
      'code' in cause &&
      cause.code === 'ER_DUP_ENTRY'
    ) {
      throw new HTTPException(409, {
        message: 'このメールアドレスまたはパスキーは登録済みです。',
      })
    }
    throw error
  }
  sessionCookie(c, token, lifetime)
  return c.json({ user: { email } }, 201)
})

auth.post('/login/options', async (c) => {
  const { rpID } = relyingParty(c)
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: 'required',
  })
  await saveChallenge(c.var.db, options.challenge, 'login')
  return c.json(options)
})

auth.post('/login/verify', async (c) => {
  const { origin, rpID } = relyingParty(c)
  const { challenge, credential: response } = authenticationInput.parse(
    await c.req.json(),
  )
  await consumeChallenge(c.var.db, challenge, 'login')
  const [record] = await c.var.db
    .select({
      key: passkeys,
      email: users.email,
      userHandle: users.webauthnUserId,
    })
    .from(passkeys)
    .innerJoin(users, eq(users.id, passkeys.userId))
    .where(eq(passkeys.credentialHash, await digest(response.id)))
    .limit(1)
  if (!record || response.response.userHandle !== record.userHandle) {
    throw new HTTPException(400, {
      message: '登録済みのパスキーを確認できませんでした。',
    })
  }
  const { key, email } = record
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
  )
  if (!verification.verified)
    throw new HTTPException(400, {
      message: 'パスキーでログインできませんでした。',
    })
  const token = encode(randomBytes())
  const now = new Date()
  await c.var.db.transaction(async (tx) => {
    const [result] = await tx
      .update(passkeys)
      .set({
        signCount: verification.authenticationInfo.newCounter,
        updatedAt: now,
      })
      .where(
        and(eq(passkeys.id, key.id), eq(passkeys.signCount, key.signCount)),
      )
    if (!result.affectedRows)
      throw new HTTPException(409, { message: '再度ログインしてください。' })
    await tx.insert(sessions).values(await makeSession(token, key.userId, now))
  })
  sessionCookie(c, token, lifetime)
  return c.json({ user: { email } })
})

auth.post('/logout', async (c) => {
  relyingParty(c)
  const token = getCookie(c, cookieName(c))
  if (token)
    await c.var.db
      .delete(sessions)
      .where(eq(sessions.tokenDigest, await digest(token)))
  sessionCookie(c, '', 0)
  return c.json({ user: null })
})

export { relyingParty }
