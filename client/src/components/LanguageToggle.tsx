import { useI18n } from '../i18n';

export function LanguageToggle() {
  const { language, setLanguage } = useI18n();
  const next = language === 'en' ? 'hi' : 'en';
  return (
    <button type="button" className="btn-secondary" lang={next} onClick={() => setLanguage(next)}>
      {next === 'hi' ? 'हिन्दी' : 'English'}
    </button>
  );
}
