import assert from 'node:assert/strict'
import {
  createECDH,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
} from 'node:crypto'
import { test } from 'node:test'
import { createConnection } from 'mysql2/promise'
import { localDatabaseUrl } from '../scripts/database-url'
import { app } from '../src/worker'
import { insertedId, openDatabase } from '../src/worker/database'
import { users } from '../src/worker/schema'

const origin = 'http://localhost:8787'
const secret = 'whsec_' + randomUUID()
const env = {
  DATABASE_URL: localDatabaseUrl(),
  STRIPE_WEBHOOK_SECRET: secret,
}

function post(
  path: string,
  input: unknown,
  headers?: Record<string, string>,
  requestOrigin = origin,
) {
  return app.request(
    requestOrigin + path,
    {
      method: 'POST',
      body: JSON.stringify(input),
      headers: {
        'Content-Type': 'application/json',
        Origin: requestOrigin,
        ...headers,
      },
    },
    env,
  )
}

function registrationCredential(challenge: string, requestOrigin = origin) {
  const id = randomBytes(32)
  const publicKey = createECDH('prime256v1').generateKeys()
  // COSE EC2 / ES256 key, using the two coordinates of the uncompressed P-256 point.
  const coseKey = Buffer.concat([
    Buffer.from('a5010203262001215820', 'hex'),
    publicKey.subarray(1, 33),
    Buffer.from('225820', 'hex'),
    publicKey.subarray(33),
  ])
  const authenticatorData = Buffer.concat([
    createHash('sha256').update(new URL(requestOrigin).hostname).digest(),
    Buffer.from([0x45]), // User present, user verified, attested credential data.
    Buffer.alloc(20), // Initial counter and AAGUID.
    Buffer.from([0, id.length]),
    id,
    coseKey,
  ])
  // CBOR map with fmt: "none", attStmt: {}, and the binary authData.
  const attestationObject = Buffer.concat([
    Buffer.from(
      'a363666d74646e6f6e656761747453746d74a068617574684461746158',
      'hex',
    ),
    Buffer.from([authenticatorData.length]),
    authenticatorData,
  ]).toString('base64url')
  const clientDataJSON = Buffer.from(
    JSON.stringify({
      type: 'webauthn.create',
      challenge,
      origin: requestOrigin,
    }),
  ).toString('base64url')
  return {
    id: id.toString('base64url'),
    rawId: id.toString('base64url'),
    type: 'public-key',
    clientExtensionResults: {},
    response: { attestationObject, clientDataJSON },
  }
}

test('serves seeded projects without duplicates after repeat seeding', async () => {
  const response = await app.request('/api/projects', {}, env)
  assert.equal(response.status, 200)
  const { projects } = (await response.json()) as {
    projects: Array<{ title: string; sample?: boolean }>
  }
  for (const title of [
    '自治体イベントを探せる地図',
    '小さなチームのAI議事録',
    '写真家向けポートフォリオのデザイン',
    'オープンデータのCSV検証ツール',
  ]) {
    const matching = projects.filter((project) => project.title === title)
    assert.equal(matching.length, 1)
    assert.equal(matching[0].sample, undefined)
  }
})

test('queries TiDB over HTTPS and commits or rolls back through the official driver', async (t) => {
  const statements: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://http-db.example.invalid/v1beta/sql')
    assert.equal(new Headers(init.headers).get('TiDB-Database'), 'vibeforge')
    const { query } = JSON.parse(String(init.body)) as { query: string }
    statements.push(query)
    const body = query.startsWith('select')
      ? {
          types: [
            { name: 'id', type: 'UNSIGNED BIGINT' },
            { name: 'title', type: 'VARCHAR' },
            { name: 'description', type: 'TEXT' },
            { name: 'category', type: 'VARCHAR' },
            { name: 'budget', type: 'UNSIGNED BIGINT' },
            { name: 'deadline', type: 'VARCHAR' },
            { name: 'created_at', type: 'DATETIME' },
          ],
          rows: [
            [
              '42',
              'HTTPS project',
              'Example',
              'Webアプリ',
              '1000',
              '2026-12-10',
              '2026-11-28 00:00:00.000',
            ],
          ],
        }
      : query.startsWith('insert')
        ? { rowsAffected: 1, sLastInsertID: '9007199254740993' }
        : {}
    return Response.json(body, { headers: { 'TiDB-Session': 'test-session' } })
  })

  const cloudEnv = {
    TIDB_DATABASE_URL: 'mysql://test:password@db.example.invalid/vibeforge',
  }
  const response = await app.request('/api/projects', {}, cloudEnv)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), {
    projects: [
      {
        id: '42',
        title: 'HTTPS project',
        description: 'Example',
        category: 'Webアプリ',
        budget: 1000,
        deadline: '2026-12-10',
        createdAt: '2026-11-28T00:00:00.000Z',
      },
    ],
  })

  const database = await openDatabase(cloudEnv)
  assert.ok(database)
  const now = new Date()
  const id = await database.db.transaction(async (tx) =>
    insertedId(
      await tx.insert(users).values({
        email: 'test@example.invalid',
        webauthnUserId: 'test',
        createdAt: now,
        updatedAt: now,
      }),
    ),
  )
  assert.equal(id, 9007199254740993n)
  await assert.rejects(
    database.db.transaction(async () => {
      throw new Error('abort')
    }),
    /abort/,
  )
  assert.equal(statements[1], 'BEGIN')
  assert.match(statements[2], /^insert into/)
  assert.deepEqual(statements.slice(3), ['COMMIT', 'BEGIN', 'ROLLBACK'])
})

test('requires a valid email and records new Passkey registrations as mock verified', async () => {
  assert.equal((await post('/api/auth/register/options', {})).status, 400)
  assert.equal(
    (await post('/api/auth/register/options', { email: 'not-an-email' }))
      .status,
    400,
  )
  assert.equal(
    (
      await post(
        '/api/auth/login/options',
        {},
        { Origin: 'https://other.example' },
      )
    ).status,
    403,
  )
  assert.equal(
    (
      await post(
        '/api/auth/login/options',
        {},
        {
          Origin: 'http://localhost:3000',
          'X-Forwarded-Host': 'localhost:3000',
        },
      )
    ).status,
    403,
  )
  assert.equal((await post('/api/projects', {})).status, 401)

  const email = 'integration-' + randomUUID() + '@example.invalid'
  const db = await createConnection(env.DATABASE_URL)
  try {
    const options = await post('/api/auth/register/options', { email })
    assert.equal(options.status, 200)
    const { challenge } = (await options.json()) as { challenge: string }
    const body = { challenge, credential: registrationCredential(challenge) }
    const registration = await post('/api/auth/register/verify', body)
    assert.equal(registration.status, 201)
    const cookie = registration.headers.get('Set-Cookie')
    assert.ok(cookie?.includes('HttpOnly'))
    const [users] = await db.execute(
      'SELECT email_verification_status FROM users WHERE email = ?',
      [email],
    )
    assert.deepEqual(users, [{ email_verification_status: 'mock_verified' }])
    assert.equal((await post('/api/auth/register/verify', body)).status, 400)
  } finally {
    for (const table of ['passkeys', 'sessions']) {
      await db.execute(
        'DELETE FROM ' +
          table +
          ' WHERE user_id IN (SELECT id FROM users WHERE email = ?)',
        [email],
      )
    }
    await db.execute('DELETE FROM users WHERE email = ?', [email])
    await db.execute('DELETE FROM webauthn_challenges WHERE email = ?', [email])
    await db.end()
  }
})

test('uses the HTTPS request hostname for passkeys and issues a secure session cookie', async () => {
  const productionOrigin = 'https://vibeforge.example'
  const email = 'integration-' + randomUUID() + '@example.invalid'
  const db = await createConnection(env.DATABASE_URL)
  try {
    const options = await post(
      '/api/auth/register/options',
      { email },
      undefined,
      productionOrigin,
    )
    assert.equal(options.status, 200)
    const { challenge, rp } = (await options.json()) as {
      challenge: string
      rp: { id: string }
    }
    assert.equal(rp.id, 'vibeforge.example')
    const registration = await post(
      '/api/auth/register/verify',
      {
        challenge,
        credential: registrationCredential(challenge, productionOrigin),
      },
      undefined,
      productionOrigin,
    )
    assert.equal(registration.status, 201)
    const cookie = registration.headers.get('Set-Cookie') ?? ''
    assert.match(cookie, /^__Host-vibeforge_session=/)
    assert.match(cookie, /; Secure\b/i)
    const session = await app.request(
      productionOrigin + '/api/auth/session',
      { headers: { Cookie: cookie.split(';', 1)[0] } },
      env,
    )
    assert.deepEqual(await session.json(), { user: { email } })
  } finally {
    await db.execute(
      'DELETE FROM passkeys WHERE user_id IN (SELECT id FROM users WHERE email = ?)',
      [email],
    )
    await db.execute(
      'DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email = ?)',
      [email],
    )
    await db.execute('DELETE FROM users WHERE email = ?', [email])
    await db.execute('DELETE FROM webauthn_challenges WHERE email = ?', [email])
    await db.end()
  }
})

test('rejects invalid Stripe signatures and records a signed replay only once', async () => {
  const id = 'evt_' + randomUUID()
  const event = {
    id,
    type: 'payment_intent.succeeded',
    object: 'event',
    data: { object: {} },
  }
  const timestamp = Math.floor(Date.now() / 1000)
  const signature = createHmac('sha256', secret)
    .update(timestamp + '.' + JSON.stringify(event))
    .digest('hex')
  const send = (signature: string) =>
    post('/api/webhooks/stripe', event, {
      'Stripe-Signature': `t=${timestamp},v1=${signature}`,
    })
  const db = await createConnection(env.DATABASE_URL)
  try {
    assert.equal((await send('invalid')).status, 400)
    assert.equal((await send(signature)).status, 200)
    assert.equal((await send(signature)).status, 200)
    const [events] = await db.execute(
      'SELECT event_type FROM webhook_events WHERE external_id = ?',
      [id],
    )
    assert.deepEqual(events, [{ event_type: event.type }])
  } finally {
    await db.execute('DELETE FROM webhook_events WHERE external_id = ?', [id])
    await db.end()
  }
})
