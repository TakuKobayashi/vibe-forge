import { constants } from 'node:fs';
import { copyFile, readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';

try {
  await copyFile('.env.example', '.env', constants.COPYFILE_EXCL);
  console.log('Created .env from .env.example.');
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
}

const { DATABASE_URL: databaseUrl } = parseEnv(await readFile('.env', 'utf8'));
if (!databaseUrl || !URL.canParse(databaseUrl)) {
  throw new Error('Set DATABASE_URL in .env using the value in .env.example.');
}

const url = new URL(databaseUrl);
if (
  url.protocol !== 'mysql:' ||
  !['127.0.0.1', 'localhost'].includes(url.hostname) ||
  url.port !== '4000' ||
  url.pathname !== '/vibeforge'
) {
  throw new Error(
    'Local setup requires the Docker TiDB connection from .env.example.',
  );
}

if (process.env.DATABASE_URL && process.env.DATABASE_URL !== databaseUrl) {
  throw new Error(
    'Remove the DATABASE_URL shell override before running local setup.',
  );
}
