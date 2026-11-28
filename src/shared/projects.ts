import { z } from 'zod';

export const categories = [
  'Webアプリ',
  'AI・自動化',
  'デザイン',
  'ツール・その他',
] as const;
export const projectInput = z.object({
  title: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(3000),
  category: z.enum(categories),
  budget: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  deadline: z.iso.date(),
});

export type ProjectInput = z.infer<typeof projectInput>;
export type Project = ProjectInput & {
  id: string;
  createdAt: string;
  sample?: boolean;
};

export type ProjectGitHub = {
  available: boolean;
  repository: { name: string; url: string } | null;
  events: { id: string; type: string; receivedAt: string }[];
};
