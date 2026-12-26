import type { KhataSummary, SaleRecord } from "../types";
import { isCreditMode } from "./billMath";

/** What is still owed on one bill (khata debit), with the legacy part-paid fallback. */
export function saleDue(sale: SaleRecord): number {
  if (sale.isVoided) return 0;
  if (sale.khataDueAmount !== undefined && sale.khataDueAmount !== null && (sale.khataDueAmount > 0 || !isCreditMode(String(sale.paymentMethod)))) {
    return sale.khataDueAmount;
  }
  return isCreditMode(String(sale.paymentMethod)) ? Math.max(0, sale.totalAmount - (sale.paidAmount ?? 0)) : 0;
}

export interface CustomerRecord {
  id: string;
  name: string;
  phone: string;
  bills: SaleRecord[];
  billCount: number;
  totalSpent: number;
  creditAmount: number;
  creditCount: number;
  lastBillAt: string;
}

function normalizePhone(phone: string): string {
  return phone.trim().replace(/[\s\-()]+/g, "").toLowerCase();
}

function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Match a customer against a search query by name and/or phone number.
 * Ignores spaces, dashes, and parentheses when matching phone numbers.
 */
export function matchesCustomerQuery(customer: Pick<CustomerRecord, "name" | "phone">, query: string): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;

  const nameNorm = customer.name.toLowerCase();
  const phoneNorm = customer.phone.toLowerCase();
  const phoneCompact = normalizePhone(customer.phone);

  return terms.every((term) => {
    const compactTerm = term.replace(/[\s\-()]+/g, "");
    return (
      nameNorm.includes(term) ||
      phoneNorm.includes(term) ||
      (compactTerm.length > 0 && phoneCompact.includes(compactTerm))
    );
  });
}

/**
 * Group past sales into unique customers.
 * Customers with a phone number are keyed by normalized phone; otherwise by normalized name.
 * Blank walk-in sales (no name and no phone) are excluded.
 */
const keyOf = (name: string, phone: string) => (phone.trim() ? `p:${normalizePhone(phone)}` : `n:${normalizeName(name)}`);

/**
 * With `khata`, a customer's due is their khata balance (bills on credit minus
 * payments received), exactly like the mobile Khata Book; customers who only
 * have khata entries (e.g. added on the phone) are listed too.
 */
export function groupCustomersFromSales(sales: SaleRecord[], khata?: KhataSummary[]): CustomerRecord[] {
  const ordered = [...sales].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const map = new Map<string, CustomerRecord>();

  for (const sale of ordered) {
    const rawName = sale.customerName.trim();
    const rawPhone = sale.customerPhone.trim();
    if (!rawName && !rawPhone) continue;

    const key = rawPhone ? `p:${normalizePhone(rawPhone)}` : `n:${normalizeName(rawName)}`;
    const existing = map.get(key);
    if (sale.isVoided) continue;
    const dueForBill = saleDue(sale);
    if (!existing) {
      map.set(key, {
        id: key,
        name: rawName || rawPhone,
        phone: rawPhone,
        bills: [sale],
        billCount: 1,
        totalSpent: sale.totalAmount,
        creditAmount: dueForBill,
        creditCount: dueForBill > 0 ? 1 : 0,
        lastBillAt: sale.createdAt,
      });
    } else {
      existing.bills.push(sale);
      existing.billCount += 1;
      existing.totalSpent += sale.totalAmount;
      if (dueForBill > 0) {
        existing.creditAmount += dueForBill;
        existing.creditCount += 1;
      }
      // Keep the most recent real name if the newest bill only had a phone.
      if (rawName && existing.name === existing.phone) {
        existing.name = rawName;
      }
    }
  }

  if (khata) {
    for (const c of map.values()) c.creditAmount = 0;
    for (const k of khata) {
      const key = keyOf(k.customerName, k.customerPhone);
      const c = map.get(key);
      if (c) {
        c.creditAmount = Math.max(0, k.dueBalance);
        if (k.customerName.trim() && c.name === c.phone) c.name = k.customerName.trim();
      } else if (k.dueBalance > 0.004 || k.entryCount > 0) {
        map.set(key, {
          id: key,
          name: k.customerName.trim() || k.customerPhone,
          phone: k.customerPhone.trim(),
          bills: [],
          billCount: 0,
          totalSpent: 0,
          creditAmount: Math.max(0, k.dueBalance),
          creditCount: 0,
          lastBillAt: k.lastTransactionDate,
        });
      }
    }
  }

  return [...map.values()].sort((a, b) => b.lastBillAt.localeCompare(a.lastBillAt));
}
