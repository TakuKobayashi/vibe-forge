import { Button } from '@heroui/react';
import { HeadContent, Scripts, createRootRoute } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import style from '../styles.css?url';

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'VibeForge — プロジェクトを探す' },
      {
        name: 'description',
        content:
          'アイデアに予算を。開発に自由を。AIと人が集う共同開発プラットフォーム。',
      },
    ],
    links: [{ rel: 'stylesheet', href: style }],
  }),
  shellComponent: Document,
  notFoundComponent: () => (
    <main className="not-found">
      <h1>ページが見つかりません</h1>
      <Button
        className="button primary"
        onPress={() => {
          window.location.href = '/';
        }}
      >
        プロジェクトへ戻る
      </Button>
    </main>
  ),
});

function Document({ children }: { children: ReactNode }) {
  return (
    <html lang="ja">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
