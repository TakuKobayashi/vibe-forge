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

const origin = 'http://localhost:8787'
const secret = 'whsec_' + randomUUID()
const env = {
  APP_ORIGIN: origin,
  DATABASE_URL: localDatabaseUrl(),
  STRIPE_WEBHOOK_SECRET: secret,
}

function post(path: string, input: unknown, headers?: Record<string, string>) {
  return app.request(
    path,
    {
      method: 'POST',
      body: JSON.stringify(input),
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        ...headers,
      },
    },
    env,
  )
}

function registrationCredential(challenge: string) {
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
    createHash('sha256').update('localhost').digest(),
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
    JSON.stringify({ type: 'webauthn.create', challenge, origin }),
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
