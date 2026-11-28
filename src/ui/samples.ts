import type { Project } from '../shared/projects';

export const samples: Project[] = [
  {
    id: 'sample-1',
    title: '小さなチームのためのAI議事録',
    description:
      'ミーティングの記録から、決定事項と次のアクションを自動で整理するツールを作りたい。',
    category: 'AI・自動化',
    budget: 80000,
    deadline: '2027-01-20',
    createdAt: '2026-11-27T09:00:00Z',
    sample: true,
  },
  {
    id: 'sample-2',
    title: 'ローカルイベントを見つける地図',
    description:
      '地域のマルシェや展示会を地図で探せる、モバイルファーストのWebアプリ。',
    category: 'Webアプリ',
    budget: 120000,
    deadline: '2027-01-31',
    createdAt: '2026-11-26T09:00:00Z',
    sample: true,
  },
  {
    id: 'sample-3',
    title: '個人クリエイターのポートフォリオ',
    description:
      '写真やイラストをさっと公開できる、余白とタイポグラフィを大切にしたデザイン。',
    category: 'デザイン',
    budget: 65000,
    deadline: '2027-02-10',
    createdAt: '2026-11-25T09:00:00Z',
    sample: true,
  },
];
