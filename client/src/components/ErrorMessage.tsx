import { useI18n } from '../i18n';

export function ErrorMessage({ error }: { error: unknown }) {
  const { errorText } = useI18n();
  if (!error) return null;
  return (
    <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-red-800">
      ⚠ {errorText(error)}
    </p>
  );
}
