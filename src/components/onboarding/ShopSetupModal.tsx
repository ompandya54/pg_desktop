import { useState } from "react";
import { Store } from "lucide-react";
import { doc, setDoc } from "firebase/firestore";
import { Button, Field, Input, Select } from "../ui";
import { useAuthStore } from "../../stores/useAuthStore";
import { useShopStore } from "../../stores/useShopStore";
import { notify } from "../../stores/useToastStore";
import { getFirebaseDb } from "../../services/firebase";
import { detectLocaleDefaults } from "../../services/locale";

const BUSINESS_TYPES = [
  "Retail Store",
  "Grocery & Supermarket",
  "Cafe & Restaurant",
  "Bakery & Sweets",
  "Pharmacy & Medical",
  "Electronics & Mobile",
  "Clothing & Apparel",
  "Salon & Services",
  "Other",
];

const CURRENCIES = [
  { code: "INR", symbol: "₹", locale: "en-IN", label: "INR (₹)" },
  { code: "USD", symbol: "$", locale: "en-US", label: "USD ($)" },
  { code: "EUR", symbol: "€", locale: "en-IE", label: "EUR (€)" },
  { code: "GBP", symbol: "£", locale: "en-GB", label: "GBP (£)" },
  { code: "AED", symbol: "د.إ", locale: "en-AE", label: "AED (د.إ)" },
  { code: "SAR", symbol: "﷼", locale: "en-SA", label: "SAR (﷼)" },
  { code: "SGD", symbol: "S$", locale: "en-SG", label: "SGD (S$)" },
];

export function ShopSetupModal() {
  const user = useAuthStore((s) => s.user);
  const markShopSetupCompleted = useAuthStore((s) => s.markShopSetupCompleted);
  const { profile, save } = useShopStore();

  const isDefaultProfile = !profile || profile.name === "Your Shop Name";
  const detected = detectLocaleDefaults();

  const [ownerName, setOwnerName] = useState(profile?.ownerName || user?.displayName || "");
  const [shopName, setShopName] = useState(profile?.name === "Your Shop Name" ? "" : profile?.name || "");
  const [phone, setPhone] = useState(profile?.phone || "");
  const [email, setEmail] = useState(profile?.email || user?.email || "");
  const [businessType, setBusinessType] = useState(profile?.businessType || "Retail Store");
  const [address, setAddress] = useState(profile?.address || "");
  const [currencyCode, setCurrencyCode] = useState(
    isDefaultProfile ? detected.currencyCode : profile?.currencyCode || detected.currencyCode,
  );
  const [taxRate, setTaxRate] = useState(String(profile?.taxRate ?? 0));
  const [taxLabel, setTaxLabel] = useState(
    isDefaultProfile ? detected.taxLabel : profile?.taxLabel || detected.taxLabel,
  );
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerName.trim() || !shopName.trim() || !phone.trim()) {
      notify.error("Please fill Owner Name, Shop Name, and Phone Number.");
      return;
    }
    const curr = CURRENCIES.find((c) => c.code === currencyCode) || CURRENCIES[0];
    const parsedTax = Math.max(0, Math.min(100, Number(taxRate) || 0));

    setSaving(true);
    try {
      const updated = await save({
        ...(profile || {
          taxId: "",
          footerMessage: "Thank you for shopping with us! Visit again.",
          taxInclusive: false,
          logoPath: null,
          hideStoreNameWithLogo: false,
          showOrderTokenSlip: false,
          paperWidth: "58mm",
          stockPolicy: "warn",
        }),
        ownerName: ownerName.trim(),
        name: shopName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        businessType,
        address: address.trim(),
        currencyCode: curr.code,
        currencySymbol: curr.symbol,
        locale: curr.locale,
        taxRate: parsedTax,
        taxLabel: taxLabel.trim() || "Tax",
      });

      if (user?.uid) {
        try {
          await setDoc(
            doc(getFirebaseDb(), "desktop_users", user.uid),
            {
              email: user.email,
              displayName: ownerName.trim(),
              desktopShopName: updated.name,
              desktopBusinessType: businessType,
              updatedAt: new Date().toISOString(),
            },
            { merge: true },
          );
        } catch {
          // Offline-safe: local SQLite already saved; cloud sync will pick it up later.
        }
      }

      await markShopSetupCompleted();
      notify.success("Shop setup saved! You are ready to bill.");
    } catch (err) {
      notify.error(err, "Could not save shop setup");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
        <div className="flex items-center gap-3 border-b border-line bg-accent/10 px-6 py-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-white">
            <Store size={20} />
          </div>
          <div>
            <h2 className="text-base font-bold text-ink">Set Up Your Shop</h2>
            <p className="text-xs text-ink-3">
              These details appear on your printed receipts and auto-fill Store Settings.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="max-h-[80vh] space-y-4 overflow-y-auto p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Owner / Contact Name *">
              <Input
                required
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                placeholder="e.g. Ravi Kumar"
              />
            </Field>
            <Field label="Shop / Business Name *">
              <Input
                required
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                placeholder="e.g. Fresh Mart"
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Phone Number *">
              <Input
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g. +91 98765 43210"
              />
            </Field>
            <Field label="Email">
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="shop@example.com"
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Business Type *">
              <Select value={businessType} onChange={(e) => setBusinessType(e.target.value)}>
                {BUSINESS_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Currency">
              <Select value={currencyCode} onChange={(e) => setCurrencyCode(e.target.value)}>
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field label="City / Store Address">
            <Input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Shop no, street, city"
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Tax Label (e.g. GST / VAT)">
              <Input value={taxLabel} onChange={(e) => setTaxLabel(e.target.value)} placeholder="GST" />
            </Field>
            <Field label="Default Tax Rate (%)">
              <Input
                type="number"
                min={0}
                max={100}
                step="0.1"
                value={taxRate}
                onChange={(e) => setTaxRate(e.target.value)}
              />
            </Field>
          </div>

          <div className="flex justify-end border-t border-line pt-4">
            <Button type="submit" disabled={saving}>
              {saving ? "Saving..." : "Save & Start Billing"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
