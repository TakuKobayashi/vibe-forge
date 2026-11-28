import { sign } from 'node:crypto';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { ProjectGitHub } from '../shared/projects';
import { currentUser, relyingParty } from './auth';
import type { ApiEnvironment } from './auth';
import { openDatabase } from './database';
import type { Bindings, Database } from './database';
import { githubRepositories, projects, webhookEvents } from './schema';

const githubId = z.number().int().positive();
const projectIdInput = z
  .string()
  .regex(/^[1-9][0-9]{0,19}$/)
  .transform(BigInt)
  .refine((id) => id <= 18446744073709551615n);
const appConfig = z.object({
  organization: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i),
  clientId: z.string().regex(/^[a-z0-9.]+$/i),
  installationId: z.string().regex(/^[1-9][0-9]*$/),
  privateKey: z.string().min(1),
});
const repositoryResult = z.object({
  id: githubId,
  full_name: z.string(),
  description: z.string().nullable(),
  visibility: z.literal('private'),
});
const events = z.enum(['pull_request', 'pull_request_review', 'check_run']);
const eventPayload = z.object({
  action: z.string().regex(/^[a-z_]{1,50}$/),
  installation: z.object({ id: githubId }),
  repository: z.object({ id: githubId }),
});

function githubConfig(env: Bindings) {
  const config = appConfig.safeParse({
    organization: env.GITHUB_ORGANIZATION,
    clientId: env.GITHUB_APP_CLIENT_ID,
    installationId: env.GITHUB_APP_INSTALLATION_ID,
    privateKey: env.GITHUB_APP_PRIVATE_KEY,
  });
  return config.success ? config.data : null;
}

function appToken(config: z.infer<typeof appConfig>) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (data: object) =>
    Buffer.from(JSON.stringify(data)).toString('base64url');
  const claims = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
    iss: config.clientId,
    iat: now - 60,
    exp: now + 540,
  })}`;
  const signature = sign('sha256', Buffer.from(claims), config.privateKey);
  return `${claims}.${signature.toString('base64url')}`;
}

function githubRequest(path: string, token: string, payload?: object) {
  return fetch(`https://api.github.com${path}`, {
    method: payload ? 'POST' : 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'VibeForge',
      'X-GitHub-Api-Version': '2026-03-10',
    },
    body: payload ? JSON.stringify(payload) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(7000),
  });
}

async function createPrivateRepository(
  config: z.infer<typeof appConfig>,
  name: string,
) {
  const description = 'Managed by VibeForge';
  const path = `/repos/${config.organization}/${name}`;
  try {
    const installation = await githubRequest(
      `/app/installations/${config.installationId}/access_tokens`,
      appToken(config),
      {},
    );
    if (!installation.ok) throw new Error('Installation token unavailable');
    const { token } = z
      .object({ token: z.string().min(1) })
      .parse(await installation.json());

    let response = await githubRequest(path, token);
    if (response.status === 404) {
      response = await githubRequest(
        `/orgs/${config.organization}/repos`,
        token,
        {
          name,
          description,
          visibility: 'private',
          auto_init: true,
        },
      );
      // A concurrent call may have created the reserved name before this one.
      if (response.status === 422) response = await githubRequest(path, token);
    }
    if (!response.ok) throw new Error('Repository unavailable');
    const repository = repositoryResult.parse(await response.json());
    if (
      repository.full_name.toLowerCase() !==
        `${config.organization}/${name}`.toLowerCase() ||
      repository.description !== description
    ) {
      throw new Error('Unexpected repository');
    }
    return BigInt(repository.id);
  } catch {
    throw new HTTPException(502, {
      message:
        'GitHubでリポジトリを準備できませんでした。時間をおいて再試行してください。',
    });
  }
}

async function findRepository(db: Database, projectId: bigint) {
  const [repository] = await db
    .select()
    .from(githubRepositories)
    .where(eq(githubRepositories.projectId, projectId))
    .limit(1);
  return repository;
}

function repositoryLink(
  repository: typeof githubRepositories.$inferSelect,
): NonNullable<ProjectGitHub['repository']> {
  const name = `${repository.owner}/${repository.name}`;
  return { name, url: `https://github.com/${name}` };
}

export const projectGitHub = new Hono<ApiEnvironment>();

projectGitHub.use('/:projectId/github', async (c, next) => {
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

projectGitHub.get('/:projectId/github', async (c) => {
  const projectId = projectIdInput.parse(c.req.param('projectId'));
  const repository = await findRepository(c.var.db, projectId);
  const activity = repository?.repositoryId
    ? await c.var.db
        .select({
          id: webhookEvents.id,
          type: webhookEvents.eventType,
          receivedAt: webhookEvents.createdAt,
        })
        .from(webhookEvents)
        .where(
          and(
            eq(webhookEvents.provider, 'github'),
            eq(webhookEvents.projectId, projectId),
          ),
        )
        .orderBy(desc(webhookEvents.createdAt), desc(webhookEvents.id))
        .limit(10)
    : [];
  return c.json({
    available: !!githubConfig(c.env),
    repository: repository?.repositoryId ? repositoryLink(repository) : null,
    events: activity.map((event) => ({
      ...event,
      id: String(event.id),
      receivedAt: event.receivedAt.toISOString(),
    })),
  } satisfies ProjectGitHub);
});

projectGitHub.post('/:projectId/github', async (c) => {
  const projectId = projectIdInput.parse(c.req.param('projectId'));
  const config = githubConfig(c.env);
  if (!config)
    throw new HTTPException(503, {
      message: 'GitHub Appが構成されていません。',
    });
  const db = c.var.db;
  const now = new Date();
  await db
    .insert(githubRepositories)
    .values({
      projectId,
      owner: config.organization,
      name: `vibeforge-${projectId}-${crypto.randomUUID()}`,
      createdAt: now,
      updatedAt: now,
    })
    .onDuplicateKeyUpdate({ set: { id: sql`${githubRepositories.id}` } });
  const repository = await findRepository(db, projectId);
  if (!repository) throw new Error('Missing repository reservation');
  if (!repository.repositoryId) {
    if (repository.owner.toLowerCase() !== config.organization.toLowerCase()) {
      throw new HTTPException(409, {
        message: 'GitHub Organizationの設定が作成開始時から変更されています。',
      });
    }
    const repositoryId = await createPrivateRepository(config, repository.name);
    await db
      .update(githubRepositories)
      .set({ repositoryId, updatedAt: new Date() })
      .where(
        and(
          eq(githubRepositories.id, repository.id),
          isNull(githubRepositories.repositoryId),
        ),
      );
  }
  return c.json({ repository: repositoryLink(repository) });
});

export const githubWebhook = new Hono<ApiEnvironment>();

githubWebhook.post('/github', async (c) => {
  const {
    GITHUB_WEBHOOK_SECRET: secret,
    GITHUB_APP_INSTALLATION_ID: installationId,
  } = c.env;
  if (!secret || !installationId)
    throw new HTTPException(503, {
      message: 'GitHub Webhookが構成されていません。',
    });
  const signature = /^sha256=([a-f0-9]{64})$/i.exec(
    c.req.header('X-Hub-Signature-256') ?? '',
  );
  const body = await c.req.arrayBuffer();
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  if (
    !signature ||
    !(await crypto.subtle.verify(
      'HMAC',
      key,
      Buffer.from(signature[1], 'hex'),
      body,
    ))
  ) {
    throw new HTTPException(401, {
      message: 'GitHub Webhookの署名を検証できませんでした。',
    });
  }
  const event = events.safeParse(c.req.header('X-GitHub-Event'));
  if (!event.success) return c.json({ received: true });
  const delivery = z.uuid().parse(c.req.header('X-GitHub-Delivery'));
  const payload = eventPayload.parse(
    JSON.parse(new TextDecoder().decode(body)),
  );
  if (String(payload.installation.id) !== installationId)
    return c.json({ received: true });
  const database = await openDatabase(c.env);
  if (!database)
    throw new HTTPException(503, {
      message: 'データベースが構成されていません。',
    });
  try {
    const [repository] = await database.db
      .select({ projectId: githubRepositories.projectId })
      .from(githubRepositories)
      .where(eq(githubRepositories.repositoryId, BigInt(payload.repository.id)))
      .limit(1);
    if (repository) {
      const now = new Date();
      await database.db
        .insert(webhookEvents)
        .values({
          provider: 'github',
          externalId: delivery,
          eventType: `${event.data}.${payload.action}`,
          projectId: repository.projectId,
          createdAt: now,
          updatedAt: now,
        })
        .onDuplicateKeyUpdate({ set: { id: sql`${webhookEvents.id}` } });
    }
    return c.json({ received: true });
  } finally {
    await database.close();
  }
});
