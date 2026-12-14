import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { ErrorMessage } from '../components/ErrorMessage';
import { PayMethodButtons } from '../features/suppliers/PurchasePayment';
import { SupplierForm } from '../features/suppliers/SupplierForm';
import { useI18n } from '../i18n';
import { api } from '../services/api';
import type { Supplier, SupplierLedgerEntry, SupplierPayMethod } from '../types';
import { newKey } from '../utils/keys';
import { formatRupees, paiseToInput, parseRupees } from '../utils/money';
import { formatBillDate } from '../utils/receipt';

interface Ledger {
  supplier: Supplier;
  entries: SupplierLedgerEntry[];
  balancePaise: number;
  calculatedBalancePaise: number;
}

/** What the shop owes one supplier, why, and paying it. */
export function SupplierPage() {
  const { id } = useParams();
  const { t, language } = useI18n();
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Ledger>(`/suppliers/${id}/ledger`)
      .then((res) => {
        setLedger(res);
        setError(null);
      })
      .catch(setError);
  }, [id]);
  useEffect(load, [load]);

  if (!ledger) return error ? <ErrorMessage error={error} /> : <p>{t('loading')}</p>;
  const { supplier, entries } = ledger;
  const saved = (number: string) => {
    setDone(number);
    load();
  };

  const describe = (e: SupplierLedgerEntry) => {
    if (e.type === 'opening') return t('supplierOpeningEntry');
    if (e.type === 'purchase') {
      return (
        <>
          {t('purchase')}{' '}
          <Link to={`/stock/purchases/${e.id}`} className="font-mono text-brand hover:underline">
            {e.reference}
          </Link>{' '}
          · {formatRupees(e.purchaseTotalPaise ?? 0)}
        </>
      );
    }
    const what =
      e.type === 'payment' ? `${t('supplierPaymentEntry')} · ${t(e.method as SupplierPayMethod)}` : t('supplierCorrection');
    return (
      <>
        {what} <span className="font-mono">{e.reference}</span>
      </>
    );
  };

  return (
    <div className="space-y-4">
      <Link to="/stock?tab=suppliers" className="inline-block font-medium text-brand hover:underline">
        {t('backToSuppliers')}
      </Link>

      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="min-w-0 text-xl font-bold break-words">{supplier.name}</h1>
        <p className="tabular-nums">
          {t('weOwe')}:{' '}
          <span
            className={`text-2xl font-bold ${supplier.balancePaise > 0 ? 'text-red-700' : 'text-green-700'}`}
            data-testid="supplier-owed"
          >
            {formatRupees(supplier.balancePaise)}
          </span>
        </p>
      </div>

      {ledger.calculatedBalancePaise !== ledger.balancePaise && (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-red-800">
          ⚠ {t('ledgerMismatch')}
        </p>
      )}
      <ErrorMessage error={error} />
      {done && (
        <p role="status" className="rounded-md border border-green-300 bg-green-50 px-3 py-2 text-green-800">
          ✓ {t('supplierEntrySaved')} <span className="font-mono font-semibold">{done}</span>
        </p>
      )}

      <div className="grid items-start gap-4 md:grid-cols-2">
        <div className="space-y-4">
          {supplier.balancePaise > 0 && (
            <section className="card space-y-3">
              <h2 className="text-lg font-semibold">{t('paySupplier')}</h2>
              <PaymentForm supplier={supplier} onSaved={saved} />
            </section>
          )}
          <details className="card">
            <summary className="min-h-11 cursor-pointer py-2 font-semibold">{t('correctBalance')}</summary>
            <CorrectionForm supplier={supplier} onSaved={saved} />
          </details>
          {supplier.openingBalancePaise === 0 && (
            <details className="card">
              <summary className="min-h-11 cursor-pointer py-2 font-semibold">{t('enterOldBalance')}</summary>
              <OpeningForm supplier={supplier} onSaved={load} />
            </details>
          )}
        </div>
        <section className="card">
          <SupplierForm key={supplier.id} supplier={supplier} onSaved={load} />
        </section>
      </div>

      <section className="card space-y-3 p-0">
        <h2 className="px-5 pt-5 text-lg font-semibold">{t('ledger')}</h2>
        {entries.length === 0 ? (
          <p className="px-5 pb-5 text-slate-600">{t('supplierLedgerEmpty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left tabular-nums" data-testid="supplier-ledger">
              <thead className="border-b border-slate-200 text-sm text-slate-600">
                <tr>
                  <th className="px-5 py-2 font-medium">{t('date')}</th>
                  <th className="px-2 py-2 font-medium">{t('details')}</th>
                  <th className="px-2 py-2 text-right font-medium">{t('owedAdded')}</th>
                  <th className="px-2 py-2 text-right font-medium">{t('owedReduced')}</th>
                  <th className="px-5 py-2 text-right font-medium">{t('balance')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {entries.map((e) => (
                  <tr key={e.id ?? 'opening'}>
                    <td className="px-5 py-2 text-sm whitespace-nowrap">
                      {e.type === 'opening' ? '—' : formatBillDate(e.date, language)}
                    </td>
                    <td className="px-2 py-2">
                      {describe(e)}
                      {e.note && <span className="block text-sm break-words text-slate-600">{e.note}</span>}
                    </td>
                    <td className="px-2 py-2 text-right">{e.addedPaise ? formatRupees(e.addedPaise) : '—'}</td>
                    <td className="px-2 py-2 text-right text-green-700">
                      {e.reducedPaise ? formatRupees(e.reducedPaise) : '—'}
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

/** Sends a payment or correction. The key is kept until it is saved, so a retry never records it twice. */
function useSupplierEntry(supplier: Supplier, onSaved: (number: string) => void) {
  const [key, setKey] = useState(newKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function send(body: object) {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ payment: { paymentNumber: string } }>(`/suppliers/${supplier.id}/payments`, {
        method: 'POST',
        body: { idempotencyKey: key, ...body },
      });
      setKey(newKey());
      onSaved(res.payment.paymentNumber);
      return true;
    } catch (e) {
      setError(e);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { send, busy, error };
}

function AmountProblem({ amount, amountPaise, tooMuch }: { amount: string; amountPaise: number | null; tooMuch: boolean }) {
  const { t } = useI18n();
  if (amount !== '' && amountPaise === null) {
    return <span role="alert" className="block text-sm text-red-700">⚠ {t('invalidAmount')}</span>;
  }
  return tooMuch ? <span role="alert" className="block text-sm text-red-700">⚠ {t('errorSUPPLIER_OVERPAYMENT')}</span> : null;
}

function PaymentForm({ supplier, onSaved }: { supplier: Supplier; onSaved: (number: string) => void }) {
  const { t } = useI18n();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<SupplierPayMethod>('cash');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const { send, busy, error } = useSupplierEntry(supplier, onSaved);

  const amountPaise = parseRupees(amount);
  const tooMuch = amountPaise !== null && amountPaise > supplier.balancePaise;
  const valid = amountPaise !== null && amountPaise > 0 && !tooMuch;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    const ok = await send({
      amountPaise,
      method,
      ...(method !== 'cash' && reference.trim() && { reference: reference.trim() }),
      ...(note.trim() && { note: note.trim() }),
    });
    if (ok) {
      setAmount('');
      setReference('');
      setNote('');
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
            onClick={() => setAmount(paiseToInput(supplier.balancePaise))}
          >
            {t('fullAmount')}
          </button>
        </div>
        <AmountProblem amount={amount} amountPaise={amountPaise} tooMuch={tooMuch} />
      </label>
      <PayMethodButtons value={method} onChange={setMethod} />
      {method !== 'cash' && (
        <label className="block space-y-1">
          <span className="font-medium">{t('reference')}</span>
          <input className="input font-mono" maxLength={50} value={reference} onChange={(e) => setReference(e.target.value)} />
        </label>
      )}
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

function CorrectionForm({ supplier, onSaved }: { supplier: Supplier; onSaved: (number: string) => void }) {
  const { t } = useI18n();
  const [method, setMethod] = useState<'reduce' | 'increase'>('reduce');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const { send, busy, error } = useSupplierEntry(supplier, onSaved);

  const amountPaise = parseRupees(amount);
  const tooMuch = method === 'reduce' && amountPaise !== null && amountPaise > supplier.balancePaise;
  const valid = amountPaise !== null && amountPaise > 0 && !tooMuch && note.trim() !== '';

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    if (await send({ amountPaise, method, note: note.trim() })) {
      setAmount('');
      setNote('');
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 pt-2">
      <p className="text-sm text-slate-600">{t('correctBalanceHint')}</p>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('correctBalance')}>
        {(['reduce', 'increase'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={method === m}
            className={`${method === m ? 'btn' : 'btn-secondary'} px-2`}
            onClick={() => setMethod(m)}
          >
            {method === m && '✓ '}
            {t(m === 'reduce' ? 'oweLess' : 'oweMore')}
          </button>
        ))}
      </div>
      <label className="block space-y-1">
        <span className="font-medium">{t('correctionAmount')}</span>
        <input className="input tabular-nums" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <AmountProblem amount={amount} amountPaise={amountPaise} tooMuch={tooMuch} />
      </label>
      <label className="block space-y-1">
        <span className="font-medium">{t('correctionReason')}</span>
        <input className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <ErrorMessage error={error} />
      <button className="btn w-full" disabled={!valid || busy}>
        {busy ? t('saving') : t('saveCorrection')}
      </button>
    </form>
  );
}

function OpeningForm({ supplier, onSaved }: { supplier: Supplier; onSaved: () => void }) {
  const { t } = useI18n();
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const amountPaise = parseRupees(amount);
  const valid = amountPaise !== null && amountPaise > 0;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/suppliers/${supplier.id}/opening-balance`, { method: 'POST', body: { amountPaise } });
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 pt-2">
      <label className="block space-y-1">
        <span className="font-medium">{t('supplierOpening')}</span>
        <input className="input tabular-nums" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <span className="block text-sm text-slate-600">{t('supplierOpeningHint')}</span>
        <AmountProblem amount={amount} amountPaise={amountPaise} tooMuch={false} />
      </label>
      <ErrorMessage error={error} />
      <button className="btn" disabled={!valid || busy}>
        {busy ? t('saving') : t('save')}
      </button>
    </form>
  );
}
