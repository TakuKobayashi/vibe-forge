import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/mysql2';
import { createConnection } from 'mysql2/promise';
import type { ProjectInput } from '../src/shared/projects';
import { projects, users } from '../src/worker/schema';
import { localDatabaseUrl } from './database-url';

const ownerEmail = 'project-seed@example.invalid';
const examples: Array<Omit<ProjectInput, 'deadline'> & { days: number }> = [
  {
    title: '自治体イベントを探せる地図',
    description:
      'CSVで公開された地域の催しを地図に表示する。スマートフォンでの検索体験を検証したい。',
    category: 'Webアプリ',
    budget: 120000,
    days: 30,
  },
  {
    title: '小さなチームのAI議事録',
    description:
      '文字起こしから決定事項と次のアクションを整理する。要約の精度を評価するテストも用意する。',
    category: 'AI・自動化',
    budget: 80000,
    days: 45,
  },
  {
    title: '写真家向けポートフォリオのデザイン',
    description:
      '写真を主役にした作品一覧と詳細ページを設計する。色、余白、読みやすさを見直したい。',
    category: 'デザイン',
    budget: 65000,
    days: 21,
  },
  {
    title: 'オープンデータのCSV検証ツール',
    description:
      '列名、文字コード、必須項目を確認して、行ごとのエラーを報告する。',
    category: 'ツール・その他',
    budget: 45000,
    days: 14,
  },
];

const connection = await createConnection({
  uri: localDatabaseUrl(),
  timezone: 'Z',
});
try {
  const db = drizzle({ client: connection });
  const now = new Date();
  const inserted = await db.transaction(async (tx) => {
    await tx
      .insert(users)
      .values({
        email: ownerEmail,
        webauthnUserId: randomBytes(32).toString('base64url'),
        createdAt: now,
        updatedAt: now,
      })
      .onDuplicateKeyUpdate({ set: { id: sql`${users.id}` } });
    const [owner] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, ownerEmail))
      .for('update');
    const existing = await tx
      .select({ title: projects.title })
      .from(projects)
      .where(eq(projects.userId, owner.id))
      .for('update');
    const titles = new Set(existing.map(({ title }) => title));
    const missing = examples.filter(({ title }) => !titles.has(title));
    if (!missing.length) return 0;
    await tx.insert(projects).values(
      missing.map(({ days, ...project }) => ({
        ...project,
        userId: owner.id,
        deadline: new Date(+now + days * 86_400_000).toISOString().slice(0, 10),
        createdAt: now,
        updatedAt: now,
      })),
    );
    return missing.length;
  });
  console.log(
    `Seeded ${inserted} new project(s). ${examples.length} development projects are available.`,
  );
} finally {
  await connection.end();
}
