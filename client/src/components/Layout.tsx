import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { useAuth, useSession } from '../features/auth/AuthContext';
import { useI18n } from '../i18n';
import { api } from '../services/api';
import type { ShopSettings } from '../types';
import { LanguageToggle } from './LanguageToggle';

export interface LayoutContext {
  setShopName: (name: string) => void;
}

export function Layout() {
  const { logout } = useAuth();
  const { user, can } = useSession();
  const { t, applyDefault } = useI18n();
  const [shopName, setShopName] = useState('');

  useEffect(() => {
    api<{ settings: ShopSettings }>('/settings')
      .then(({ settings }) => {
        setShopName(settings.shopName);
        applyDefault(settings.defaultLanguage);
      })
      .catch(() => {}); // the header just falls back to the app name
  }, [applyDefault]);

  const links = [
    { to: '/', label: t('navHome'), show: true },
    { to: '/billing', label: t('navBilling'), show: can('sales:create') },
    { to: '/bills', label: t('navBills'), show: can('sales:reprint') },
    { to: '/products', label: t('navProducts'), show: can('products:view') },
    { to: '/stock', label: t('navStock'), show: can('purchases:create') || can('stock:adjust') },
    { to: '/customers', label: t('navCustomers'), show: can('customers:view') },
    { to: '/reports', label: t('navReports'), show: can('reports:view') },
    { to: '/staff', label: t('navStaff'), show: can('users:manage') },
    { to: '/settings', label: t('navSettings'), show: can('settings:manage') },
  ].filter((link) => link.show);

  return (
    <div className="min-h-screen md:flex">
      <nav className="print:hidden fixed inset-x-0 bottom-0 z-10 flex overflow-x-auto border-t border-slate-200 bg-white md:static md:w-56 md:flex-col md:gap-1 md:border-t-0 md:border-r md:p-3">
        {links.map((link) => (
          <NavLink
            key={link.to}
            to={link.to}
            end={link.to === '/'}
            className={({ isActive }) =>
              `flex min-h-14 min-w-max flex-1 items-center justify-center px-3 text-sm font-medium md:min-h-11 md:text-base md:flex-none md:justify-start md:rounded-md md:px-3 ${
                isActive ? 'bg-brand text-white' : 'text-slate-700 hover:bg-slate-100'
              }`
            }
          >
            {link.label}
          </NavLink>
        ))}
      </nav>

      <div className="min-w-0 flex-1">
        <header className="print:hidden flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
          <div>
            <p className="text-lg font-bold text-brand">{shopName || t('appName')}</p>
            <p className="text-sm text-slate-600">
              {user.displayName} · {t(user.role)}
            </p>
          </div>
          <div className="flex gap-2">
            <LanguageToggle />
            <button type="button" className="btn-secondary" onClick={() => void logout()}>
              {t('signOut')}
            </button>
          </div>
        </header>
        <main className="mx-auto max-w-5xl p-4 pb-24 md:p-6 print:max-w-none print:p-0">
          <Outlet context={{ setShopName } satisfies LayoutContext} />
        </main>
      </div>
    </div>
  );
}
