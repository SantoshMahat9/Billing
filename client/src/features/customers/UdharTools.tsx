import { useState, type FormEvent } from 'react';
import { ErrorMessage } from '../../components/ErrorMessage';
import { useI18n } from '../../i18n';
import type { TranslationKey } from '../../i18n/translations';
import { api, apiBlob } from '../../services/api';
import type { Customer } from '../../types';
import { formatDay, periodQuery, today } from '../../utils/dates';
import { downloadBlob } from '../../utils/download';
import { newKey } from '../../utils/keys';
import { formatRupees, parseRupees } from '../../utils/money';
import { reminderMessage, whatsappDigits, whatsappLink } from '../../utils/whatsapp';
import { useShopSettings } from '../settings/shopSettings';

/** The day a customer promised to pay, with "Late" or "Today" next to it. */
export function PayByLabel({ customer }: { customer: Pick<Customer, 'payByDate' | 'balancePaise'> }) {
  const { t, language } = useI18n();
  if (!customer.payByDate || customer.balancePaise <= 0) return null;
  const now = today();
  const late = customer.payByDate < now;
  return (
    <span className={late ? 'font-semibold text-red-700' : 'text-slate-700'}>
      {t('payBy')}: {formatDay(customer.payByDate, language)}
      {late && ` · ⚠ ${t('late')}`}
      {customer.payByDate === now && ` · ${t('today')}`}
    </span>
  );
}

export function PayByForm({ customer, onSaved }: { customer: Customer; onSaved: () => void }) {
  const { t } = useI18n();
  const [day, setDay] = useState(customer.payByDate ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function save(payByDate: string | null) {
    setBusy(true);
    setError(null);
    try {
      await api(`/customers/${customer.id}/pay-by`, { method: 'PATCH', body: { payByDate } });
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (day && !busy) void save(day);
      }}
    >
      <label className="block space-y-1">
        <span className="font-medium">{t('payByQuestion')}</span>
        <input className="input" type="date" min={today()} value={day} onChange={(e) => setDay(e.target.value)} />
      </label>
      <p className="text-sm text-slate-600">{t('payByHint')}</p>
      <ErrorMessage error={error} />
      <div className="flex flex-wrap gap-2">
        <button className="btn" disabled={!day || busy}>
          {busy ? t('saving') : t('saveDate')}
        </button>
        {customer.payByDate && (
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => void save(null)}>
            {t('removeDate')}
          </button>
        )}
      </div>
    </form>
  );
}

const GIVEN_AS = ['cash', 'upi', 'other'] as const;

/** Udhar that has no bill, such as cash lent. */
export function GiveUdharForm({ customer, onSaved }: { customer: Customer; onSaved: (entryNumber: string) => void }) {
  const { t } = useI18n();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<(typeof GIVEN_AS)[number]>('cash');
  const [note, setNote] = useState('');
  // Kept until it is saved, so a retry never records it twice.
  const [key] = useState(newKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const amountPaise = parseRupees(amount);
  const valid = amountPaise !== null && amountPaise > 0;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || !note.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ entry: { entryNumber: string } }>(`/customers/${customer.id}/udhar`, {
        method: 'POST',
        body: { amountPaise, method, note: note.trim(), idempotencyKey: key },
      });
      onSaved(res.entry.entryNumber);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="block space-y-1">
        <span className="font-medium">{t('paymentAmount')}</span>
        <input
          className="input tabular-nums"
          inputMode="decimal"
          aria-invalid={amount !== '' && !valid}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        {amount !== '' && amountPaise === null && (
          <span role="alert" className="block text-sm text-red-700">⚠ {t('invalidAmount')}</span>
        )}
      </label>
      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t('givenAs')}>
        {GIVEN_AS.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={method === m}
            className={method === m ? 'btn' : 'btn-secondary'}
            onClick={() => setMethod(m)}
          >
            {method === m && '✓ '}
            {t(`given_${m}` as TranslationKey)}
          </button>
        ))}
      </div>
      <p className="text-sm text-slate-600">{t(method === 'other' ? 'givenOtherHint' : 'givenMoneyHint')}</p>
      <label className="block space-y-1">
        <span className="font-medium">{t('udharNote')}</span>
        <input className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        <span className="block text-sm text-slate-600">{t('udharNoteHint')}</span>
      </label>
      <ErrorMessage error={error} />
      {/* The amount is on the button: a saved entry cannot be edited. */}
      <button className="btn w-full" disabled={!valid || !note.trim() || busy}>
        {busy ? t('saving') : `${t('addToUdhar')}${valid ? ` ${formatRupees(amountPaise)}` : ''}`}
      </button>
    </form>
  );
}

/** Opens WhatsApp with the message typed in. A person checks it and presses Send; nothing goes out by itself. */
export function ReminderPanel({ customer }: { customer: Customer }) {
  const { t, language } = useI18n();
  const shop = useShopSettings();
  const [number, setNumber] = useState(customer.whatsappNumber || customer.phone);
  if (!shop) return <p>{t('loading')}</p>;
  const message = reminderMessage(customer, shop, t, language);
  const digits = whatsappDigits(number);

  return (
    <div className="space-y-3">
      {!customer.whatsappOptIn && (
        <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
          {t('reminderNotAgreed')}
        </p>
      )}
      <label className="block space-y-1">
        <span className="font-medium">{t('whatsappNumber')}</span>
        <input className="input" type="tel" inputMode="tel" maxLength={20} value={number} onChange={(e) => setNumber(e.target.value)} />
      </label>
      {!digits && <p className="text-sm text-red-700">{t(number ? 'invalidWhatsapp' : 'reminderNoNumber')}</p>}
      <pre className="whitespace-pre-wrap rounded-md bg-slate-50 p-2 font-sans text-sm" data-testid="reminder-message">
        {message}
      </pre>
      {digits ? (
        <a className="btn" href={whatsappLink(digits, message)} target="_blank" rel="noopener noreferrer">
          {t('openWhatsApp')}
        </a>
      ) : (
        <button type="button" className="btn" disabled>
          {t('openWhatsApp')}
        </button>
      )}
      <p className="text-sm text-slate-600">{t('reminderHint')}</p>
    </div>
  );
}

export function StatementPanel({ customer }: { customer: Customer }) {
  const { t, language } = useI18n();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState<'download' | 'share' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const badRange = from !== '' && to !== '' && from > to;
  const canShareFiles =
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [new File([''], 'statement.pdf', { type: 'application/pdf' })] });

  async function run(what: 'download' | 'share') {
    setBusy(what);
    setError(null);
    try {
      const query = new URLSearchParams({ lang: language });
      if (from) query.set('from', periodQuery(from, from).from);
      if (to) query.set('to', periodQuery(to, to).to);
      // Characters Windows does not allow in file names are left out.
      const fileName = `${customer.name.replace(/[\\/:*?"<>|]/g, '')}-${to || today()}.pdf`;
      const pdf = await apiBlob(`/customers/${customer.id}/statement.pdf?${query}`);
      if (what === 'download') downloadBlob(fileName, pdf);
      else await navigator.share({ files: [new File([pdf], fileName, { type: 'application/pdf' })] });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-slate-600">{t('statementHint')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="font-medium">{t('fromDate')}</span>
          <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="font-medium">{t('toDate')}</span>
          <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      {badRange && <p role="alert" className="text-sm text-red-700">{t('badDateRange')}</p>}
      <ErrorMessage error={error} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" disabled={busy !== null || badRange} onClick={() => void run('download')}>
          {busy === 'download' ? t('preparing') : t('downloadPdf')}
        </button>
        {canShareFiles && (
          <button type="button" className="btn-secondary" disabled={busy !== null || badRange} onClick={() => void run('share')}>
            {busy === 'share' ? t('preparing') : t('sharePdf')}
          </button>
        )}
      </div>
    </div>
  );
}
