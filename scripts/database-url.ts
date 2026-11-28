import { loadEnvFile } from 'node:process';

export function databaseUrl() {
  if (!process.env.DATABASE_URL && !process.env.CI) {
    try {
      loadEnvFile('.env');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  const input = process.env.DATABASE_URL;
  if (!input || !URL.canParse(input))
    throw new Error('Set DATABASE_URL to a MySQL connection URL.');
  const url = new URL(input);
  if (url.protocol !== 'mysql:' || !url.username || url.pathname.length < 2) {
    throw new Error('DATABASE_URL must specify a MySQL user and database.');
  }
  return url;
}

export function isLoopback(url: URL) {
  return ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
}

export function localDatabaseUrl() {
  const url = databaseUrl();
  if (!isLoopback(url))
    throw new Error('This command is limited to a local TiDB connection.');
  return url.toString();
}
