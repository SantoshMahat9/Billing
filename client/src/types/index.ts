export type Role = 'owner' | 'manager' | 'billing_staff';
export type Language = 'en' | 'hi';

export interface User {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  active: boolean;
  /** Signed up and waiting for the owner's approval. */
  pending: boolean;
}

export const UNITS = ['piece', 'packet', 'box', 'dozen', 'bundle', 'kg', 'gram', 'litre', 'ml'] as const;
export type Unit = (typeof UNITS)[number];

export interface Category {
  id: string;
  name: string;
}

export interface Product {
  id: string;
  productCode: string;
  name: string;
  categoryId: string | null;
  unit: Unit;
  /** Only sent to users who can manage products. */
  purchasePricePaise?: number;
  sellingPricePaise: number;
  mrpPaise: number | null;
  stock: number;
  reorderLevel: number;
  lowStock: boolean;
  barcodes: string[];
  active: boolean;
}

export interface ShopSettings {
  shopName: string;
  address: string;
  phone: string;
  invoicePrefix: string;
  invoiceFooter: string;
  defaultLanguage: Language;
  maxDiscountPercent: number;
  billingStaffCanDiscount: boolean;
  billingStaffCanGiveUdhar: boolean;
  billingStaffCanReturn: boolean;
  /** Round each new bill to the nearest rupee. */
  roundBills: boolean;
  receiptWidthMm: 58 | 80;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  whatsappNumber: string;
  whatsappOptIn: boolean;
  whatsappOptInAt: string | null;
  address: string;
  openingBalancePaise: number;
  balancePaise: number;
  /** The most Udhar allowed; null means no limit. */
  creditLimitPaise: number | null;
  /** The day the customer promised to pay ("2026-12-31"), if any. */
  payByDate: string | null;
  active: boolean;
}

export interface LedgerEntry {
  type: 'opening' | 'sale' | 'payment' | 'return' | 'udhar';
  date: string;
  reference: string | null;
  id: string | null;
  method: 'cash' | 'upi' | 'credit' | 'mixed' | 'udhar' | 'other' | null;
  billTotalPaise: number | null;
  /** What Udhar without a bill was for. */
  note: string | null;
  debitPaise: number;
  creditPaise: number;
  balancePaise: number;
}

/** 'mixed': paid in more than one way; the parts are in `payments` and `dueAmountPaise`. */
export type SaleMethod = 'cash' | 'upi' | 'credit' | 'mixed';

export interface SaleItem {
  productId: string;
  productCode: string;
  name: string;
  unit: Unit;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
}

/** A saved bill, as the server sends it. */
export interface Sale {
  id: string;
  billNumber: string;
  customerId: string | null;
  customerName: string | null;
  paymentMethod: SaleMethod;
  items: SaleItem[];
  subtotalPaise: number;
  discountPercent: number;
  discountAmountPaise: number;
  /** Added (below zero: taken off) to reach a whole rupee; 0 when not rounded. */
  roundOffPaise: number;
  grandTotalPaise: number;
  paidAmountPaise: number;
  dueAmountPaise: number;
  payments: { method: 'cash' | 'upi'; amountPaise: number; reference: string | null }[];
  cashReceivedPaise: number | null;
  changePaise: number | null;
  /** Paid back (or taken off Udhar) for returned goods so far. */
  refundedPaise: number;
  status: string;
  createdByName: string;
  createdAt: string;
}

export interface Supplier {
  id: string;
  name: string;
  phone: string;
  address: string;
  notes: string;
  openingBalancePaise: number;
  /** What the shop owes this supplier now. */
  balancePaise: number;
  active: boolean;
}

/** A supplier list, with totals across all suppliers. */
export interface SupplierDues {
  suppliers: Supplier[];
  totalOwedPaise: number;
  suppliersOwed: number;
}

export const SUPPLIER_PAY_METHODS = ['cash', 'upi', 'bank'] as const;
export type SupplierPayMethod = (typeof SUPPLIER_PAY_METHODS)[number];

export interface SupplierLedgerEntry {
  type: 'opening' | 'purchase' | 'payment' | 'correction';
  date: string;
  reference: string | null;
  id: string | null;
  method: SupplierPayMethod | 'reduce' | 'increase' | null;
  note: string | null;
  purchaseTotalPaise: number | null;
  addedPaise: number;
  reducedPaise: number;
  balancePaise: number;
}

export interface Purchase {
  id: string;
  purchaseNumber: string;
  supplierId: string | null;
  supplierName: string | null;
  supplierInvoiceNumber: string;
  note: string;
  items: {
    productId: string;
    productCode: string;
    name: string;
    unit: Unit;
    quantity: number;
    unitCostPaise: number;
    lineTotalPaise: number;
  }[];
  totalPaise: number;
  /** null: saved before payments to suppliers were recorded. */
  paidPaise: number | null;
  paymentMethod: SupplierPayMethod | null;
  paymentReference: string;
  duePaise: number;
  createdByName: string;
  createdAt: string;
}

export const ADJUSTMENT_REASONS = ['damage', 'expiry', 'internal_use', 'correction', 'stock_count', 'other'] as const;
export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number];
export type MovementType = 'opening' | 'purchase' | 'sale' | 'return' | AdjustmentReason;

export interface StockMovement {
  id: string;
  productId: string;
  productName: string;
  productCode: string;
  unit: Unit;
  type: MovementType;
  quantity: number;
  referenceType: string | null;
  referenceId: string | null;
  referenceNumber: string | null;
  note: string | null;
  createdByName: string | null;
  createdAt: string;
  /** Only when looking at one product's full history. */
  balanceAfter: number | null;
}

export type RefundMethod = 'cash' | 'upi' | 'udhar';

export interface SaleReturnSummary {
  id: string;
  returnNumber: string;
  refundPaise: number;
  refundMethod: RefundMethod;
  createdAt: string;
}

export interface SaleReturn extends SaleReturnSummary {
  saleId: string;
  billNumber: string;
  customerName: string | null;
  items: { productId: string; name: string; unit: Unit; quantity: number; refundPaise: number; restock: boolean }[];
  reason: string;
  createdByName: string;
}

export type WhatsAppStatus = 'sending' | 'accepted' | 'sent' | 'delivered' | 'read' | 'failed';

/** One attempt to send a bill through the WhatsApp Cloud API. */
export interface WhatsAppMessage {
  id: string;
  saleId: string;
  billNumber: string;
  to: string;
  language: Language;
  status: WhatsAppStatus;
  statusAt: string;
  errorCode: number | null;
  errorMessage: string;
  sentByName: string;
  createdAt: string;
}
