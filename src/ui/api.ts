export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch('/api' + path, options);
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const message =
      result && typeof result === 'object' && 'error' in result
        ? result.error
        : null;
    throw new Error(
      typeof message === 'string'
        ? message
        : '通信に失敗しました。もう一度お試しください。',
    );
  }
  return result as T;
}

export function post<T>(path: string, body: unknown = {}) {
  return api<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
