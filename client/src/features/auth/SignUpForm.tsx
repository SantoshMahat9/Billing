import { useState, type FormEvent } from 'react';
import { ErrorMessage } from '../../components/ErrorMessage';
import { useI18n } from '../../i18n';
import { api } from '../../services/api';
import { USERNAME_PATTERN } from '../../utils/username';

/** Asks for an account. The owner has to approve it before it can sign in. */
export function SignUpForm({ onDone }: { onDone: (username: string) => void }) {
  const { t } = useI18n();
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const different = again !== '' && again !== password;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (again !== password) return;
    setBusy(true);
    setError(null);
    try {
      await api('/auth/signup', { method: 'POST', body: { displayName, username, password } });
      onDone(username);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <h2 className="text-lg font-semibold">{t('create')}</h2>
      <p className="text-sm text-slate-600">{t('signUpNote')}</p>
      <label className="block space-y-1">
        <span className="font-medium">{t('fullName')}</span>
        <input
          className="input"
          autoComplete="name"
          autoFocus
          required
          maxLength={80}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
      </label>
      <label className="block space-y-1">
        <span className="font-medium">{t('username')}</span>
        <input
          className="input"
          autoComplete="username"
          autoCapitalize="none"
          required
          pattern={USERNAME_PATTERN}
          title={t('usernameHint')}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <span className="text-sm text-slate-600">{t('usernameHint')}</span>
      </label>
      <label className="block space-y-1">
        <span className="font-medium">{t('password')}</span>
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <span className="text-sm text-slate-600">{t('passwordHint')}</span>
      </label>
      <label className="block space-y-1">
        <span className="font-medium">{t('passwordAgain')}</span>
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          required
          aria-invalid={different}
          value={again}
          onChange={(e) => setAgain(e.target.value)}
        />
        {different && (
          <span role="alert" className="text-sm font-medium text-red-700">
            ⚠ {t('passwordsDiffer')}
          </span>
        )}
      </label>
      <ErrorMessage error={error} />
      <button className="btn w-full" disabled={busy || different}>
        {busy ? t('saving') : t('create')}
      </button>
    </form>
  );
}
