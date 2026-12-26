import { useState } from "react";
import { Store } from "lucide-react";
import { Button, Field, Input, Select } from "../ui";
import { useAuthStore } from "../../stores/useAuthStore";
import { useShopStore } from "../../stores/useShopStore";
import { notify } from "../../stores/useToastStore";
import { detectCountryCode } from "../../services/locale";
import { ALL_PRESETS, applyPreset, presetById, presetForCountry } from "../../services/regions";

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

export function ShopSetupModal() {
  const user = useAuthStore((s) => s.user);
  const markShopSetupCompleted = useAuthStore((s) => s.markShopSetupCompleted);
  const { profile, save } = useShopStore();

  const isDefaultProfile = !profile || profile.name === "Your Shop Name";
  const detected = presetForCountry(isDefaultProfile ? detectCountryCode() : profile?.countryCode || detectCountryCode());

  const [ownerName, setOwnerName] = useState(profile?.ownerName || user?.displayName || "");
  const [shopName, setShopName] = useState(isDefaultProfile ? "" : profile?.name || "");
  const [phone, setPhone] = useState(profile?.phone || "");
  const [email, setEmail] = useState(profile?.email || user?.email || "");
  const [businessType, setBusinessType] = useState(profile?.businessType || "Retail Store");
  const [address, setAddress] = useState(profile?.address || "");
  const [regionId, setRegionId] = useState(ALL_PRESETS.some((p) => p.id === detected.id) ? detected.id : "usa");
  const region = presetById(regionId) ?? detected;
  const [taxRate, setTaxRate] = useState(String(profile?.taxRate ?? 0));
  const [taxLabel, setTaxLabel] = useState(isDefaultProfile ? region.taxLabel : profile?.taxLabel || region.taxLabel);
  const [saving, setSaving] = useState(false);

  const onRegion = (id: string) => {
    setRegionId(id);
    const next = presetById(id);
    if (next) setTaxLabel(next.taxLabel);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerName.trim() || !shopName.trim() || !phone.trim()) {
      notify.error("Please fill Owner Name, Shop Name, and Phone Number.");
      return;
    }
    if (!profile) return;
    const parsedTax = Math.max(0, Math.min(100, Number(taxRate) || 0));
    setSaving(true);
    try {
      await save({
        ...profile,
        ...applyPreset(region),
        ownerName: ownerName.trim(),
        name: shopName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        businessType,
        address: address.trim(),
        taxRate: parsedTax,
        taxLabel: taxLabel.trim() || region.taxLabel,
        footerMessage: profile.footerMessage || "Thank you for shopping with us! Visit again.",
      });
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
            <Field label="Region (currency & tax)">
              <Select value={regionId} onChange={(e) => onRegion(e.target.value)}>
                {ALL_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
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
            <Field label={`Tax Label (e.g. ${region.taxLabel})`}>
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
