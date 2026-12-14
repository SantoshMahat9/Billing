import { useEffect, useRef, useState } from 'react';
import { ErrorMessage } from '../../components/ErrorMessage';
import { useI18n } from '../../i18n';
import type { TranslationKey } from '../../i18n/translations';
import { api, ApiError } from '../../services/api';
import type { Customer, Sale, WhatsAppMessage } from '../../types';
import { formatBillDate } from '../../utils/receipt';
import { newKey } from '../../utils/keys';
import { whatsappDigits } from '../../utils/whatsapp';

let enabledCache: Promise<boolean> | null = null;
/** Whether the server has the WhatsApp Cloud API set up. Asked once per visit. */
export function whatsappApiEnabled(): Promise<boolean> {
  enabledCache ??= api<{ enabled: boolean }>('/whatsapp/status')
    .then((r) => r.enabled)
    .catch(() => {
      enabledCache = null;
      return false;
    });
  return enabledCache;
}

// Meta's error codes worth explaining; others show Meta's own words.
const KNOWN_ERRORS: Record<number, TranslationKey> = {
  131026: 'waErrNotOnWhatsapp',
  132001: 'waErrTemplate',
  132000: 'waErrTemplate',
  132015: 'waErrTemplate',
  132016: 'waErrTemplate',
  190: 'waErrToken',
  130429: 'waErrTooMany',
  131056: 'waErrTooMany',
  80007: 'waErrTooMany',
  4: 'waErrTooMany',
};

function MessageLine({ message }: { message: WhatsAppMessage }) {
  const { t, language } = useI18n();
  const failed = message.status === 'failed';
  const reason =
    message.errorCode === null
      ? t('waErrUnreachable')
      : KNOWN_ERRORS[message.errorCode]
        ? t(KNOWN_ERRORS[message.errorCode])
        : `${message.errorMessage} (${message.errorCode})`;
  return (
    <li className={failed ? 'text-red-800' : 'text-slate-700'}>
      <span className="font-medium">{t(`wa_${message.status}` as TranslationKey)}</span> · +{message.to} ·{' '}
      {formatBillDate(message.statusAt, language)} · {message.sentByName}
      {failed && <span className="block text-sm">⚠ {reason}</span>}
    </li>
  );
}

/**
 * Sends the bill PDF straight from the shop's WhatsApp Business number, using
 * the customer's saved number. Only for customers who agreed to it.
 */
export function AutoSend({ sale, customer }: { sale: Sale; customer: Customer | null }) {
  const { t, language } = useI18n();
  const [enabled, setEnabled] = useState(false);
  const [messages, setMessages] = useState<WhatsAppMessage[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // Kept after a network error, so trying again cannot send twice.
  const pendingKey = useRef<string | null>(null);

  const refresh = () =>
    api<{ whatsappMessages: WhatsAppMessage[] }>(`/sales/${sale.id}`)
      .then((r) => setMessages(r.whatsappMessages))
      .catch(setError);

  useEffect(() => {
    void whatsappApiEnabled().then((on) => {
      setEnabled(on);
      if (on && sale.customerId) void refresh();
    });
  }, [sale.id]);

  if (!enabled || !sale.customerId) return null;
  const digits = customer ? whatsappDigits(customer.whatsappNumber || customer.phone) : null;
  const allowed = Boolean(customer?.whatsappOptIn && digits);

  async function send() {
    setBusy(true);
    setError(null);
    pendingKey.current ??= newKey();
    try {
      const { message } = await api<{ message: WhatsAppMessage }>(`/sales/${sale.id}/whatsapp`, {
        method: 'POST',
        body: { idempotencyKey: pendingKey.current, language },
      });
      pendingKey.current = null;
      setMessages((list) => [...(list ?? []).filter((m) => m.id !== message.id), message]);
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'NETWORK')) pendingKey.current = null;
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-2 rounded-md border border-green-200 bg-green-50 p-3" data-testid="auto-send">
      <h3 className="font-semibold">{t('waAutoTitle')}</h3>
      {customer && !allowed && (
        <p className="text-sm text-slate-700">{customer.whatsappOptIn ? t('invalidWhatsapp') : t('waNeedsConsent')}</p>
      )}
      {allowed && (
        <p className="text-sm text-slate-700">
          {t('waAutoHint')} +{digits}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" disabled={!allowed || busy} onClick={() => void send()}>
          {busy ? t('sending') : t('waSendNow')}
        </button>
        {messages && messages.length > 0 && (
          <button type="button" className="btn-secondary" onClick={() => void refresh()}>
            {t('waRefresh')}
          </button>
        )}
      </div>
      <ErrorMessage error={error} />
      {messages && messages.length > 0 && (
        <ul className="space-y-1" data-testid="wa-messages">
          {messages.map((m) => (
            <MessageLine key={m.id} message={m} />
          ))}
        </ul>
      )}
    </section>
  );
}
