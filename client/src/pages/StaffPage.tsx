import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ErrorMessage } from '../components/ErrorMessage';
import { useSession } from '../features/auth/AuthContext';
import { PendingAccounts, ROLES } from '../features/auth/PendingAccounts';
import { useI18n } from '../i18n';
import { api } from '../services/api';
import type { Role, User } from '../types';
import { USERNAME_PATTERN } from '../utils/username';

const EMPTY = { displayName: '', username: '', password: '', role: 'billing_staff' as Role };

export function StaffPage() {
  const { user: me } = useSession();
  const { t } = useI18n();
  const [users, setUsers] = useState<User[] | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    try {
      setUsers((await api<{ users: User[] }>('/users')).users);
    } catch (e) {
      setError(e);
    }
  }, []);
  useEffect(() => void load(), [load]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const create = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api('/users', { method: 'POST', body: form });
      setForm(EMPTY);
    });
  };

  const toggleActive = (user: User) => {
    if (user.active && !window.confirm(t('confirmDeactivate'))) return;
    void run(() => api(`/users/${user.id}`, { method: 'PATCH', body: { active: !user.active } }));
  };

  const approve = (user: User, role: Role) => {
    if (role === 'owner' && !window.confirm(t('confirmApproveOwner'))) return;
    void run(() => api(`/users/${user.id}`, { method: 'PATCH', body: { role, active: true } }));
  };

  const reject = (user: User) => {
    if (!window.confirm(t('confirmReject'))) return;
    void run(() => api(`/users/${user.id}`, { method: 'DELETE' }));
  };

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t('navStaff')}</h1>
      <ErrorMessage error={error} />

      {users && (
        <PendingAccounts users={users.filter((u) => u.pending)} busy={busy} onApprove={approve} onReject={reject} />
      )}

      {users === null ? (
        <p>{t('loading')}</p>
      ) : (
        <ul className="card divide-y divide-slate-200 py-0">
          {users.filter((u) => !u.pending).map((user) => (
            <li key={user.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div>
                <p className="font-semibold wrap-anywhere">{user.displayName}</p>
                <p className="text-sm text-slate-600">
                  {user.username} · {t(user.role)} · {user.active ? t('active') : t('inactive')}
                </p>
              </div>
              {user.id === me.id ? (
                <span className="text-sm text-slate-500">{t('you')}</span>
              ) : (
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() => toggleActive(user)}
                >
                  {user.active ? t('deactivate') : t('activate')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={create} className="card space-y-4">
        <h2 className="text-lg font-semibold">{t('addStaff')}</h2>
        <label className="block space-y-1">
          <span className="font-medium">{t('fullName')}</span>
          <input
            className="input"
            required
            maxLength={80}
            value={form.displayName}
            onChange={(e) => setForm({ ...form, displayName: e.target.value })}
          />
        </label>
        <label className="block space-y-1">
          <span className="font-medium">{t('username')}</span>
          <input
            className="input"
            required
            pattern={USERNAME_PATTERN}
            title={t('usernameHint')}
            autoCapitalize="none"
            autoComplete="off"
            value={form.username}
            onChange={(e) => setForm({ ...form, username: e.target.value })}
          />
          <span className="text-sm text-slate-600">{t('usernameHint')}</span>
        </label>
        <label className="block space-y-1">
          <span className="font-medium">{t('password')}</span>
          <input
            className="input"
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
          <span className="text-sm text-slate-600">{t('passwordHint')}</span>
        </label>
        <label className="block space-y-1">
          <span className="font-medium">{t('role')}</span>
          <select
            className="input"
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value as Role })}
          >
            {ROLES.map((role) => (
              <option key={role} value={role}>
                {t(role)}
              </option>
            ))}
          </select>
        </label>
        <button className="btn" disabled={busy}>
          {t('create')}
        </button>
      </form>
    </div>
  );
}
