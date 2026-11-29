import { Button, Input } from '@heroui/react';
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser';
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { Fingerprint, Mail } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api, post } from './api';
import { ExternalLogin } from './external-login';

export type User = { email: string };
type Enrollment = {
  options: PublicKeyCredentialCreationOptionsJSON;
  existingAccount: boolean;
};

function passkeysAvailable() {
  if (!window.isSecureContext) {
    throw new Error(
      'パスキーを使うにはHTTPSで開いてください。ローカル開発では http://localhost:3000 を使えます。',
    );
  }
  if (!browserSupportsWebAuthn()) {
    throw new Error('このブラウザではパスキーを利用できません。');
  }
}

export function SignIn({
  busy,
  setBusy,
  onAuthenticated,
  emailCodeAvailable,
}: {
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onAuthenticated: (user: User, message: string) => void;
  emailCodeAvailable: boolean;
}) {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [step, setStep] = useState<'sign-in' | 'email' | 'code' | 'enroll'>(
    'sign-in',
  );
  const [codeRequest, setCodeRequest] = useState<{
    token: string;
    mockCode?: string;
  } | null>(null);
  const [code, setCode] = useState('');
  const [proof, setProof] = useState('');
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (error) {
      if (error instanceof Error && step === 'enroll') {
        if (error.name === 'InvalidStateError') {
          setError(
            'このパスキーは登録済みです。ログインするか、別の方法で登録してください。',
          );
          return;
        }
        if (
          ['NotAllowedError', 'AbortError', 'ConstraintError'].includes(
            error.name,
          )
        ) {
          setError(
            'パスキーを作成できませんでした。端末のPINや生体認証の設定を確認するか、別の方法で登録してください。',
          );
          return;
        }
      }
      if (
        error instanceof Error &&
        ['NotAllowedError', 'AbortError'].includes(error.name)
      ) {
        setError(
          'パスキーの操作が完了しませんでした。パスキーがない場合はメールコードを使えます。',
        );
        return;
      }
      setError(
        error instanceof Error ? error.message : '認証を完了できませんでした。',
      );
    } finally {
      setBusy(false);
    }
  }

  function signIn() {
    void run(async () => {
      passkeysAvailable();
      const optionsJSON = await post<PublicKeyCredentialRequestOptionsJSON>(
        '/auth/login/options',
        {},
      );
      const credential = await startAuthentication({ optionsJSON });
      const { user } = await post<{ user: User }>('/auth/login/verify', {
        challenge: optionsJSON.challenge,
        credential,
      });
      onAuthenticated(user, 'パスキーでログインしました。');
    });
  }

  function sendCode() {
    if (!email.trim()) {
      setError('メールコードを受け取るメールアドレスを入力してください。');
      return;
    }
    void run(async () => {
      const request = await post<{ token: string; mockCode?: string }>(
        '/auth/email/request',
        { email },
      );
      setCodeRequest(request);
      setCode('');
      setProof('');
      setEnrollment(null);
      setStep('code');
    });
  }

  function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!codeRequest) return;
    void run(async () => {
      const response = await post<{ proof: string }>('/auth/email/verify', {
        token: codeRequest.token,
        code,
      });
      setProof(response.proof);
      setCodeRequest(null);
      setCode('');
      setStep('enroll');
    });
  }

  function enroll(useLocalDevice: boolean) {
    void run(async () => {
      passkeysAvailable();
      const registered =
        enrollment ??
        (await post<Enrollment>('/auth/register/options', { proof }));
      setEnrollment(registered);
      const optionsJSON = useLocalDevice
        ? registered.options
        : {
            ...registered.options,
            authenticatorSelection: {
              ...registered.options.authenticatorSelection,
              authenticatorAttachment: undefined,
            },
            hints: [],
          };
      const credential = await startRegistration({ optionsJSON });
      setEnrollment(null);
      setProof('');
      const { user } = await post<{ user: User }>('/auth/register/verify', {
        challenge: optionsJSON.challenge,
        credential,
      });
      onAuthenticated(
        user,
        registered.existingAccount
          ? '新しいパスキーを追加しました。'
          : 'アカウントを作成しました。',
      );
    });
  }

  const message = error && (
    <p className="error" role="alert">
      {error}
    </p>
  );
  const back = (
    <Button
      className="text-button"
      isDisabled={busy}
      onPress={() => {
        setError('');
        setStep('sign-in');
      }}
    >
      ログインに戻る
    </Button>
  );

  if (step === 'email')
    return (
      <form
        className="dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          sendCode();
        }}
      >
        <label>
          メールアドレス
          <Input
            className="field"
            type="email"
            name="email"
            autoComplete="email"
            maxLength={254}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            required
          />
        </label>
        {message}
        <Button className="button primary" type="submit" isDisabled={busy}>
          確認コードを発行
        </Button>
        {back}
      </form>
    );

  if (step === 'code')
    return (
      <form className="dialog-form" onSubmit={verifyCode}>
        <p>{email} の確認コードを入力してください。</p>
        {codeRequest?.mockCode && (
          <p>
            開発用の確認コードは <strong>{codeRequest.mockCode}</strong>{' '}
            です。実際のメール送信は行いません。
          </p>
        )}
        <label>
          確認コード
          <Input
            className="field"
            name="code"
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            required
          />
        </label>
        {message}
        <Button className="button primary" type="submit" isDisabled={busy}>
          コードを確認
        </Button>
        <Button className="text-button" isDisabled={busy} onPress={sendCode}>
          コードを再発行
        </Button>
        {back}
      </form>
    );

  if (step === 'enroll')
    return (
      <form
        className="dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          enroll(true);
        }}
      >
        <p>
          メールアドレスの確認が完了しました。Windows
          HelloのPINや指紋認証、MacのTouch
          IDなど、この端末で使える認証方法でパスキーを作成できます。
        </p>
        {message}
        {proof || enrollment ? (
          <>
            <Button className="button primary" type="submit" isDisabled={busy}>
              <Fingerprint size={18} />
              この端末でパスキーを作成
            </Button>
            <Button
              className="button secondary"
              isDisabled={busy}
              onPress={() => enroll(false)}
            >
              セキュリティキーなど別の方法で登録
            </Button>
          </>
        ) : (
          <Button
            className="button secondary"
            isDisabled={busy}
            onPress={sendCode}
          >
            確認コードを再発行
          </Button>
        )}
        {back}
      </form>
    );

  return (
    <div className="dialog-form">
      {message}
      <Button className="button primary" onPress={signIn} isDisabled={busy}>
        <Fingerprint size={18} />
        パスキーでログイン
      </Button>
      <ExternalLogin />
      {emailCodeAvailable ? (
        <Button
          className="button secondary"
          isDisabled={busy}
          onPress={() => {
            setError('');
            setStep('email');
          }}
        >
          <Mail size={16} />
          メールコードで登録・端末追加
        </Button>
      ) : (
        <p>
          メールコードによる登録・端末追加はローカル開発環境で利用できます。
        </p>
      )}
    </div>
  );
}

type DevicePasskey = { id: string; createdAt: string };
type KeyList = { passkeys: DevicePasskey[]; canRemoveLast: boolean };
const date = new Intl.DateTimeFormat('ja-JP', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function PasskeySettings({
  busy,
  setBusy,
}: {
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const [result, setResult] = useState<KeyList | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void api<KeyList>('/auth/passkeys', { signal: controller.signal })
      .then(setResult)
      .catch((error: Error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, []);

  async function remove(id: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await post('/auth/passkeys/remove', { id });
      setResult(
        (current) =>
          current && {
            ...current,
            passkeys: current.passkeys.filter((key) => key.id !== id),
          },
      );
      setConfirmId(null);
      setNotice('パスキーの登録を解除しました。');
    } catch (error) {
      setError(
        error instanceof Error ? error.message : '登録解除できませんでした。',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dialog-form">
      <h3>登録済みのパスキー</h3>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {!result && !error && <p>読み込み中…</p>}
      {result?.passkeys.length === 0 && <p>登録済みのパスキーはありません。</p>}
      {result && result.passkeys.length > 0 && (
        <ul className="passkey-list">
          {result.passkeys.map((key) => (
            <li key={key.id}>
              <div>
                <strong>パスキー</strong>
                <p>登録日時 {date.format(new Date(key.createdAt))}</p>
              </div>
              {confirmId === key.id ? (
                <div className="passkey-actions">
                  <Button
                    className="button secondary"
                    isDisabled={busy}
                    onPress={() => setConfirmId(null)}
                  >
                    キャンセル
                  </Button>
                  <Button
                    className="button secondary"
                    isDisabled={busy}
                    onPress={() => void remove(key.id)}
                  >
                    解除する
                  </Button>
                </div>
              ) : (
                <Button
                  className="button secondary"
                  isDisabled={
                    busy ||
                    (!result.canRemoveLast && result.passkeys.length === 1)
                  }
                  onPress={() => setConfirmId(key.id)}
                >
                  登録解除
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {result && !result.canRemoveLast && result.passkeys.length === 1 && (
        <p>ログインできるよう、パスキーを1件以上残してください。</p>
      )}
    </div>
  );
}
