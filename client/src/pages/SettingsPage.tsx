import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useOutletContext } from 'react-router';
import { ErrorMessage } from '../components/ErrorMessage';
import type { LayoutContext } from '../components/Layout';
import { useSession } from '../features/auth/AuthContext';
import { setShopSettings } from '../features/settings/shopSettings';
import { useI18n } from '../i18n';
import { api, apiBlob } from '../services/api';
import type { Language, ShopSettings } from '../types';
import { downloadBlob } from '../utils/download';

// The discount is kept as text while editing, so an empty box is not saved as 0.
type Form = Omit<ShopSettings, 'maxDiscountPercent'> & {
  maxDiscountPercent: string;
};

const toForm = (s: ShopSettings): Form => ({
  ...s,
  maxDiscountPercent: String(s.maxDiscountPercent),
});

const pad = (n: number) => String(n).padStart(2, '0');

/** Same name the server gives the file: puja-billing-backup-2026-01-31-18-05.jsonl.gz */
function backupFileName(now = new Date()) {
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `puja-billing-backup-${date}-${pad(now.getHours())}-${pad(now.getMinutes())}.jsonl.gz`;
}

function BackupCard() {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function download() {
    setBusy(true);
    setDone(false);
    setError(null);
    try {
      downloadBlob(backupFileName(), await apiBlob('/backup'));
      setDone(true);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-3">
      <h2 className="text-xl font-bold">{t('backupTitle')}</h2>
      <p className="text-slate-700">{t('backupHint')}</p>
      <p className="text-sm text-slate-600">{t('backupPrivate')}</p>
      <ErrorMessage error={error} />
      <div className="flex items-center gap-3">
        <button type="button" className="btn" disabled={busy} onClick={() => void download()}>
          {busy ? t('preparing') : t('downloadBackup')}
        </button>
        {done && (
          <span role="status" className="text-green-700">
            ✓ {t('backupDownloaded')}
          </span>
        )}
      </div>
    </section>
  );
}

export function SettingsPage() {
  const { can } = useSession();
  const { t } = useI18n();
  const { setShopName } = useOutletContext<LayoutContext>();
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(() => {
    setError(null);
    api<{ settings: ShopSettings }>('/settings')
      .then(({ settings }) => setForm(toForm(settings)))
      .catch(setError);
  }, []);
  useEffect(load, [load]);

  if (!form) {
    return error ? (
      <div className="space-y-3">
        <ErrorMessage error={error} />
        <button type="button" className="btn-secondary" onClick={load}>
          {t('retry')}
        </button>
      </div>
    ) : (
      <p>{t('loading')}</p>
    );
  }

  const update = (changes: Partial<Form>) => {
    setForm({ ...form, ...changes });
    setSaved(false);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { settings } = await api<{ settings: ShopSettings }>('/settings', {
        method: 'PATCH',
        body: { ...form, maxDiscountPercent: Number(form!.maxDiscountPercent) },
      });
      setForm(toForm(settings));
      setShopSettings(settings);
      setShopName(settings.shopName);
      setSaved(true);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const textField = (
    key: 'shopName' | 'address' | 'phone' | 'invoicePrefix' | 'invoiceFooter',
    maxLength: number,
  ) => (
    <label className="block space-y-1">
      <span className="font-medium">{t(key)}</span>
      <input
        className="input"
        maxLength={maxLength}
        required={key === 'invoicePrefix'}
        value={form[key]}
        onChange={(e) => update({ [key]: e.target.value })}
      />
    </label>
  );

  const tick = (
    key: 'roundBills' | 'billingStaffCanDiscount' | 'billingStaffCanGiveUdhar' | 'billingStaffCanReturn',
    label: string,
    hint?: string,
  ) => (
    <label className="flex min-h-11 items-center gap-3">
      <input
        type="checkbox"
        className="size-5 shrink-0 accent-brand"
        checked={form[key]}
        onChange={(e) => update({ [key]: e.target.checked })}
      />
      <span>
        <span className="font-medium">{label}</span>
        {hint && <span className="block text-sm text-slate-600">{hint}</span>}
      </span>
    </label>
  );

  return (
    <div className="space-y-4">
      <form onSubmit={submit} className="card space-y-4">
        <h1 className="text-xl font-bold">{t('navSettings')}</h1>
        {textField('shopName', 120)}
        {textField('address', 300)}
        {textField('phone', 20)}
        {textField('invoicePrefix', 10)}
        {textField('invoiceFooter', 300)}
        <label className="block space-y-1">
          <span className="font-medium">{t('defaultLanguage')}</span>
          <select
            className="input"
            value={form.defaultLanguage}
            onChange={(e) => update({ defaultLanguage: e.target.value as Language })}
          >
            <option value="en">English</option>
            <option value="hi">हिन्दी</option>
          </select>
        </label>
        <label className="block space-y-1">
          <span className="font-medium">{t('receiptWidth')}</span>
          <select
            className="input"
            value={form.receiptWidthMm}
            onChange={(e) => update({ receiptWidthMm: Number(e.target.value) as 58 | 80 })}
          >
            <option value={80}>80 mm</option>
            <option value={58}>58 mm</option>
          </select>
          <span className="block text-sm text-slate-600">{t('receiptWidthHint')}</span>
        </label>
        <label className="block space-y-1">
          <span className="font-medium">{t('maxDiscount')}</span>
          <input
            className="input"
            type="number"
            min={0}
            max={100}
            step="0.01"
            required
            value={form.maxDiscountPercent}
            onChange={(e) => update({ maxDiscountPercent: e.target.value })}
          />
        </label>
        {tick('roundBills', t('roundBills'), t('roundBillsHint'))}
        {tick('billingStaffCanDiscount', t('staffCanDiscount'))}
        {tick('billingStaffCanGiveUdhar', t('staffCanGiveUdhar'), t('staffCanGiveUdharHint'))}
        {tick('billingStaffCanReturn', t('staffCanReturn'), t('staffCanReturnHint'))}
        <ErrorMessage error={error} />
        <div className="flex items-center gap-3">
          <button className="btn" disabled={busy}>
            {busy ? t('saving') : t('save')}
          </button>
          {saved && (
            <span role="status" className="text-green-700">
              ✓ {t('saved')}
            </span>
          )}
        </div>
      </form>
      {can('backup:download') && <BackupCard />}
    </div>
  );
}
