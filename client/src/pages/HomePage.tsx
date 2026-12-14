import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useSession } from '../features/auth/AuthContext';
import { Dashboard } from '../features/dashboard/Dashboard';
import { useI18n } from '../i18n';
import { api } from '../services/api';
import type { User } from '../types';

export function HomePage() {
  const { user, can } = useSession();
  const { t } = useI18n();
  const [connected, setConnected] = useState<boolean | null>(null);

  const [waiting, setWaiting] = useState(0);
  const managesUsers = can('users:manage');

  useEffect(() => {
    if (!managesUsers) return;
    // Only a reminder; the Staff screen shows any error.
    api<{ users: User[] }>('/users')
      .then(({ users }) => setWaiting(users.filter((u) => u.pending).length))
      .catch(() => {});
  }, [managesUsers]);

  useEffect(() => {
    api('/health')
      .then(() => setConnected(true))
      .catch(() => setConnected(false));
  }, []);

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">
        {t('welcome')}, {user.displayName}
      </h1>
      {waiting > 0 && (
        <Link to="/staff" className="card flex items-center justify-between gap-3 border-amber-300 bg-amber-50">
          <span className="font-medium">
            {t('pendingAccounts')}: {waiting}
          </span>
          <span aria-hidden="true">›</span>
        </Link>
      )}
      {can('sales:create') && (
        <Link to="/billing" className="btn w-full py-3 text-lg sm:w-auto">
          {t('startBilling')}
        </Link>
      )}
      {can('reports:view') && <Dashboard />}
      <div className="card flex items-center justify-between gap-3">
        <span className="font-medium">{t('serverStatus')}</span>
        <span className={connected === false ? 'text-red-700' : 'text-green-700'}>
          {connected === null ? t('loading') : connected ? `✓ ${t('statusOk')}` : `⚠ ${t('statusDown')}`}
        </span>
      </div>
      {can('products:view') && (
        <Link to="/devices" className="card flex items-center justify-between gap-3 hover:bg-slate-50">
          <span>
            <span className="block font-medium text-brand">{t('navDevices')}</span>
            <span className="block text-sm text-slate-600">{t('checkDevicesHint')}</span>
          </span>
          <span aria-hidden="true">›</span>
        </Link>
      )}
      <p className="card text-slate-600">{t('comingSoon')}</p>
    </div>
  );
}
