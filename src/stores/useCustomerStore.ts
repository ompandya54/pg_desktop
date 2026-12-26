import { create } from "zustand";
import { api } from "../services/api";
import { groupCustomersFromSales, type CustomerRecord } from "../services/customers";
import type { PaymentMethod, SaleRecord } from "../types";

interface CustomerState {
  customers: CustomerRecord[];
  loading: boolean;
  load: () => Promise<void>;
  updateBillPayment: (saleId: string, paymentMethod: PaymentMethod) => Promise<SaleRecord>;
}

export const useCustomerStore = create<CustomerState>((set, get) => ({
  customers: [],
  loading: false,
  load: async () => {
    set({ loading: true });
    try {
      const [sales, khata] = await Promise.all([api.listSales({ limit: 5000 }), api.listKhataSummaries()]);
      set({ customers: groupCustomersFromSales(sales, khata) });
    } finally {
      set({ loading: false });
    }
  },
  updateBillPayment: async (saleId, paymentMethod) => {
    const updated = await api.updateSalePayment(saleId, paymentMethod);
    await get().load();
    return updated;
  },
}));
