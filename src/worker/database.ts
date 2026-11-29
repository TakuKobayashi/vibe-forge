import { DatabaseError } from '@tidbcloud/serverless';
import type { FullResult } from '@tidbcloud/serverless';
import type { MySqlDatabase } from 'drizzle-orm/mysql-core';
import { drizzle as mysql } from 'drizzle-orm/mysql2';
import type {
  MySql2PreparedQueryHKT,
  MySql2QueryResultHKT,
} from 'drizzle-orm/mysql2/session';
import { drizzle as tidb } from 'drizzle-orm/tidb-serverless';
import type {
  TiDBServerlessPreparedQueryHKT,
  TiDBServerlessQueryResultHKT,
} from 'drizzle-orm/tidb-serverless/session';
import type { FieldPacket, ResultSetHeader } from 'mysql2';
import { createConnection } from 'mysql2/promise';

type DatabaseBindings = {
  DATABASE_URL?: string;
  TIDB_DATABASE_URL?: string;
  LOG_SQL?: string;
};

export type Bindings = Env &
  DatabaseBindings & {
    STRIPE_WEBHOOK_SECRET?: string;
    STRIPE_TEST_SECRET_KEY?: string;
    GITHUB_APP_CLIENT_SECRET?: string;
    OIDC_ISSUER?: string;
    OIDC_CLIENT_ID?: string;
    OIDC_CLIENT_SECRET?: string;
    GITHUB_ORGANIZATION?: string;
    GITHUB_APP_CLIENT_ID?: string;
    GITHUB_APP_INSTALLATION_ID?: string;
    GITHUB_APP_PRIVATE_KEY?: string;
    GITHUB_WEBHOOK_SECRET?: string;
  };

export type Database = MySqlDatabase<
  MySql2QueryResultHKT | TiDBServerlessQueryResultHKT,
  MySql2PreparedQueryHKT | TiDBServerlessPreparedQueryHKT,
  Record<string, never>
>;

export async function openDatabase(env: DatabaseBindings): Promise<{
  db: Database;
  close: () => void | Promise<void>;
} | null> {
  if (env.TIDB_DATABASE_URL) {
    return {
      db: tidb({ connection: { url: env.TIDB_DATABASE_URL } }),
      close: () => {},
    };
  }
  const uri = env.DATABASE_URL;
  if (!uri) return null;
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(uri).hostname)) {
    throw new Error('Use TIDB_DATABASE_URL for TiDB Cloud.');
  }
  const connection = await createConnection({
    uri,
    timezone: 'Z',
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectTimeout: 8_000,
    disableEval: true,
  });
  return {
    db: mysql({
      client: connection,
      logger:
        env.LOG_SQL === 'true'
          ? { logQuery: (query) => console.log('[SQL]', query) }
          : undefined,
    }),
    close: () => connection.end(),
  };
}

type MutationResult = FullResult | [ResultSetHeader, FieldPacket[]];

export function affectedRows(result: MutationResult) {
  return Array.isArray(result)
    ? result[0].affectedRows
    : (result.rowsAffected ?? 0);
}

export function insertedId(result: MutationResult) {
  const value = Array.isArray(result)
    ? result[0].insertId
    : result.lastInsertId;
  if (value === null || value === 0 || value === '0') {
    throw new Error('Database did not return the inserted ID.');
  }
  return BigInt(value);
}

export function isDuplicateEntry(error: unknown) {
  const cause = error instanceof Error ? (error.cause ?? error) : error;
  if (cause instanceof DatabaseError) {
    return ['1062', 'ER_DUP_ENTRY'].includes(cause.details?.code ?? '');
  }
  return (
    typeof cause === 'object' &&
    cause !== null &&
    'code' in cause &&
    cause.code === 'ER_DUP_ENTRY'
  );
}
