import { Button } from '@heroui/react';
import { ExternalLink, GitFork } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ProjectGitHub } from '../shared/projects';
import { api, post } from './api';

const labels: Record<string, string> = {
  pull_request: 'プルリクエスト',
  pull_request_review: 'レビュー',
  check_run: 'CIチェック',
};
const timeFormat = new Intl.DateTimeFormat('ja-JP', {
  dateStyle: 'short',
  timeStyle: 'short',
});

export function ProjectGitHubPanel({ projectId }: { projectId: string }) {
  const [details, setDetails] = useState<ProjectGitHub | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = `/projects/${projectId}/github`;

  useEffect(() => {
    const controller = new AbortController();
    void api<ProjectGitHub>(path, { signal: controller.signal })
      .then(setDetails)
      .catch(() => {});
    return () => controller.abort();
  }, [path]);

  async function create() {
    setBusy(true);
    setError('');
    try {
      await post(path, {});
      setDetails(await api<ProjectGitHub>(path));
    } catch (error) {
      setError(
        error instanceof Error ? error.message : '作成できませんでした。',
      );
    } finally {
      setBusy(false);
    }
  }

  if (!details?.available && !details?.repository) return null;
  return (
    <section className="dialog-form project-integration" aria-label="GitHub">
      <h3>GitHub</h3>
      {details.repository ? (
        <>
          <a
            className="button secondary"
            href={details.repository.url}
            target="_blank"
            rel="noreferrer"
          >
            <span>{details.repository.name}</span>
            <ExternalLink size={16} aria-hidden="true" />
          </a>
          {details.events.length ? (
            <ul className="passkey-list">
              {details.events.map((event) => {
                const [type, action] = event.type.split('.');
                return (
                  <li key={event.id}>
                    <div>
                      <strong>{labels[type] ?? type}</strong>{' '}
                      <span>{action}</span>
                    </div>
                    <time dateTime={event.receivedAt}>
                      {timeFormat.format(new Date(event.receivedAt))}
                    </time>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p>GitHubのイベントはまだありません。</p>
          )}
        </>
      ) : (
        <Button className="button secondary" isDisabled={busy} onPress={create}>
          <GitFork size={16} aria-hidden="true" />
          {busy ? 'リポジトリを作成中…' : '非公開リポジトリを作成'}
        </Button>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
