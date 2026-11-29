import { Button } from '@heroui/react';
import { CreditCard } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, post } from './api';

const labels = {
  pending: '仮押さえの結果を待っています',
  authorized: '仮押さえ済み',
  paid: '決済済み',
  expired: 'Checkoutの期限切れ',
  canceled: '仮押さえ解除済み',
};
type Payment = { available: boolean; status: keyof typeof labels | null };

export function ProjectPaymentPanel({ projectId }: { projectId: string }) {
  const path = `/projects/${projectId}/payment`;
  const [payment, setPayment] = useState<Payment | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void api<Payment>(path, { signal: controller.signal })
      .then(setPayment)
      .catch(() => {});
    return () => controller.abort();
  }, [path]);

  async function act(openCheckout: boolean) {
    setBusy(true);
    setError('');
    try {
      if (openCheckout) {
        const { url } = await post<{ url: string }>(path);
        window.location.assign(url);
        return;
      }
      setPayment(await api<Payment>(path));
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Stripeに接続できませんでした。',
      );
    }
    setBusy(false);
  }

  if (!payment?.available && !payment?.status) return null;
  const { status } = payment;
  return (
    <section
      className="dialog-form project-integration"
      aria-label="Stripeテスト決済"
    >
      <h3>Stripeテスト決済</h3>
      {status && <p role="status">{labels[status]}</p>}
      {payment.available && status !== 'authorized' && status !== 'paid' && (
        <Button
          className="button secondary"
          isDisabled={busy}
          onPress={() => act(true)}
        >
          <CreditCard size={16} aria-hidden="true" />
          {status === 'pending'
            ? 'テストCheckoutを開く'
            : '予算の仮押さえを試す'}
        </Button>
      )}
      {status && (
        <Button
          className="text-button"
          isDisabled={busy}
          onPress={() => act(false)}
        >
          状態を更新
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
