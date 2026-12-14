import { useEffect, useState } from 'react';
import { ErrorMessage } from '../../components/ErrorMessage';
import { useI18n } from '../../i18n';
import { api, apiBlob } from '../../services/api';
import type { Customer, Sale, SaleReturn } from '../../types';
import { printHtml, receiptHtml, returnSlipHtml } from '../../utils/receipt';
import { billMessage, whatsappDigits, whatsappLink } from '../../utils/whatsapp';
import { downloadBlob } from '../../utils/download';
import { AutoSend } from './AutoSend';
import { loadShopSettings, useShopSettings } from '../settings/shopSettings';

export function usePrintReceipt() {
  const { t, language } = useI18n();
  return async (sale: Sale) => {
    const shop = await loadShopSettings();
    await printHtml(receiptHtml(sale, shop, t, language));
  };
}

/** Prints a saved return. Printing again never changes stock or money. */
export function ReturnSlipButton({ returnId }: { returnId: string }) {
  const { t, language } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function print() {
    setBusy(true);
    setError(null);
    try {
      const [shop, res] = await Promise.all([loadShopSettings(), api<{ return: SaleReturn }>(`/returns/${returnId}`)]);
      await printHtml(returnSlipHtml(res.return, shop, t, language));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => void print()}>
        {busy ? t('preparing') : t('printReturnSlip')}
      </button>
      <ErrorMessage error={error} />
    </>
  );
}

function useInvoicePdf(sale: Sale) {
  const { language } = useI18n();
  const fileName = `${sale.billNumber}.pdf`;
  const fetchPdf = async () =>
    new File([await apiBlob(`/sales/${sale.id}/invoice.pdf?lang=${language}`)], fileName, {
      type: 'application/pdf',
    });
  const download = async () => downloadBlob(fileName, await fetchPdf());
  return { fetchPdf, download };
}

/** Print, PDF and WhatsApp buttons for a saved bill. None of them change the bill. */
export function BillActions({ sale }: { sale: Sale }) {
  const { t } = useI18n();
  const printReceipt = usePrintReceipt();
  const pdf = useInvoicePdf(sale);
  const [busy, setBusy] = useState<'print' | 'pdf' | null>(null);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const run = async (what: 'print' | 'pdf', action: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" disabled={busy !== null} onClick={() => void run('print', () => printReceipt(sale))}>
          {busy === 'print' ? t('preparing') : t('printReceipt')}
        </button>
        <button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => void run('pdf', pdf.download)}>
          {busy === 'pdf' ? t('preparing') : t('downloadPdf')}
        </button>
        <button type="button" className="btn-secondary" aria-expanded={sharing} onClick={() => setSharing(!sharing)}>
          {t('shareWhatsApp')}
        </button>
      </div>
      <ErrorMessage error={error} />
      {sharing && <SharePanel sale={sale} fetchPdf={pdf.fetchPdf} />}
    </div>
  );
}

/**
 * Sending by hand works everywhere: WhatsApp opens on this device with the
 * message typed in and a person presses Send. When the shop has the WhatsApp
 * Cloud API set up, opted-in customers can also be sent the PDF automatically.
 */
function SharePanel({ sale, fetchPdf }: { sale: Sale; fetchPdf: () => Promise<File> }) {
  const { t, language } = useI18n();
  const shop = useShopSettings();
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [number, setNumber] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [sharingFile, setSharingFile] = useState(false);

  useEffect(() => {
    if (!sale.customerId) return;
    api<{ customer: Customer }>(`/customers/${sale.customerId}`)
      .then(({ customer }) => {
        setCustomer(customer);
        setNumber((current) => current || customer.whatsappNumber || customer.phone);
      })
      .catch(() => {}); // the number can still be typed in
  }, [sale.customerId]);

  if (!shop) return <p>{t('loading')}</p>;
  const message = billMessage(sale, shop, t, language);
  const digits = whatsappDigits(number);
  const canShareFiles =
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [new File([''], 'bill.pdf', { type: 'application/pdf' })] });

  async function shareFile() {
    setSharingFile(true);
    setError(null);
    try {
      await navigator.share({ files: [await fetchPdf()], text: message });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(e);
    } finally {
      setSharingFile(false);
    }
  }

  return (
    <div className="space-y-3 rounded-md border border-slate-200 bg-white p-3" data-testid="share-panel">
      <AutoSend sale={sale} customer={customer} />
      {customer && !customer.whatsappOptIn && (
        <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
          {t('notOptedIn')}
        </p>
      )}
      <label className="block space-y-1">
        <span className="font-medium">{t('whatsappNumber')}</span>
        <input
          className="input"
          type="tel"
          inputMode="tel"
          maxLength={20}
          value={number}
          onChange={(e) => setNumber(e.target.value)}
        />
      </label>
      {number && !digits && <p className="text-sm text-red-700">{t('invalidWhatsapp')}</p>}
      <pre className="whitespace-pre-wrap rounded-md bg-slate-50 p-2 font-sans text-sm" data-testid="share-message">
        {message}
      </pre>
      <div className="flex flex-wrap gap-2">
        {digits ? (
          <a className="btn" href={whatsappLink(digits, message)} target="_blank" rel="noopener noreferrer">
            {t('openWhatsApp')}
          </a>
        ) : (
          <button type="button" className="btn" disabled>
            {t('openWhatsApp')}
          </button>
        )}
        {canShareFiles && (
          <button type="button" className="btn-secondary" disabled={sharingFile} onClick={() => void shareFile()}>
            {sharingFile ? t('preparing') : t('sharePdf')}
          </button>
        )}
      </div>
      <p className="text-sm text-slate-600">{t('shareHint')}</p>
      <ErrorMessage error={error} />
    </div>
  );
}
