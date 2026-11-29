import { Button } from '@heroui/react';
import { GitFork, KeyRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, post } from './api';

const providers = {
  github: { label: 'GitHub', Icon: GitFork },
  oidc: { label: 'SSO', Icon: KeyRound },
} as const;
type Provider = keyof typeof providers;

export function ExternalLogin({ link = false }: { link?: boolean }) {
  const [status, setStatus] = useState<{
    available: Record<Provider, boolean>;
    linked: Provider[];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void api<NonNullable<typeof status>>('/auth/providers', {
      signal: controller.signal,
    })
      .then(setStatus)
      .catch(() => {});
    return () => controller.abort();
  }, []);

  async function start(provider: Provider) {
    setBusy(true);
    setError('');
    try {
      const { url } = await post<{ url: string }>(
        `/auth/external/${provider}/start`,
        { link },
      );
      window.location.assign(url);
    } catch (error) {
      setError(
        error instanceof Error ? error.message : '認証を開始できませんでした。',
      );
      setBusy(false);
    }
  }

  if (!status) return null;
  return (
    <>
      {(Object.keys(providers) as Provider[])
        .filter((provider) => status.available[provider])
        .map((provider) => {
          const { label, Icon } = providers[provider];
          const linked = link && status.linked.includes(provider);
          return (
            <Button
              key={provider}
              className="button secondary"
              isDisabled={busy || linked}
              onPress={() => start(provider)}
            >
              <Icon size={16} aria-hidden="true" />
              {linked
                ? `${label}と連携済み`
                : link
                  ? `${label}と連携`
                  : `${label}でログイン`}
            </Button>
          );
        })}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
