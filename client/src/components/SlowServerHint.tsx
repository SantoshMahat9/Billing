import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';

/** Shown when the server is slow to answer, usually because it is waking up from sleep. */
export function SlowServerHint({ waiting }: { waiting: boolean }) {
  const { t } = useI18n();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!waiting) return;
    const timer = setTimeout(() => setSlow(true), 5000);
    return () => clearTimeout(timer);
  }, [waiting]);
  if (!waiting || !slow) return null;
  return (
    <p role="status" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
      ⏳ {t('serverWaking')}
    </p>
  );
}
