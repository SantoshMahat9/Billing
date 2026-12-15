import { useState, type FormEvent } from 'react';
import { ErrorMessage } from '../components/ErrorMessage';
import { LanguageToggle } from '../components/LanguageToggle';
import { SlowServerHint } from '../components/SlowServerHint';
import { useAuth } from '../features/auth/AuthContext';
import { SignUpForm } from '../features/auth/SignUpForm';
import { useI18n } from '../i18n';

export function LoginPage() {
  const { login } = useAuth();
  const { t } = useI18n();
  const [signingUp, setSigningUp] = useState(false);
  const [requested, setRequested] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setRequested(false);
    try {
      await login(username, password);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="card w-full max-w-sm space-y-4">
        <h1 className="text-xl font-bold text-brand">{t('appName')}</h1>
        {signingUp ? (
          <SignUpForm
            onDone={(name) => {
              setUsername(name);
              setRequested(true);
              setSigningUp(false);
            }}
          />
        ) : (
          <form onSubmit={submit} className="space-y-4">
            {requested && (
              <p role="status" className="rounded-md border border-green-300 bg-green-50 px-3 py-2 text-green-900">
                ✓ {t('signUpDone')}
              </p>
            )}
            <label className="block space-y-1">
              <span className="font-medium">{t('username')}</span>
              <input
                className="input"
                autoComplete="username"
                autoCapitalize="none"
                autoFocus
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">{t('password')}</span>
              <input
                className="input"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <ErrorMessage error={error} />
            <SlowServerHint waiting={busy} />
            <button className="btn w-full" disabled={busy}>
              {busy ? t('signingIn') : t('signIn')}
            </button>
          </form>
        )}
        <button
          type="button"
          className="btn-secondary w-full"
          onClick={() => {
            setSigningUp(!signingUp);
            setPassword('');
            setError(null);
            setRequested(false);
          }}
        >
          {signingUp ? t('backToSignIn') : t('create')}
        </button>
        <div className="flex justify-center">
          <LanguageToggle />
        </div>
      </div>
    </main>
  );
}
