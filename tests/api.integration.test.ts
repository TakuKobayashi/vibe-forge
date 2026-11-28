import assert from 'node:assert/strict';
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
} from 'node:crypto';
import { test } from 'node:test';
import { createConnection } from 'mysql2/promise';
import { localDatabaseUrl } from '../scripts/database-url';
import { app } from '../src/worker';
import { insertedId, openDatabase } from '../src/worker/database';
import { users } from '../src/worker/schema';

const origin = 'http://localhost:8787';
const secret = 'whsec_' + randomUUID();
const env = {
  DATABASE_URL: localDatabaseUrl(),
  STRIPE_WEBHOOK_SECRET: secret,
};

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
  );
}

function virtualPasskey(challenge: string) {
  const id = randomBytes(32);
  const { publicKey, privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const jwk = publicKey.export({ format: 'jwk' });
  assert.ok(jwk.x && jwk.y);
  // COSE EC2 / ES256 key, using the two coordinates of the uncompressed P-256 point.
  const coseKey = Buffer.concat([
    Buffer.from('a5010203262001215820', 'hex'),
    Buffer.from(jwk.x, 'base64url'),
    Buffer.from('225820', 'hex'),
    Buffer.from(jwk.y, 'base64url'),
  ]);
  const authenticatorData = Buffer.concat([
    createHash('sha256').update(new URL(origin).hostname).digest(),
    Buffer.from([0x45]), // User present, user verified, attested credential data.
    Buffer.alloc(20), // Initial counter and AAGUID.
    Buffer.from([0, id.length]),
    id,
    coseKey,
  ]);
  // CBOR map with fmt: "none", attStmt: {}, and the binary authData.
  const attestationObject = Buffer.concat([
    Buffer.from(
      'a363666d74646e6f6e656761747453746d74a068617574684461746158',
      'hex',
    ),
    Buffer.from([authenticatorData.length]),
    authenticatorData,
  ]).toString('base64url');
  const clientDataJSON = Buffer.from(
    JSON.stringify({
      type: 'webauthn.create',
      challenge,
      origin,
    }),
  ).toString('base64url');
  return {
    id: id.toString('base64url'),
    rawId: id.toString('base64url'),
    type: 'public-key',
    clientExtensionResults: {},
    response: { attestationObject, clientDataJSON },
    assertion(challenge: string, requestOrigin: string, userHandle?: string) {
      const authenticatorData = Buffer.concat([
        createHash('sha256').update(new URL(requestOrigin).hostname).digest(),
        Buffer.from([0x05]),
        Buffer.alloc(4), // This authenticator does not implement a signature counter.
      ]);
      const clientData = Buffer.from(
        JSON.stringify({
          type: 'webauthn.get',
          challenge,
          origin: requestOrigin,
        }),
      );
      const signature = sign(
        'sha256',
        Buffer.concat([
          authenticatorData,
          createHash('sha256').update(clientData).digest(),
        ]),
        privateKey,
      );
      return {
        id: id.toString('base64url'),
        rawId: id.toString('base64url'),
        type: 'public-key',
        clientExtensionResults: {},
        response: {
          clientDataJSON: clientData.toString('base64url'),
          authenticatorData: authenticatorData.toString('base64url'),
          signature: signature.toString('base64url'),
          userHandle,
        },
      };
    },
  };
}

async function emailEnrollment(email: string) {
  const issued = await post('/api/auth/email/request', { email });
  assert.equal(issued.status, 200);
  const { token, mockCode } = (await issued.json()) as {
    token: string;
    mockCode: string;
  };
  const wrongCode = mockCode === '000000' ? '000001' : '000000';
  assert.equal(
    (await post('/api/auth/email/verify', { token, code: wrongCode })).status,
    400,
  );
  const verified = await post('/api/auth/email/verify', {
    token,
    code: mockCode,
  });
  assert.equal(verified.status, 200);
  const { proof } = (await verified.json()) as { proof: string };
  assert.equal(
    (await post('/api/auth/email/verify', { token, code: mockCode })).status,
    400,
  );
  const response = await post('/api/auth/register/options', { proof });
  assert.equal(response.status, 200);
  assert.equal(
    (await post('/api/auth/register/options', { proof })).status,
    400,
  );
  return (await response.json()) as {
    options: {
      challenge: string;
      rp: { id: string };
      user: { id: string; displayName: string };
      excludeCredentials: Array<{ id: string }>;
      authenticatorSelection: {
        authenticatorAttachment: string;
        residentKey: string;
        userVerification: string;
      };
      hints: string[];
    };
    existingAccount: boolean;
  };
}

async function deleteTestAccount(email: string) {
  const db = await createConnection(env.DATABASE_URL);
  try {
    for (const table of ['passkeys', 'sessions']) {
      await db.execute(
        'DELETE FROM ' +
          table +
          ' WHERE user_id IN (SELECT id FROM users WHERE email = ?)',
        [email],
      );
    }
    for (const table of [
      'users',
      'webauthn_challenges',
      'email_auth_challenges',
    ]) {
      await db.execute('DELETE FROM ' + table + ' WHERE email = ?', [email]);
    }
  } finally {
    await db.end();
  }
}

test('serves seeded projects without duplicates after repeat seeding', async () => {
  const response = await app.request('/api/projects', {}, env);
  assert.equal(response.status, 200);
  const { projects } = (await response.json()) as {
    projects: Array<{ title: string; sample?: boolean }>;
  };
  for (const title of [
    '自治体イベントを探せる地図',
    '小さなチームのAI議事録',
    '写真家向けポートフォリオのデザイン',
    'オープンデータのCSV検証ツール',
  ]) {
    const matching = projects.filter((project) => project.title === title);
    assert.equal(matching.length, 1);
    assert.equal(matching[0].sample, undefined);
  }
});

test('queries TiDB over HTTPS and commits or rolls back through the official driver', async (t) => {
  const statements: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://http-db.example.invalid/v1beta/sql');
    assert.equal(new Headers(init.headers).get('TiDB-Database'), 'vibeforge');
    const { query } = JSON.parse(String(init.body)) as { query: string };
    statements.push(query);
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
        : {};
    return Response.json(body, { headers: { 'TiDB-Session': 'test-session' } });
  });

  const cloudEnv = {
    TIDB_DATABASE_URL: 'mysql://test:password@db.example.invalid/vibeforge',
  };
  const response = await app.request('/api/projects', {}, cloudEnv);
  assert.equal(response.status, 200);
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
  });

  const database = await openDatabase(cloudEnv);
  assert.ok(database);
  const now = new Date();
  const id = await database.db.transaction(async (tx) =>
    insertedId(
      await tx.insert(users).values({
        email: 'test@example.invalid',
        webauthnUserId: 'test',
        createdAt: now,
        updatedAt: now,
      }),
    ),
  );
  assert.equal(id, 9007199254740993n);
  await assert.rejects(
    database.db.transaction(async () => {
      throw new Error('abort');
    }),
    /abort/,
  );
  assert.equal(statements[1], 'BEGIN');
  assert.match(statements[2], /^insert into/);
  assert.deepEqual(statements.slice(3), ['COMMIT', 'BEGIN', 'ROLLBACK']);
});

test('uses a one-time email code to create an account, add a device, and revoke passkeys', async (t) => {
  assert.equal((await post('/api/auth/register/options', {})).status, 400);
  assert.equal(
    (await post('/api/auth/email/request', { email: 'not-an-email' })).status,
    400,
  );
  assert.equal(
    (
      await post(
        '/api/auth/login/options',
        {},
        { Origin: 'https://other.example' },
      )
    ).status,
    403,
  );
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
  );
  assert.equal((await post('/api/projects', {})).status, 401);
  for (const host of ['vibeforge.localhost', 'other-project.localhost']) {
    const response = await post(
      '/api/auth/login/options',
      {},
      undefined,
      `http://${host}:8787`,
    );
    assert.equal(response.status, 403);
  }

  const email = 'integration-' + randomUUID() + '@example.invalid';
  t.after(() => deleteTestAccount(email));
  assert.equal((await post('/api/auth/login/options', { email })).status, 400);
  const first = await emailEnrollment(email);
  assert.equal(first.existingAccount, false);
  assert.equal(first.options.rp.id, 'localhost');
  assert.equal(first.options.user.displayName, `VibeForge (${email})`);
  assert.deepEqual(first.options.hints, ['client-device']);
  assert.equal(
    first.options.authenticatorSelection.authenticatorAttachment,
    'platform',
  );
  assert.equal(first.options.authenticatorSelection.residentKey, 'required');
  assert.equal(
    first.options.authenticatorSelection.userVerification,
    'required',
  );
  const key = virtualPasskey(first.options.challenge);
  const registration = await post('/api/auth/register/verify', {
    challenge: first.options.challenge,
    credential: key,
  });
  assert.equal(registration.status, 201);
  assert.match(registration.headers.get('Set-Cookie') ?? '', /HttpOnly/i);
  assert.equal(
    (
      await post('/api/auth/register/verify', {
        challenge: first.options.challenge,
        credential: key,
      })
    ).status,
    400,
  );

  const replacement = await emailEnrollment(email);
  assert.equal(replacement.existingAccount, true);
  assert.equal(replacement.options.user.id, first.options.user.id);
  assert.deepEqual(
    replacement.options.excludeCredentials.map((credential) => credential.id),
    [key.id],
  );
  const replacementKey = virtualPasskey(replacement.options.challenge);
  const added = await post('/api/auth/register/verify', {
    challenge: replacement.options.challenge,
    credential: replacementKey,
  });
  assert.equal(added.status, 201);
  const cookie = (added.headers.get('Set-Cookie') ?? '').split(';', 1)[0];
  const list = async () => {
    const response = await app.request(
      origin + '/api/auth/passkeys',
      { headers: { Cookie: cookie } },
      env,
    );
    assert.equal(response.status, 200);
    return (await response.json()) as { passkeys: Array<{ id: string }> };
  };
  const { passkeys } = await list();
  assert.equal(passkeys.length, 2);
  assert.equal(
    (await post('/api/auth/passkeys/remove', { id: passkeys[0].id })).status,
    401,
  );
  assert.equal(
    (
      await post(
        '/api/auth/passkeys/remove',
        { id: passkeys[0].id },
        { Cookie: cookie },
      )
    ).status,
    200,
  );
  assert.deepEqual(
    (await list()).passkeys.map((item) => item.id),
    [passkeys[1].id],
  );

  for (const address of [undefined, email]) {
    const options = await post(
      '/api/auth/login/options',
      address ? { email: address } : {},
    );
    assert.equal(options.status, 200);
    const data = (await options.json()) as {
      challenge: string;
      rpId: string;
      allowCredentials?: Array<{ id: string }>;
    };
    assert.equal(data.rpId, 'localhost');
    const allowedIds = data.allowCredentials?.map((item) => item.id) ?? [];
    assert.ok(allowedIds.includes(replacementKey.id));
    assert.ok(!allowedIds.includes(key.id));
    if (address) assert.deepEqual(allowedIds, [replacementKey.id]);
    const signed = replacementKey.assertion(
      data.challenge,
      origin,
      address ? replacement.options.user.id : undefined,
    );
    assert.equal(
      (
        await post('/api/auth/login/verify', {
          challenge: data.challenge,
          credential: signed,
        })
      ).status,
      200,
    );
  }
  const retry = await post('/api/auth/login/options', {});
  const { challenge } = (await retry.json()) as { challenge: string };
  assert.equal(
    (
      await post('/api/auth/login/verify', {
        challenge,
        credential: key.assertion(challenge, origin, first.options.user.id),
      })
    ).status,
    400,
  );
});

test('allows HTTPS passkey login while keeping the email mock local', async (t) => {
  const productionOrigin = 'https://vibeforge.example';
  const email = 'integration-' + randomUUID() + '@example.invalid';
  t.after(() => deleteTestAccount(email));
  assert.equal(
    (
      await post(
        '/api/auth/email/request',
        { email },
        undefined,
        productionOrigin,
      )
    ).status,
    503,
  );
  const first = await emailEnrollment(email);
  const key = virtualPasskey(first.options.challenge);
  assert.equal(
    (
      await post('/api/auth/register/verify', {
        challenge: first.options.challenge,
        credential: key,
      })
    ).status,
    201,
  );
  const options = await post(
    '/api/auth/login/options',
    { email },
    undefined,
    productionOrigin,
  );
  assert.equal(options.status, 200);
  const { challenge, rpId } = (await options.json()) as {
    challenge: string;
    rpId: string;
  };
  assert.equal(rpId, 'vibeforge.example');
  const login = await post(
    '/api/auth/login/verify',
    {
      challenge,
      credential: key.assertion(challenge, productionOrigin),
    },
    undefined,
    productionOrigin,
  );
  assert.equal(login.status, 200);
  const cookie = login.headers.get('Set-Cookie') ?? '';
  assert.match(cookie, /^__Host-vibeforge_session=/);
  assert.match(cookie, /; Secure\b/i);
  const headers = { Cookie: cookie.split(';', 1)[0] };
  const session = await app.request(
    productionOrigin + '/api/auth/session',
    { headers },
    env,
  );
  assert.deepEqual(await session.json(), {
    user: { email },
    emailCodeAvailable: false,
  });
  const keys = await app.request(
    productionOrigin + '/api/auth/passkeys',
    { headers },
    env,
  );
  const { passkeys } = (await keys.json()) as {
    passkeys: Array<{ id: string }>;
  };
  assert.equal(
    (
      await post(
        '/api/auth/passkeys/remove',
        { id: passkeys[0].id },
        headers,
        productionOrigin,
      )
    ).status,
    409,
  );
});

test('rejects invalid Stripe signatures and records a signed replay only once', async () => {
  const id = 'evt_' + randomUUID();
  const event = {
    id,
    type: 'payment_intent.succeeded',
    object: 'event',
    data: { object: {} },
  };
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', secret)
    .update(timestamp + '.' + JSON.stringify(event))
    .digest('hex');
  const send = (signature: string) =>
    post('/api/webhooks/stripe', event, {
      'Stripe-Signature': `t=${timestamp},v1=${signature}`,
    });
  const db = await createConnection(env.DATABASE_URL);
  try {
    assert.equal((await send('invalid')).status, 400);
    assert.equal((await send(signature)).status, 200);
    assert.equal((await send(signature)).status, 200);
    const [events] = await db.execute(
      'SELECT event_type FROM webhook_events WHERE external_id = ?',
      [id],
    );
    assert.deepEqual(events, [{ event_type: event.type }]);
  } finally {
    await db.execute('DELETE FROM webhook_events WHERE external_id = ?', [id]);
    await db.end();
  }
});
