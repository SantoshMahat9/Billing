import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { ErrorMessage } from '../components/ErrorMessage';
import { useSession } from '../features/auth/AuthContext';
import { CustomerForm } from '../features/customers/CustomerForm';
import { GiveUdharForm, PayByForm, PayByLabel, ReminderPanel, StatementPanel } from '../features/customers/UdharTools';
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/translations';
import { api } from '../services/api';
import type { Customer, LedgerEntry } from '../types';
import { newKey } from '../utils/keys';
import { formatRupees, paiseToInput, parseRupees } from '../utils/money';

interface Ledger {
  customer: Customer;
  entries: LedgerEntry[];
  balancePaise: number;
  calculatedBalancePaise: number;
}

type Tool = 'reminder' | 'payBy' | 'udhar' | 'statement';

export function CustomerPage() {
  const { id } = useParams();
  const { can } = useSession();
  const { t } = useI18n();
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState<{ what: 'paymentSaved' | 'udharSaved'; number: string } | null>(null);
  const [tool, setTool] = useState<Tool | null>(null);

  const load = useCallback(() => {
    api<Ledger>(`/customers/${id}/ledger`)
      .then((res) => {
        setLedger(res);
        setError(null);
      })
      .catch(setError);
  }, [id]);
  useEffect(load, [load]);

  if (!ledger) return error ? <ErrorMessage error={error} /> : <p>{t('loading')}</p>;
  const { customer, entries } = ledger;
  const owes = customer.balancePaise > 0;
  const handlesUdhar = can('payments:collect');
  const tools: Tool[] = [
    ...(owes ? (['reminder'] as const) : []),
    ...(owes && handlesUdhar ? (['payBy'] as const) : []),
    ...(handlesUdhar && customer.active ? (['udhar'] as const) : []),
    'statement',
  ];
  // A tool can stop making sense while it is open, such as a reminder after everything is paid.
  const open = tool && tools.includes(tool) ? tool : null;
  const done = () => {
    setTool(null);
    load();
  };

  const describe = (e: LedgerEntry) => {
    if (e.type === 'opening') return t('openingEntry');
    if (e.type === 'udhar') {
      return (
        <>
          {t('udharEntry')} <span className="font-mono">{e.reference}</span> · {t(`given_${e.method}` as TranslationKey)}
          <span className="block text-sm text-slate-600 wrap-anywhere">{e.note}</span>
        </>
      );
    }
    const what = e.type === 'sale' ? t('saleEntry') : e.type === 'return' ? t('returnEntry') : t('paymentEntry');
    const method = e.type === 'return' ? ` · ${t(`refund_${e.method}` as TranslationKey)}` : e.method ? ` · ${t(e.method as 'cash')}` : '';
    const total = (e.type === 'sale' || e.type === 'return') && e.billTotalPaise !== null ? ` · ${formatRupees(e.billTotalPaise)}` : '';
    return (
      <>
        {what}{' '}
        {(e.type === 'sale' || e.type === 'return') && e.id && can('sales:reprint') ? (
          <Link to={`/bills/${e.id}`} className="font-mono text-brand hover:underline">
            {e.reference}
          </Link>
        ) : (
          <span className="font-mono">{e.reference}</span>
        )}
        {method}
        {total}
      </>
    );
  };

  return (
    <div className="space-y-4">
      <Link to="/customers" className="inline-block font-medium text-brand hover:underline">
        {t('backToCustomers')}
      </Link>

      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="text-xl font-bold wrap-anywhere">{customer.name}</h1>
        <p className="tabular-nums">
          {t('due')}:{' '}
          <span className={`text-2xl font-bold ${customer.balancePaise > 0 ? 'text-red-700' : 'text-green-700'}`} data-testid="customer-due">
            {formatRupees(customer.balancePaise)}
          </span>
          <span className="block text-right" data-testid="pay-by">
            <PayByLabel customer={customer} />
          </span>
        </p>
      </div>

      {ledger.calculatedBalancePaise !== ledger.balancePaise && (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-red-800">
          ⚠ {t('ledgerMismatch')}
        </p>
      )}

      {saved && (
        <p role="status" className="rounded-md border border-green-300 bg-green-50 px-3 py-2 text-green-800">
          ✓ {t(saved.what)} <span className="font-mono font-semibold">{saved.number}</span>
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {tools.map((name) => (
          <button
            key={name}
            type="button"
            className={open === name ? 'btn' : 'btn-secondary'}
            aria-expanded={open === name}
            onClick={() => {
              setTool(open === name ? null : name);
              // A bill or payment may have been saved on another device meanwhile.
              if (open !== name) load();
            }}
          >
            {t(`tool_${name}` as TranslationKey)}
          </button>
        ))}
      </div>
      {open && (
        <section className="card space-y-3 md:max-w-xl" data-testid="udhar-tool">
          <h2 className="text-lg font-semibold">{t(`tool_${open}` as TranslationKey)}</h2>
          {open === 'reminder' && <ReminderPanel customer={customer} />}
          {open === 'payBy' && <PayByForm customer={customer} onSaved={done} />}
          {open === 'udhar' && (
            <GiveUdharForm
              customer={customer}
              onSaved={(number) => {
                setSaved({ what: 'udharSaved', number });
                done();
              }}
            />
          )}
          {open === 'statement' && <StatementPanel customer={customer} />}
        </section>
      )}

      <div className="grid items-start gap-4 md:grid-cols-2">
        {can('payments:collect') && customer.balancePaise > 0 && (
          <section className="card space-y-3">
            <h2 className="text-lg font-semibold">{t('collectPayment')}</h2>
            <PaymentForm
              customer={customer}
              onSaved={(number) => {
                setSaved({ what: 'paymentSaved', number });
                load();
              }}
            />
          </section>
        )}
        <section className="card">
          {can('customers:manage') ? (
            <CustomerForm key={customer.id} customer={customer} onSaved={load} />
          ) : (
            <p>
              {customer.phone} {customer.address && `· ${customer.address}`}
            </p>
          )}
        </section>
      </div>

      <section className="card space-y-3 p-0">
        <h2 className="px-5 pt-5 text-lg font-semibold">{t('ledger')}</h2>
        {entries.length === 0 ? (
          <p className="px-5 pb-5 text-slate-600">{t('ledgerEmpty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left tabular-nums">
              <thead className="border-b border-slate-200 text-sm text-slate-600">
                <tr>
                  <th className="px-5 py-2 font-medium">{t('date')}</th>
                  <th className="px-2 py-2 font-medium">{t('details')}</th>
                  <th className="px-2 py-2 text-right font-medium">{t('udharAdded')}</th>
                  <th className="px-2 py-2 text-right font-medium">{t('paid')}</th>
                  <th className="px-5 py-2 text-right font-medium">{t('balance')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {entries.map((e, i) => (
                  <tr key={e.id ?? `opening-${i}`}>
                    <td className="whitespace-nowrap px-5 py-2 text-sm">
                      {new Date(e.date).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                    </td>
                    <td className="px-2 py-2">{describe(e)}</td>
                    <td className="px-2 py-2 text-right">{e.debitPaise ? formatRupees(e.debitPaise) : '—'}</td>
                    <td className="px-2 py-2 text-right text-green-700">
                      {e.creditPaise ? formatRupees(e.creditPaise) : '—'}
                    </td>
                    <td className="px-5 py-2 text-right font-semibold">{formatRupees(e.balancePaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function PaymentForm({ customer, onSaved }: { customer: Customer; onSaved: (receipt: string) => void }) {
  const { t } = useI18n();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'cash' | 'upi'>('cash');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  // Kept until the payment is saved, so a retry never records it twice.
  const [key, setKey] = useState(newKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const amountPaise = parseRupees(amount);
  const tooMuch = amountPaise !== null && amountPaise > customer.balancePaise;
  const valid = amountPaise !== null && amountPaise > 0 && !tooMuch;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ payment: { receiptNumber: string } }>(`/customers/${customer.id}/payments`, {
        method: 'POST',
        body: {
          amountPaise,
          method,
          idempotencyKey: key,
          ...(reference.trim() && { reference: reference.trim() }),
          ...(note.trim() && { note: note.trim() }),
        },
      });
      setAmount('');
      setReference('');
      setNote('');
      setKey(newKey());
      onSaved(res.payment.receiptNumber);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="block space-y-1">
        <span className="font-medium">{t('paymentAmount')}</span>
        <div className="flex gap-2">
          <input
            className="input tabular-nums"
            inputMode="decimal"
            aria-invalid={amount !== '' && !valid}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <button
            type="button"
            className="btn-secondary whitespace-nowrap"
            onClick={() => setAmount(paiseToInput(customer.balancePaise))}
          >
            {t('fullAmount')}
          </button>
        </div>
        {amount !== '' && amountPaise === null && (
          <span role="alert" className="block text-sm text-red-700">⚠ {t('invalidAmount')}</span>
        )}
        {tooMuch && <span role="alert" className="block text-sm text-red-700">⚠ {t('errorOVERPAYMENT')}</span>}
      </label>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('paymentMethod')}>
        {(['cash', 'upi'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={method === m}
            className={method === m ? 'btn' : 'btn-secondary'}
            onClick={() => setMethod(m)}
          >
            {method === m && '✓ '}
            {t(m)}
          </button>
        ))}
      </div>
      <label className="block space-y-1">
        <span className="font-medium">{t('reference')}</span>
        <input className="input font-mono" maxLength={50} value={reference} onChange={(e) => setReference(e.target.value)} />
      </label>
      <label className="block space-y-1">
        <span className="font-medium">{t('note')}</span>
        <input className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <ErrorMessage error={error} />
      <button className="btn w-full" disabled={!valid || busy}>
        {busy ? t('saving') : t('savePayment')}
      </button>
    </form>
  );
}
