import {
  bigint,
  datetime,
  index,
  int,
  json,
  mysqlTable,
  text,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/mysql-core';

const id = () =>
  bigint('id', { mode: 'bigint', unsigned: true }).autoincrement().primaryKey();
const timestamps = () => ({
  createdAt: datetime('created_at', { fsp: 3 }).notNull(),
  updatedAt: datetime('updated_at', { fsp: 3 }).notNull(),
});

export const users = mysqlTable('users', {
  id: id(),
  email: varchar('email', { length: 254 }).notNull().unique(),
  emailVerificationStatus: varchar('email_verification_status', { length: 16 })
    .$type<'pending' | 'mock_verified' | 'verified'>()
    .notNull()
    .default('pending'),
  webauthnUserId: varchar('webauthn_user_id', { length: 64 })
    .notNull()
    .unique(),
  ...timestamps(),
});

export const passkeys = mysqlTable(
  'passkeys',
  {
    id: id(),
    userId: bigint('user_id', { mode: 'bigint', unsigned: true })
      .notNull()
      .references(() => users.id),
    credentialId: varchar('credential_id', { length: 1024 }).notNull(),
    credentialHash: varchar('credential_hash', { length: 64 })
      .notNull()
      .unique(),
    publicKey: text('public_key').notNull(),
    signCount: bigint('sign_count', {
      mode: 'number',
      unsigned: true,
    }).notNull(),
    transports: json('transports').$type<string[]>().notNull(),
    ...timestamps(),
  },
  (table) => [index('index_passkeys_on_user_id').on(table.userId)],
);

export const webauthnChallenges = mysqlTable(
  'webauthn_challenges',
  {
    id: id(),
    challenge: varchar('challenge', { length: 64 }).notNull().unique(),
    kind: varchar('kind', { length: 16 }).$type<'enroll' | 'login'>().notNull(),
    email: varchar('email', { length: 254 }),
    webauthnUserId: varchar('webauthn_user_id', { length: 64 }),
    expiresAt: datetime('expires_at', { fsp: 3 }).notNull(),
    ...timestamps(),
  },
  (table) => [
    index('index_webauthn_challenges_on_expires_at').on(table.expiresAt),
  ],
);

export const emailAuthChallenges = mysqlTable(
  'email_auth_challenges',
  {
    id: id(),
    email: varchar('email', { length: 254 }).notNull(),
    tokenDigest: varchar('token_digest', { length: 64 }).notNull().unique(),
    codeDigest: varchar('code_digest', { length: 64 }),
    failedAttempts: int('failed_attempts', { unsigned: true })
      .notNull()
      .default(0),
    expiresAt: datetime('expires_at', { fsp: 3 }).notNull(),
    ...timestamps(),
  },
  (table) => [
    index('index_email_auth_challenges_on_expires_at').on(table.expiresAt),
  ],
);

export const sessions = mysqlTable(
  'sessions',
  {
    id: id(),
    userId: bigint('user_id', { mode: 'bigint', unsigned: true })
      .notNull()
      .references(() => users.id),
    tokenDigest: varchar('token_digest', { length: 64 }).notNull().unique(),
    expiresAt: datetime('expires_at', { fsp: 3 }).notNull(),
    ...timestamps(),
  },
  (table) => [
    index('index_sessions_on_user_id').on(table.userId),
    index('index_sessions_on_expires_at').on(table.expiresAt),
  ],
);

export const externalIdentities = mysqlTable(
  'external_identities',
  {
    id: id(),
    userId: bigint('user_id', { mode: 'bigint', unsigned: true })
      .notNull()
      .references(() => users.id),
    identityDigest: varchar('identity_digest', { length: 64 })
      .notNull()
      .unique(),
    provider: varchar('provider', { length: 16 })
      .$type<'github' | 'oidc'>()
      .notNull(),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('index_external_identities_on_user_and_provider').on(
      table.userId,
      table.provider,
    ),
  ],
);

export const oauthChallenges = mysqlTable(
  'oauth_challenges',
  {
    id: id(),
    stateDigest: varchar('state_digest', { length: 64 }).notNull().unique(),
    provider: varchar('provider', { length: 16 })
      .$type<'github' | 'oidc'>()
      .notNull(),
    origin: varchar('origin', { length: 255 }).notNull(),
    verifier: varchar('verifier', { length: 64 }).notNull(),
    nonce: varchar('nonce', { length: 64 }).notNull(),
    userId: bigint('user_id', { mode: 'bigint', unsigned: true }).references(
      () => users.id,
    ),
    expiresAt: datetime('expires_at', { fsp: 3 }).notNull(),
    ...timestamps(),
  },
  (table) => [
    index('index_oauth_challenges_on_expires_at').on(table.expiresAt),
  ],
);

export const projects = mysqlTable(
  'projects',
  {
    id: id(),
    userId: bigint('user_id', { mode: 'bigint', unsigned: true })
      .notNull()
      .references(() => users.id),
    title: varchar('title', { length: 100 }).notNull(),
    description: text('description').notNull(),
    category: varchar('category', { length: 32 }).notNull(),
    budget: bigint('budget', { mode: 'number', unsigned: true }).notNull(),
    deadline: varchar('deadline', { length: 10 }).notNull(),
    ...timestamps(),
  },
  (table) => [index('index_projects_on_user_id').on(table.userId)],
);

export const githubRepositories = mysqlTable('github_repositories', {
  id: id(),
  projectId: bigint('project_id', { mode: 'bigint', unsigned: true })
    .notNull()
    .unique()
    .references(() => projects.id),
  repositoryId: bigint('repository_id', {
    mode: 'bigint',
    unsigned: true,
  }).unique(),
  owner: varchar('owner', { length: 39 }).notNull(),
  name: varchar('name', { length: 100 }).notNull(),
  ...timestamps(),
});

export const projectPayments = mysqlTable(
  'project_payments',
  {
    id: id(),
    projectId: bigint('project_id', { mode: 'bigint', unsigned: true })
      .notNull()
      .references(() => projects.id),
    reference: varchar('reference', { length: 36 }).notNull().unique(),
    status: varchar('status', { length: 16 })
      .$type<'pending' | 'authorized' | 'paid' | 'expired' | 'canceled'>()
      .notNull(),
    amount: bigint('amount', { mode: 'number', unsigned: true }).notNull(),
    origin: varchar('origin', { length: 255 }).notNull(),
    checkoutId: varchar('checkout_id', { length: 255 }).unique(),
    checkoutUrl: text('checkout_url'),
    intentId: varchar('intent_id', { length: 255 }).unique(),
    ...timestamps(),
  },
  (table) => [
    index('index_project_payments_on_project_id').on(table.projectId),
  ],
);

export const webhookEvents = mysqlTable(
  'webhook_events',
  {
    id: id(),
    provider: varchar('provider', { length: 32 }).notNull(),
    externalId: varchar('external_id', { length: 255 }).notNull(),
    eventType: varchar('event_type', { length: 128 }).notNull(),
    projectId: bigint('project_id', {
      mode: 'bigint',
      unsigned: true,
    }).references(() => projects.id),
    ...timestamps(),
  },
  (table) => [
    index('index_webhook_events_on_project_id').on(table.projectId),
    uniqueIndex('index_webhook_events_on_provider_and_external_id').on(
      table.provider,
      table.externalId,
    ),
  ],
);
