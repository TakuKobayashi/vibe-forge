import { and, eq, gt, lte } from 'drizzle-orm';
import { Hono } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import * as oidc from 'openid-client';
import { z } from 'zod';
import { currentUser, relyingParty, startSession } from './auth';
import type { ApiEnvironment } from './auth';
import { affectedRows, insertedId, isDuplicateEntry } from './database';
import type { Bindings } from './database';
import { externalIdentities, oauthChallenges, users } from './schema';

const providerInput = z.enum(['github', 'oidc']);
type Provider = z.infer<typeof providerInput>;
const emailInput = z.string().trim().toLowerCase().max(254).email();
const duration = 10 * 60;
const token = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
const digest = async (value: string) =>
  Buffer.from(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)),
  ).toString('hex');
const callback = (origin: string, provider: Provider) =>
  `${origin}/api/auth/external/${provider}/callback`;

function githubCredentials(env: Bindings) {
  const { GITHUB_APP_CLIENT_ID: id, GITHUB_APP_CLIENT_SECRET: secret } = env;
  return id && secret ? { id, secret } : null;
}

function oidcCredentials(env: Bindings) {
  const {
    OIDC_ISSUER: issuer,
    OIDC_CLIENT_ID: id,
    OIDC_CLIENT_SECRET: secret,
  } = env;
  const url = issuer && URL.canParse(issuer) ? new URL(issuer) : null;
  return url?.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    id &&
    secret
    ? { url, id, secret }
    : null;
}

async function discover(
  config: NonNullable<ReturnType<typeof oidcCredentials>>,
) {
  return oidc.discovery(
    config.url,
    config.id,
    config.secret,
    oidc.ClientSecretBasic(config.secret),
    {
      timeout: 7,
      execute: [oidc.enableNonRepudiationChecks],
    },
  );
}

function flowCookie(c: Context<ApiEnvironment>, provider: Provider) {
  const secure = new URL(c.req.url).protocol === 'https:';
  return {
    name: `${secure ? '__Host-' : ''}vibeforge_oauth_${provider}`,
    secure,
  };
}

export const externalLogin = new Hono<ApiEnvironment>();

externalLogin.get('/providers', async (c) => {
  const available = {
    github: !!githubCredentials(c.env),
    oidc: !!oidcCredentials(c.env),
  };
  const user = await currentUser(c);
  const linked = user
    ? await c.var.db
        .select({ provider: externalIdentities.provider })
        .from(externalIdentities)
        .where(eq(externalIdentities.userId, user.id))
    : [];
  return c.json({
    available,
    linked: linked.map((identity) => identity.provider),
  });
});

externalLogin.post('/external/:provider/start', async (c) => {
  const { origin } = relyingParty(c);
  const provider = providerInput.parse(c.req.param('provider'));
  const { link } = z
    .object({ link: z.boolean().default(false) })
    .parse(await c.req.json());
  const user = await currentUser(c);
  if (link && !user)
    throw new HTTPException(401, { message: '先にログインしてください。' });
  if (!link && user)
    throw new HTTPException(409, {
      message: '既にログインしています。設定から外部アカウントを連携できます。',
    });
  const state = token(),
    verifier = token(),
    nonce = token();
  const params = {
    state,
    code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
    code_challenge_method: 'S256',
    redirect_uri: callback(origin, provider),
  };
  let url: URL;
  if (provider === 'github') {
    const config = githubCredentials(c.env);
    if (!config)
      throw new HTTPException(503, {
        message: 'GitHubログインが構成されていません。',
      });
    url = new URL('https://github.com/login/oauth/authorize');
    url.search = new URLSearchParams({
      ...params,
      client_id: config.id,
    }).toString();
  } else {
    const config = oidcCredentials(c.env);
    if (!config)
      throw new HTTPException(503, { message: 'SSOが構成されていません。' });
    try {
      url = oidc.buildAuthorizationUrl(await discover(config), {
        ...params,
        scope: 'openid email',
        nonce,
      });
    } catch {
      throw new HTTPException(502, {
        message: 'SSOプロバイダーに接続できませんでした。',
      });
    }
  }
  const now = new Date();
  await c.var.db
    .delete(oauthChallenges)
    .where(lte(oauthChallenges.expiresAt, now))
    .limit(100);
  await c.var.db.insert(oauthChallenges).values({
    stateDigest: await digest(state),
    provider,
    origin,
    verifier,
    nonce,
    userId: link ? user?.id : null,
    expiresAt: new Date(+now + duration * 1000),
    createdAt: now,
    updatedAt: now,
  });
  const { name, secure } = flowCookie(c, provider);
  setCookie(c, name, state, {
    secure,
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: duration,
  });
  return c.json({ url: url.toString() });
});

async function githubUser(
  env: Bindings,
  url: URL,
  flow: typeof oauthChallenges.$inferSelect,
) {
  const config = githubCredentials(env);
  const code = url.searchParams.get('code');
  if (!config || !code) throw new Error('Missing GitHub authorization');
  const response = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(7000),
    headers: { Accept: 'application/json' },
    body: new URLSearchParams({
      client_id: config.id,
      client_secret: config.secret,
      code,
      code_verifier: flow.verifier,
      redirect_uri: callback(flow.origin, 'github'),
    }),
  });
  if (!response.ok) throw new Error('GitHub token exchange failed');
  const { access_token } = z
    .object({ access_token: z.string().min(1) })
    .parse(await response.json());
  const get = (path: string) =>
    fetch(`https://api.github.com${path}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(7000),
      headers: {
        Authorization: `Bearer ${access_token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'VibeForge',
        'X-GitHub-Api-Version': '2026-03-10',
      },
    });
  const profile = await get('/user');
  if (!profile.ok) throw new Error('GitHub profile unavailable');
  const { id } = z
    .object({ id: z.number().int().positive() })
    .parse(await profile.json());
  const addresses = await get('/user/emails');
  const verified = addresses.ok
    ? z
        .array(
          z.object({
            email: emailInput,
            verified: z.boolean(),
            primary: z.boolean(),
          }),
        )
        .safeParse(await addresses.json())
    : null;
  return {
    identity: `github:${id}`,
    email: verified?.success
      ? verified.data.find((address) => address.verified && address.primary)
          ?.email
      : undefined,
  };
}

async function oidcUser(
  env: Bindings,
  url: URL,
  flow: typeof oauthChallenges.$inferSelect,
) {
  const config = oidcCredentials(env);
  if (!config) throw new Error('Missing OpenID Connect configuration');
  const connection = await discover(config);
  const result = await oidc.authorizationCodeGrant(connection, url, {
    pkceCodeVerifier: flow.verifier,
    expectedNonce: flow.nonce,
    expectedState: url.searchParams.get('state')!,
  });
  const claims = result.claims();
  if (!claims?.sub) throw new Error('OpenID Connect subject unavailable');
  const info =
    claims.email_verified === true
      ? claims
      : connection.serverMetadata().userinfo_endpoint
        ? await oidc
            .fetchUserInfo(connection, result.access_token, claims.sub)
            .catch(() => null)
        : null;
  const email =
    info?.email_verified === true ? emailInput.safeParse(info.email) : null;
  return {
    identity: JSON.stringify(['oidc', claims.iss, claims.sub]),
    email: email?.success ? email.data : undefined,
  };
}

externalLogin.get('/external/:provider/callback', async (c) => {
  const provider = providerInput.parse(c.req.param('provider'));
  const url = new URL(c.req.url);
  const { name, secure } = flowCookie(c, provider);
  const state = url.searchParams.get('state');
  if (
    !state ||
    !/^[A-Za-z0-9_-]{43}$/.test(state) ||
    getCookie(c, name) !== state
  ) {
    return c.redirect('/?account=failed');
  }
  setCookie(c, name, '', {
    secure,
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: 0,
  });
  const where = and(
    eq(oauthChallenges.stateDigest, await digest(state)),
    eq(oauthChallenges.provider, provider),
    eq(oauthChallenges.origin, url.origin),
    gt(oauthChallenges.expiresAt, new Date()),
  );
  const db = c.var.db;
  const [flow] = await db.select().from(oauthChallenges).where(where).limit(1);
  if (!flow || !affectedRows(await db.delete(oauthChallenges).where(where)))
    return c.redirect('/?account=failed');
  const user = await currentUser(c);
  if ((user?.id ?? null) !== flow.userId) return c.redirect('/?account=failed');

  try {
    const { identity, email } = await (provider === 'github'
      ? githubUser(c.env, url, flow)
      : oidcUser(c.env, url, flow));
    const identityDigest = await digest(identity);
    const now = new Date();
    const result = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(externalIdentities)
        .where(eq(externalIdentities.identityDigest, identityDigest))
        .limit(1);
      if (existing)
        return user && existing.userId !== user.id
          ? 'linked_elsewhere'
          : existing.userId;
      if (!user) {
        if (!email) return 'email_required';
        const [account] = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, email))
          .limit(1);
        if (account) return 'link_required';
      }
      const userId =
        user?.id ??
        insertedId(
          await tx.insert(users).values({
            email: email!,
            webauthnUserId: token(),
            emailVerificationStatus: 'verified',
            createdAt: now,
            updatedAt: now,
          }),
        );
      await tx.insert(externalIdentities).values({
        userId,
        provider,
        identityDigest,
        createdAt: now,
        updatedAt: now,
      });
      return userId;
    });
    if (typeof result !== 'bigint') return c.redirect(`/?account=${result}`);
    if (!user) await startSession(c, result);
    return c.redirect(`/?account=${user ? 'linked' : 'signed_in'}`);
  } catch (error) {
    return c.redirect(
      `/?account=${isDuplicateEntry(error) ? 'link_required' : 'failed'}`,
    );
  }
});
