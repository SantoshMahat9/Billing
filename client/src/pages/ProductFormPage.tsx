import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { ErrorMessage } from '../components/ErrorMessage';
import { QrCode } from '../components/QrCode';
import { useSession } from '../features/auth/AuthContext';
import { StockHistory } from '../features/inventory/StockHistory';
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/translations';
import { api } from '../services/api';
import { UNITS, type Category, type Product, type Unit } from '../types';
import { paiseToInput, parseQuantity, parseRupees } from '../utils/money';

interface Form {
  name: string;
  categoryId: string;
  unit: Unit;
  purchasePrice: string;
  sellingPrice: string;
  mrp: string;
  openingStock: string;
  reorderLevel: string;
  barcodes: string;
  active: boolean;
}

const EMPTY: Form = {
  name: '',
  categoryId: '',
  unit: 'piece',
  purchasePrice: '',
  sellingPrice: '',
  mrp: '',
  openingStock: '0',
  reorderLevel: '0',
  barcodes: '',
  active: true,
};

const toForm = (p: Product): Form => ({
  name: p.name,
  categoryId: p.categoryId ?? '',
  unit: p.unit,
  purchasePrice: paiseToInput(p.purchasePricePaise),
  sellingPrice: paiseToInput(p.sellingPricePaise),
  mrp: paiseToInput(p.mrpPaise),
  openingStock: '0',
  reorderLevel: String(p.reorderLevel),
  barcodes: p.barcodes.join('\n'),
  active: p.active,
});

type Problems = Partial<Record<keyof Form, TranslationKey>>;

function toBody(form: Form, isNew: boolean): { body?: object; problems: Problems } {
  const problems: Problems = {};
  const purchasePricePaise = parseRupees(form.purchasePrice);
  const sellingPricePaise = parseRupees(form.sellingPrice);
  const mrpPaise = form.mrp.trim() === '' ? null : parseRupees(form.mrp);
  const openingStock = parseQuantity(form.openingStock);
  const reorderLevel = parseQuantity(form.reorderLevel);
  if (purchasePricePaise === null) problems.purchasePrice = 'invalidAmount';
  if (sellingPricePaise === null) problems.sellingPrice = 'invalidAmount';
  if (mrpPaise === null && form.mrp.trim() !== '') problems.mrp = 'invalidAmount';
  if (isNew && openingStock === null) problems.openingStock = 'invalidQuantity';
  if (reorderLevel === null) problems.reorderLevel = 'invalidQuantity';
  if (Object.keys(problems).length > 0) return { problems };

  return {
    problems,
    body: {
      name: form.name,
      categoryId: form.categoryId || null,
      unit: form.unit,
      purchasePricePaise,
      sellingPricePaise,
      mrpPaise,
      reorderLevel,
      barcodes: form.barcodes.split(/[\s,]+/).filter(Boolean),
      ...(isNew ? { openingStock } : { active: form.active }),
    },
  };
}

export function ProductFormPage() {
  const { id } = useParams();
  const isNew = !id;
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { can } = useSession();
  const { t } = useI18n();
  const priceLocked = !can('prices:edit');

  const [form, setForm] = useState<Form | null>(isNew ? { ...EMPTY, barcodes: params.get('barcode') ?? '' } : null);
  const [product, setProduct] = useState<Product | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [newCategory, setNewCategory] = useState<string | null>(null);
  const [problems, setProblems] = useState<Problems>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(Boolean(location.state?.created));
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    api<{ categories: Category[] }>('/categories')
      .then((res) => setCategories(res.categories))
      .catch(setError);
    if (id) {
      api<{ product: Product }>(`/products/${id}`)
        .then((res) => {
          setProduct(res.product);
          setForm(toForm(res.product));
        })
        .catch(setError);
    }
  }, [id]);

  if (!form) return error ? <ErrorMessage error={error} /> : <p>{t('loading')}</p>;

  const update = (changes: Partial<Form>) => {
    setForm({ ...form, ...changes });
    setSaved(false);
  };

  async function addCategory() {
    setError(null);
    try {
      const { category } = await api<{ category: Category }>('/categories', {
        method: 'POST',
        body: { name: newCategory },
      });
      setCategories([...categories, category].sort((a, b) => a.name.localeCompare(b.name)));
      update({ categoryId: category.id });
      setNewCategory(null);
    } catch (e) {
      setError(e);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const { body, problems } = toBody(form!, isNew);
    setProblems(problems);
    if (!body) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ product: Product }>(isNew ? '/products' : `/products/${id}`, {
        method: isNew ? 'POST' : 'PATCH',
        body,
      });
      if (isNew) {
        navigate(`/products/${res.product.id}`, { replace: true, state: { created: true } });
      } else {
        setProduct(res.product);
        setForm(toForm(res.product));
        setSaved(true);
      }
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const field = (key: keyof Form, label: TranslationKey, input: ReactNode) => (
    <label className="block space-y-1">
      <span className="font-medium">{t(label)}</span>
      {input}
      {problems[key] && (
        <span role="alert" className="block text-sm text-red-700">
          ⚠ {t(problems[key])}
        </span>
      )}
    </label>
  );

  const textInput = (key: keyof Form, extra: object = {}) => (
    <input
      className="input"
      value={form[key] as string}
      aria-invalid={Boolean(problems[key])}
      onChange={(e) => update({ [key]: e.target.value })}
      {...extra}
    />
  );

  const money = (key: 'purchasePrice' | 'sellingPrice' | 'mrp') =>
    textInput(key, { inputMode: 'decimal', disabled: priceLocked, required: key !== 'mrp' });

  return (
    <div className="space-y-4">
      <Link to="/products" className="inline-block font-medium text-brand hover:underline">
        {t('backToProducts')}
      </Link>

      <div className="grid gap-4 md:grid-cols-[1fr_16rem]">
        <form onSubmit={submit} className="card space-y-4" noValidate>
          <h1 className="text-xl font-bold wrap-anywhere">
            {isNew ? t('addProduct') : product?.name}
          </h1>

          {field('name', 'productName', textInput('name', { required: true, maxLength: 120 }))}

          <div className="space-y-1">
            <label htmlFor="category" className="block font-medium">
              {t('category')}
            </label>
            <select
              id="category"
              className="input"
              value={newCategory !== null ? '__new' : form.categoryId}
              onChange={(e) => {
                if (e.target.value === '__new') return setNewCategory('');
                setNewCategory(null);
                update({ categoryId: e.target.value });
              }}
            >
              <option value="">{t('noCategory')}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              <option value="__new">{t('newCategory')}</option>
            </select>
            {newCategory !== null && (
              <div className="flex gap-2">
                <input
                  className="input"
                  aria-label={t('categoryName')}
                  placeholder={t('categoryName')}
                  maxLength={60}
                  autoFocus
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                />
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={!newCategory.trim()}
                  onClick={() => void addCategory()}
                >
                  {t('add')}
                </button>
              </div>
            )}
          </div>

          {field(
            'unit',
            'unit',
            <select className="input" value={form.unit} onChange={(e) => update({ unit: e.target.value as Unit })}>
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {t(`unit_${u}` as TranslationKey)}
                </option>
              ))}
            </select>,
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            {field('purchasePrice', 'purchasePrice', money('purchasePrice'))}
            {field('sellingPrice', 'sellingPrice', money('sellingPrice'))}
            {field('mrp', 'mrp', money('mrp'))}
          </div>
          {priceLocked && <p className="text-sm text-slate-600">🔒 {t('priceLocked')}</p>}

          <div className="grid gap-4 sm:grid-cols-2">
            {isNew && field('openingStock', 'openingStock', textInput('openingStock', { inputMode: 'decimal' }))}
            {field('reorderLevel', 'reorderLevel', textInput('reorderLevel', { inputMode: 'decimal' }))}
          </div>

          {field(
            'barcodes',
            'barcodes',
            <>
              <textarea
                className="input min-h-20 py-2 font-mono"
                spellCheck={false}
                value={form.barcodes}
                onChange={(e) => update({ barcodes: e.target.value })}
              />
              <span className="block text-sm text-slate-600">{t('barcodesHint')}</span>
            </>,
          )}

          {!isNew && (
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                className="size-5 accent-brand"
                checked={form.active}
                onChange={(e) => update({ active: e.target.checked })}
              />
              <span className="font-medium">{t('productActive')}</span>
            </label>
          )}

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

        {product && (
          <aside className="card h-fit space-y-3 text-center">
            <QrCode value={product.productCode} className="mx-auto w-40" />
            <p className="font-mono text-lg font-bold">{product.productCode}</p>
            <p className={product.lowStock ? 'font-semibold text-red-700' : ''}>
              {product.lowStock && '⚠ '}
              {t('stock')}: {product.stock} {t(`unit_${product.unit}` as TranslationKey)}
            </p>
            <p className="text-sm text-slate-600">{t('stockReadOnly')}</p>
            {can('stock:adjust') && (
              <Link to={`/stock/adjust?product=${product.id}`} className="btn-secondary inline-flex w-full items-center justify-center">
                {t('adjustStock')}
              </Link>
            )}
            <Link to={`/labels?ids=${product.id}`} className="btn inline-flex w-full items-center justify-center">
              {t('printLabel')}
            </Link>
          </aside>
        )}
      </div>

      {product && can('stock:adjust') && (
        <section className="card space-y-3">
          <h2 className="font-semibold">{t('stockHistory')}</h2>
          <StockHistory productId={product.id} />
        </section>
      )}
    </div>
  );
}
