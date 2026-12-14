import { useEffect, useState } from 'react';
import type { Customer, Product } from '../../types';
import { computeBill, WHOLE_UNITS } from '../../utils/bill';
import { newKey } from '../../utils/keys';
import { parseQuantity, parseRupees } from '../../utils/money';

export interface CartLine {
  product: Product;
  quantity: string; // as typed, so a half-typed "2." is not lost
}

export interface Cart {
  /** null means a walk-in customer. */
  customer: Customer | null;
  lines: CartLine[];
  discount: string;
  method: 'cash' | 'upi' | 'credit' | 'split';
  /** For a split bill: amounts paid now as typed; the rest becomes Udhar. */
  splitCash: string;
  splitUpi: string;
  cashReceived: string;
  upiReference: string;
  /**
   * One key per bill, kept until the bill is saved or cleared. If the network
   * fails and Complete is pressed again, the server sees the same key and
   * returns the bill it already saved instead of billing twice.
   */
  key: string;
}

const emptyCart = (): Cart => ({
  customer: null,
  lines: [],
  discount: '',
  method: 'cash',
  splitCash: '',
  splitUpi: '',
  cashReceived: '',
  upiReference: '',
  key: newKey(),
});

function load(storageKey: string): Cart {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (saved && Array.isArray(saved.lines) && typeof saved.key === 'string') {
      return { ...emptyCart(), ...saved };
    }
  } catch {
    // fall through to an empty bill
  }
  return emptyCart();
}

export function parseLineQuantity(line: CartLine): number | null {
  const n = parseQuantity(line.quantity);
  if (n === null || n <= 0 || n > 100_000) return null;
  if (WHOLE_UNITS.includes(line.product.unit) && !Number.isInteger(n)) return null;
  return n;
}

export function parseDiscount(text: string): number | null {
  const value = text.trim();
  if (value === '') return 0;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(value)) return null;
  const n = Number(value);
  return n <= 100 ? n : null;
}

/** The bill being built at the counter. Kept on this device so a reload loses nothing. */
export function useCart(userId: string, roundBills: boolean) {
  const storageKey = `puja.cart.${userId}`;
  const [cart, setCart] = useState<Cart>(() => load(storageKey));

  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify(cart));
  }, [cart, storageKey]);

  const update = (changes: Partial<Cart>) => setCart((c) => ({ ...c, ...changes }));

  const addProduct = (product: Product) =>
    setCart((c) => {
      const existing = c.lines.find((l) => l.product.id === product.id);
      if (!existing) return { ...c, lines: [{ product, quantity: '1' }, ...c.lines] };
      const current = parseQuantity(existing.quantity) ?? 0;
      return {
        ...c,
        lines: c.lines.map((l) =>
          l === existing ? { product, quantity: String(Math.round((current + 1) * 1000) / 1000) } : l,
        ),
      };
    });

  const setQuantity = (productId: string, quantity: string) =>
    setCart((c) => ({
      ...c,
      lines: c.lines.map((l) => (l.product.id === productId ? { ...l, quantity } : l)),
    }));

  const removeLine = (productId: string) =>
    setCart((c) => ({ ...c, lines: c.lines.filter((l) => l.product.id !== productId) }));

  /** Replaces product details (price, stock, active) with fresh ones from the server. */
  const refreshProducts = (products: Product[]) => {
    const byId = new Map(products.map((p) => [p.id, p]));
    setCart((c) => ({
      ...c,
      lines: c.lines.map((l) => ({ ...l, product: byId.get(l.product.id) ?? l.product })),
    }));
  };

  const clear = () => setCart(emptyCart());

  // Derived values
  const quantities = cart.lines.map(parseLineQuantity);
  const validLines = cart.lines.filter((_, i) => quantities[i] !== null);
  const discountPercent = parseDiscount(cart.discount);
  const bill = computeBill(
    validLines.map((l) => ({
      quantityMilli: Math.round(parseLineQuantity(l)! * 1000),
      unitPricePaise: l.product.sellingPricePaise,
    })),
    discountPercent ?? 0,
    roundBills,
  );
  const cashReceivedPaise = cart.cashReceived.trim() === '' ? null : parseRupees(cart.cashReceived);
  // An empty box counts as ₹0; anything else must be a valid amount.
  const amount = (text: string) => (text.trim() === '' ? 0 : parseRupees(text));
  const splitCashPaise = amount(cart.splitCash);
  const splitUpiPaise = amount(cart.splitUpi);
  const splitRestPaise =
    splitCashPaise === null || splitUpiPaise === null ? null : bill.grandTotalPaise - splitCashPaise - splitUpiPaise;

  return {
    cart,
    quantities,
    discountPercent,
    bill,
    cashReceivedPaise,
    splitCashPaise,
    splitUpiPaise,
    splitRestPaise,
    update,
    addProduct,
    setQuantity,
    removeLine,
    refreshProducts,
    clear,
  };
}
