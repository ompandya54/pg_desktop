import type { SaleRecord } from "../types";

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
export function groupCustomersFromSales(sales: SaleRecord[]): CustomerRecord[] {
  const ordered = [...sales].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const map = new Map<string, CustomerRecord>();

  for (const sale of ordered) {
    const rawName = sale.customerName.trim();
    const rawPhone = sale.customerPhone.trim();
    if (!rawName && !rawPhone) continue;

    const key = rawPhone ? `p:${normalizePhone(rawPhone)}` : `n:${normalizeName(rawName)}`;
    const existing = map.get(key);
    const isCredit = sale.paymentMethod === "credit";
    const dueForBill = isCredit ? Math.max(0, sale.totalAmount - (sale.paidAmount ?? 0)) : 0;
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

  return [...map.values()].sort((a, b) => b.lastBillAt.localeCompare(a.lastBillAt));
}
