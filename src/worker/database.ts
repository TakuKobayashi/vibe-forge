import { drizzle } from 'drizzle-orm/mysql2'
import { createConnection } from 'mysql2/promise'

export type Bindings = Env & {
  APP_ORIGIN?: string
  DATABASE_URL?: string
  HYPERDRIVE?: Hyperdrive
  STRIPE_WEBHOOK_SECRET?: string
}

export async function openDatabase(env: Bindings) {
  const uri = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL
  if (!uri) return null
  if (
    !env.HYPERDRIVE &&
    !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(uri).hostname)
  ) {
    throw new Error('External database connections require Hyperdrive.')
  }
  const connection = await createConnection({
    uri,
    timezone: 'Z',
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectTimeout: 8_000,
    disableEval: true,
  })
  return { db: drizzle({ client: connection }), close: () => connection.end() }
}

export type Database = NonNullable<
  Awaited<ReturnType<typeof openDatabase>>
>['db']
