import { useState } from 'react';
import { useI18n } from '../../i18n';
import type { Role, User } from '../../types';

export const ROLES: Role[] = ['billing_staff', 'manager', 'owner'];

/** People who signed up and are waiting. The owner picks a role and approves, or rejects. */
export function PendingAccounts({
  users,
  busy,
  onApprove,
  onReject,
}: {
  users: User[];
  busy: boolean;
  onApprove: (user: User, role: Role) => void;
  onReject: (user: User) => void;
}) {
  const { t } = useI18n();
  const [roles, setRoles] = useState<Record<string, Role>>({});
  if (users.length === 0) return null;

  return (
    <section className="card border-amber-300 bg-amber-50" data-testid="pending-accounts">
      <h2 className="text-lg font-semibold">{t('pendingAccounts')}</h2>
      <p className="text-sm text-slate-700">{t('pendingHint')}</p>
      <ul className="divide-y divide-amber-200">
        {users.map((user) => {
          const role = roles[user.id] ?? 'billing_staff';
          return (
            <li key={user.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div className="min-w-0">
                <p className="break-words font-semibold">{user.displayName}</p>
                <p className="break-all text-sm text-slate-600">{user.username}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  className="input w-auto"
                  aria-label={`${t('role')}: ${user.displayName}`}
                  value={role}
                  onChange={(e) => setRoles({ ...roles, [user.id]: e.target.value as Role })}
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {t(r)}
                    </option>
                  ))}
                </select>
                <button type="button" className="btn" disabled={busy} onClick={() => onApprove(user, role)}>
                  {t('approve')}
                </button>
                <button type="button" className="btn-secondary" disabled={busy} onClick={() => onReject(user)}>
                  {t('reject')}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
