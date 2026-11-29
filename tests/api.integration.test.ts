import assert from 'node:assert/strict';
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
  verify,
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

test('provisions a private GitHub repository for the project owner and records signed activity once', async (t) => {
  const email = `github-${randomUUID()}@example.invalid`;
  const otherEmail = `github-${randomUUID()}@example.invalid`;
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const githubSecret = randomUUID();
  const bindings = {
    ...env,
    GITHUB_ORGANIZATION: 'vibeforge-test',
    GITHUB_APP_CLIENT_ID: 'Iv1.TestApp',
    GITHUB_APP_INSTALLATION_ID: '123456',
    GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs1', format: 'pem' }),
    GITHUB_WEBHOOK_SECRET: githubSecret,
  };
  let projectId: string | undefined;
  t.after(async () => {
    if (projectId) {
      const db = await createConnection(env.DATABASE_URL);
      try {
        await db.execute('DELETE FROM webhook_events WHERE project_id = ?', [
          projectId,
        ]);
        await db.execute(
          'DELETE FROM github_repositories WHERE project_id = ?',
          [projectId],
        );
        await db.execute('DELETE FROM projects WHERE id = ?', [projectId]);
      } finally {
        await db.end();
      }
    }
    await deleteTestAccount(email);
    await deleteTestAccount(otherEmail);
  });
  async function registerFixture(address: string) {
    const enrollment = await emailEnrollment(address);
    const response = await post('/api/auth/register/verify', {
      challenge: enrollment.options.challenge,
      credential: virtualPasskey(enrollment.options.challenge),
    });
    assert.equal(response.status, 201);
    return (response.headers.get('Set-Cookie') ?? '').split(';', 1)[0];
  }
  const cookie = await registerFixture(email);
  const otherCookie = await registerFixture(otherEmail);
  const project = await post(
    '/api/projects',
    {
      title: 'GitHub integration fixture',
      description: 'Private repository test',
      category: 'Webアプリ',
      budget: 1000,
      deadline: '2027-01-01',
    },
    { Cookie: cookie },
  );
  assert.equal(project.status, 201);
  projectId = ((await project.json()) as { project: { id: string } }).project
    .id;
  const path = `${origin}/api/projects/${projectId}/github`;
  const request = (method: string, userCookie?: string) =>
    app.request(
      path,
      {
        method,
        headers: { Origin: origin, ...(userCookie && { Cookie: userCookie }) },
      },
      bindings,
    );

  let created:
    | { id: number; full_name: string; description: string; visibility: string }
    | undefined;
  let createCount = 0;
  const failure = t.mock.method(
    globalThis,
    'fetch',
    async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      if (
        url === 'https://api.github.com/app/installations/123456/access_tokens'
      ) {
        const [header, payload, signature] = headers
          .get('Authorization')!
          .slice(7)
          .split('.');
        assert.equal(
          JSON.parse(Buffer.from(payload, 'base64url').toString()).iss,
          'Iv1.TestApp',
        );
        assert.ok(
          verify(
            'sha256',
            Buffer.from(`${header}.${payload}`),
            publicKey,
            Buffer.from(signature, 'base64url'),
          ),
        );
        return Response.json({ token: 'test-installation-token' });
      }
      assert.equal(
        headers.get('Authorization'),
        'Bearer test-installation-token',
      );
      if (url.startsWith('https://api.github.com/repos/vibeforge-test/')) {
        return created
          ? Response.json(created)
          : new Response(null, { status: 404 });
      }
      assert.equal(url, 'https://api.github.com/orgs/vibeforge-test/repos');
      const input = JSON.parse(String(init.body));
      assert.equal(input.visibility, 'private');
      assert.match(
        input.name,
        new RegExp(`^vibeforge-${projectId}-[a-f0-9-]+$`),
      );
      createCount++;
      created = {
        id: 392847,
        full_name: `vibeforge-test/${input.name}`,
        description: input.description,
        visibility: input.visibility,
      };
      throw new Error(
        'Simulated connection loss after GitHub created the repository',
      );
    },
  );
  assert.equal((await request('POST')).status, 401);
  assert.equal((await request('GET', otherCookie)).status, 404);
  assert.equal((await request('POST', otherCookie)).status, 404);
  assert.equal(failure.mock.callCount(), 0);
  assert.equal((await request('POST', cookie)).status, 502);
  assert.equal((await request('POST', cookie)).status, 200);
  assert.equal((await request('POST', cookie)).status, 200);
  assert.equal(createCount, 1);

  const body = JSON.stringify({
    action: 'opened',
    installation: { id: 123456 },
    repository: { id: 392847 },
  });
  const signed = `sha256=${createHmac('sha256', githubSecret).update(body).digest('hex')}`;
  const delivery = randomUUID();
  const webhook = (signature: string, payload = body) =>
    app.request(
      '/api/webhooks/github',
      {
        method: 'POST',
        body: payload,
        headers: {
          'X-Hub-Signature-256': signature,
          'X-GitHub-Delivery': delivery,
          'X-GitHub-Event': 'pull_request',
        },
      },
      bindings,
    );
  assert.equal((await webhook(signed, body + ' ')).status, 401);
  assert.equal((await webhook(signed)).status, 200);
  assert.equal((await webhook(signed)).status, 200);
  const detail = await request('GET', cookie);
  assert.equal(detail.status, 200);
  const result = (await detail.json()) as {
    available: boolean;
    repository: { url: string };
    events: Array<{ type: string }>;
  };
  assert.equal(result.available, true);
  assert.equal(
    result.repository.url,
    `https://github.com/${created?.full_name}`,
  );
  assert.deepEqual(
    result.events.map((event) => event.type),
    ['pull_request.opened'],
  );
});

test('GitHub and OpenID Connect authenticate through expiring, single-use browser flows', async (t) => {
  const githubEmail = `github-login-${randomUUID()}@example.invalid`;
  const oidcEmail = `oidc-login-${randomUUID()}@example.invalid`;
  const issuer = 'https://sso.example.invalid/tenant';
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const bindings = {
    ...env,
    GITHUB_APP_CLIENT_ID: 'Iv1.testing',
    GITHUB_APP_CLIENT_SECRET: 'mock-github-secret',
    OIDC_ISSUER: issuer,
    OIDC_CLIENT_ID: 'vibeforge-sso',
    OIDC_CLIENT_SECRET: 'mock-oidc-secret',
  };
  let githubId = Number.parseInt(randomBytes(5).toString('hex'), 16) || 1;
  let returnedGithubEmail = githubEmail;
  const oidcSubject = randomUUID();
  let expectedNonce = '';
  let expectedChallenge = '';
  t.after(async () => {
    const db = await createConnection(env.DATABASE_URL);
    try {
      await db.execute(
        'DELETE FROM external_identities WHERE user_id IN (SELECT id FROM users WHERE email IN (?, ?))',
        [githubEmail, oidcEmail],
      );
    } finally {
      await db.end();
    }
    await deleteTestAccount(githubEmail);
    await deleteTestAccount(oidcEmail);
  });
  t.mock.method(
    globalThis,
    'fetch',
    async (input: URL | string, init?: RequestInit) => {
      const url = String(input);
      if (
        url === 'https://github.com/login/oauth/access_token' ||
        url === `${issuer}/token`
      ) {
        const params = new URLSearchParams(String(init?.body));
        assert.equal(
          createHash('sha256')
            .update(params.get('code_verifier') ?? '')
            .digest('base64url'),
          expectedChallenge,
        );
        if (url.includes('github.com'))
          return Response.json({ access_token: 'github-fixture' });
        const now = Math.floor(Date.now() / 1000);
        const part = (value: object) =>
          Buffer.from(JSON.stringify(value)).toString('base64url');
        const message = `${part({ alg: 'RS256', kid: 'test-key' })}.${part({ iss: issuer, aud: 'vibeforge-sso', sub: oidcSubject, iat: now, exp: now + 300, nonce: expectedNonce, email: oidcEmail, email_verified: true })}`;
        return Response.json({
          access_token: 'oidc-fixture',
          token_type: 'Bearer',
          id_token: `${message}.${sign('sha256', Buffer.from(message), privateKey).toString('base64url')}`,
        });
      }
      if (url === 'https://api.github.com/user')
        return Response.json({ id: githubId });
      if (url === 'https://api.github.com/user/emails')
        return Response.json([
          { email: returnedGithubEmail, primary: true, verified: true },
        ]);
      if (url === `${issuer}/.well-known/openid-configuration`)
        return Response.json({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          id_token_signing_alg_values_supported: ['RS256'],
          response_types_supported: ['code'],
        });
      if (url === `${issuer}/jwks`)
        return Response.json({
          keys: [
            {
              ...publicKey.export({ format: 'jwk' }),
              kid: 'test-key',
              alg: 'RS256',
              use: 'sig',
            },
          ],
        });
      throw new Error(`Unexpected fixture URL ${url}`);
    },
  );

  async function begin(provider: string, sessionCookie?: string) {
    const path = `${origin}/api/auth/external/${provider}`;
    const start = await app.request(
      `${path}/start`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: origin,
          ...(sessionCookie && { Cookie: sessionCookie }),
        },
        body: JSON.stringify({ link: !!sessionCookie }),
      },
      bindings,
    );
    assert.equal(start.status, 200);
    const flowCookie = (start.headers.get('Set-Cookie') ?? '').split(';', 1)[0];
    const { url } = (await start.json()) as { url: string };
    const params = new URL(url).searchParams;
    expectedChallenge = params.get('code_challenge') ?? '';
    expectedNonce = params.get('nonce') ?? '';
    assert.equal(params.get('code_challenge_method'), 'S256');
    const returnUrl = `${path}/callback?code=valid-fixture&state=${params.get('state')}`;
    return { flowCookie, returnUrl };
  }

  let oidcSession: string | undefined;
  for (const [provider, email] of [
    ['github', githubEmail],
    ['oidc', oidcEmail],
  ]) {
    const { flowCookie, returnUrl } = await begin(provider);
    assert.equal(
      (await app.request(returnUrl, {}, bindings)).headers.get('Location'),
      '/?account=failed',
    );
    const complete = await app.request(
      returnUrl,
      { headers: { Cookie: flowCookie } },
      bindings,
    );
    assert.equal(complete.headers.get('Location'), '/?account=signed_in');
    const sessionCookie = complete.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith('vibeforge_session='))
      ?.split(';', 1)[0];
    assert.ok(sessionCookie);
    if (provider === 'oidc') oidcSession = sessionCookie;
    const session = await app.request(
      `${origin}/api/auth/session`,
      { headers: { Cookie: sessionCookie } },
      bindings,
    );
    assert.deepEqual(
      ((await session.json()) as { user: { email: string } }).user,
      { email },
    );
    assert.equal(
      (
        await app.request(
          returnUrl,
          { headers: { Cookie: flowCookie } },
          bindings,
        )
      ).headers.get('Location'),
      '/?account=failed',
    );
  }
  assert.ok(oidcSession);
  githubId++;
  returnedGithubEmail = oidcEmail;
  const collision = await begin('github');
  assert.equal(
    (
      await app.request(
        collision.returnUrl,
        { headers: { Cookie: collision.flowCookie } },
        bindings,
      )
    ).headers.get('Location'),
    '/?account=link_required',
  );
  const link = await begin('github', oidcSession);
  assert.equal(
    (
      await app.request(
        link.returnUrl,
        { headers: { Cookie: `${link.flowCookie}; ${oidcSession}` } },
        bindings,
      )
    ).headers.get('Location'),
    '/?account=linked',
  );
  const signIn = await begin('github');
  assert.equal(
    (
      await app.request(
        signIn.returnUrl,
        { headers: { Cookie: signIn.flowCookie } },
        bindings,
      )
    ).headers.get('Location'),
    '/?account=signed_in',
  );
});

test('Stripe starts test-only manual authorization for the owner and tracks signed payment state', async (t) => {
  const email = `stripe-checkout-${randomUUID()}@example.invalid`;
  const eventIds: string[] = [];
  let projectId: string | undefined;
  t.after(async () => {
    const db = await createConnection(env.DATABASE_URL);
    try {
      for (const id of eventIds)
        await db.execute('DELETE FROM webhook_events WHERE external_id = ?', [
          id,
        ]);
      if (projectId) {
        await db.execute('DELETE FROM project_payments WHERE project_id = ?', [
          projectId,
        ]);
        await db.execute('DELETE FROM projects WHERE id = ?', [projectId]);
      }
    } finally {
      await db.end();
    }
    await deleteTestAccount(email);
  });
  const enrollment = await emailEnrollment(email);
  const registered = await post('/api/auth/register/verify', {
    challenge: enrollment.options.challenge,
    credential: virtualPasskey(enrollment.options.challenge),
  });
  assert.equal(registered.status, 201);
  const headers = {
    Cookie: (registered.headers.get('Set-Cookie') ?? '').split(';', 1)[0],
    Origin: origin,
  };
  const project = await post(
    '/api/projects',
    {
      title: 'Stripe fixture',
      description: 'Stripe integration test',
      category: 'Webアプリ',
      budget: 24000,
      deadline: '2027-01-01',
    },
    headers,
  );
  assert.equal(project.status, 201);
  projectId = ((await project.json()) as { project: { id: string } }).project
    .id;
  const bindings = { ...env, STRIPE_TEST_SECRET_KEY: 'sk_test_fixture' };
  const path = `${origin}/api/projects/${projectId}/payment`;
  let reference = '';
  const fetchMock = t.mock.method(
    globalThis,
    'fetch',
    async (input: URL | string, init?: RequestInit) => {
      assert.equal(
        String(input),
        'https://api.stripe.com/v1/checkout/sessions',
      );
      const inputParams = new URLSearchParams(String(init?.body));
      assert.equal(
        inputParams.get('payment_intent_data[capture_method]'),
        'manual',
      );
      assert.equal(
        inputParams.get('line_items[0][price_data][unit_amount]'),
        '24000',
      );
      reference = inputParams.get('metadata[vibeforge_payment]') ?? '';
      assert.equal(
        new Headers(init?.headers).get('Idempotency-Key'),
        `vibeforge-${reference}`,
      );
      return Response.json({
        id: 'cs_test_fixture',
        url: 'https://checkout.stripe.com/c/pay/test',
        livemode: false,
      });
    },
  );
  assert.equal(
    (
      await app.request(
        path,
        { method: 'POST', headers: { Origin: origin } },
        bindings,
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await app.request(
        path,
        { method: 'POST', headers },
        { ...bindings, STRIPE_TEST_SECRET_KEY: 'sk_live_fixture' },
      )
    ).status,
    503,
  );
  assert.equal(
    (await app.request(path, { method: 'POST', headers }, bindings)).status,
    200,
  );
  assert.equal(
    (await app.request(path, { method: 'POST', headers }, bindings)).status,
    200,
  );
  assert.equal(fetchMock.mock.callCount(), 1);
  const status = async () =>
    (
      (await (await app.request(path, { headers }, bindings)).json()) as {
        status: string;
      }
    ).status;
  assert.equal(await status(), 'pending');
  async function deliver(
    amount: number,
    livemode: boolean,
    type = 'payment_intent.amount_capturable_updated',
    intentStatus = 'requires_capture',
  ) {
    const id = `evt_${randomUUID()}`;
    eventIds.push(id);
    const body = JSON.stringify({
      id,
      type,
      livemode,
      data: {
        object: {
          id: 'pi_fixture',
          status: intentStatus,
          amount,
          amount_capturable: amount,
          amount_received: amount,
          currency: 'jpy',
          capture_method: 'manual',
          metadata: { vibeforge_payment: reference },
        },
      },
    });
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', secret)
      .update(`${timestamp}.${body}`)
      .digest('hex');
    return app.request(
      `${origin}/api/webhooks/stripe`,
      {
        method: 'POST',
        headers: { 'Stripe-Signature': `t=${timestamp},v1=${signature}` },
        body,
      },
      bindings,
    );
  }
  assert.equal((await deliver(100, false)).status, 200);
  assert.equal((await deliver(24000, true)).status, 200);
  assert.equal(await status(), 'pending');
  assert.equal((await deliver(24000, false)).status, 200);
  assert.equal(await status(), 'authorized');
  assert.equal(
    (await deliver(24000, false, 'payment_intent.succeeded', 'succeeded'))
      .status,
    200,
  );
  assert.equal((await deliver(24000, false)).status, 200);
  assert.equal(await status(), 'paid');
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
