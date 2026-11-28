import { defineConfig } from 'drizzle-kit';
import config from './drizzle.config';
import { databaseUrl, isLoopback } from './scripts/database-url';

const url = databaseUrl();
if (!isLoopback(url)) {
  url.searchParams.set(
    'ssl',
    JSON.stringify({
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
      verifyIdentity: true,
      ca: process.env.TIDB_MIGRATION_CA_PEM || undefined,
    }),
  );
}

export default defineConfig({
  ...config,
  dbCredentials: { url: url.toString() },
});
