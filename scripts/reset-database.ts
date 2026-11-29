import { createConnection } from 'mysql2/promise';
import type { RowDataPacket } from 'mysql2/promise';
import { localDatabaseUrl } from './database-url';

const url = new URL(localDatabaseUrl());
const database = decodeURIComponent(url.pathname.slice(1));
if (
  ['information_schema', 'mysql', 'performance_schema', 'sys'].includes(
    database.toLowerCase(),
  )
) {
  throw new Error('System databases cannot be reset.');
}

const connection = await createConnection({
  host: url.hostname === '[::1]' ? '::1' : url.hostname,
  port: url.port ? Number(url.port) : undefined,
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  database,
});
try {
  const [tables] = await connection.query<
    (RowDataPacket & { TABLE_NAME: string })[]
  >(
    `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'`,
  );
  if (tables.length) {
    const names = tables.map(
      ({ TABLE_NAME }) => `\`${TABLE_NAME.replaceAll('`', '``')}\``,
    );
    await connection.query('SET SESSION foreign_key_checks = 0');
    await connection.query(`DROP TABLE IF EXISTS ${names.join(', ')}`);
  }
  console.log(`Dropped ${tables.length} table(s) from ${database}.`);
} finally {
  await connection.end();
}
