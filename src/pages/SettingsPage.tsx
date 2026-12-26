// Mirrors edit_shop_screen.dart, theme_selector_sheet.dart, user_manual_screen.dart,
// hardware_details_screen.dart and terms_privacy_screen.dart.
import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { ImagePlus, Printer } from "lucide-react";
import { AccountSection } from "../components/settings/AccountSection";
import { CloudBackups } from "../components/settings/CloudBackups";
import { PrinterSettings } from "../components/settings/PrinterSettings";
import { Button, Card, cx, Field, Input, Kbd, NumberInput, Segmented, Select, Toggle } from "../components/ui";
import { api } from "../services/api";
import { confirmAction } from "../services/confirm";
import { ALL_PRESETS, applyPreset, presetById } from "../services/regions";
import { useNavStore } from "../stores/useNavStore";
import { usePrinterStore } from "../stores/usePrinterStore";
import { useProductStore } from "../stores/useProductStore";
import { useShopStore } from "../stores/useShopStore";
import { ThemeGrid } from "../components/theme/ThemeSelector";
import { notify } from "../stores/useToastStore";
import type { ReceiptTemplate, ShopProfile } from "../types";

const TABS = [
  { key: "shop", label: "Shop profile" },
  { key: "billing", label: "Billing & tax" },
  { key: "printers", label: "Printers & hardware" },
  { key: "appearance", label: "Theme" },
  { key: "account", label: "Account, plan & sync" },
  { key: "data", label: "Backups & data" },
  { key: "help", label: "Help & shortcuts" },
  { key: "legal", label: "Terms & privacy" },
];

export function SettingsPage() {
  const tab = useNavStore((s) => s.settingsTab);
  const go = useNavStore((s) => s.go);
  return (
    <div className="flex h-full">
      <nav className="w-48 shrink-0 space-y-0.5 border-r border-line bg-surface p-3">
        <h1 className="px-2 pb-2 text-base font-semibold">Settings</h1>
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => go("settings", t.key)}
            className={cx("block h-8 w-full rounded-md px-2.5 text-left text-sm", tab === t.key ? "bg-accent-soft font-medium text-accent" : "text-ink-2 hover:bg-muted hover:text-ink")}
          >
            {t.label}
          </button>
        ))}
      </nav>
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl p-6">
          {tab === "shop" && <ShopProfileForm section="shop" />}
          {tab === "billing" && <ShopProfileForm section="billing" />}
          {tab === "printers" && (
            <div className="space-y-4">
              <HardwareDetailsCard />
              <PrinterSettings />
            </div>
          )}
          {tab === "appearance" && <Appearance />}
          {tab === "account" && <AccountSection />}
          {tab === "data" && <DataSettings />}
          {tab === "help" && <Help />}
          {tab === "legal" && <TermsAndPrivacy />}
        </div>
      </div>
    </div>
  );
}

function ShopProfileForm({ section }: { section: "shop" | "billing" }) {
  const { profile, logoUrl, save, setLogo, removeLogo } = useShopStore();
  const [f, setF] = useState<ShopProfile | null>(profile);
  const [saving, setSaving] = useState(false);
  useEffect(() => setF(profile), [profile]);
  if (!f) return null;
  const set = <K extends keyof ShopProfile>(k: K, v: ShopProfile[K]) => setF((s) => (s ? { ...s, [k]: v } : s));
  const dirty = JSON.stringify(f) !== JSON.stringify(profile);

  const submit = async () => {
    setSaving(true);
    try {
      await save(f);
      notify.success("Settings saved");
    } catch (e) {
      notify.error(e);
    } finally {
      setSaving(false);
    }
  };

  const pickLogo = async () => {
    const path = await openDialog({ multiple: false, filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg"] }] });
    if (typeof path !== "string") return;
    try {
      await setLogo(path);
      notify.success("Logo updated");
    } catch (e) {
      notify.error(e);
    }
  };

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {section === "shop" ? (
        <>
          <Card title="Shop details">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Shop name *" className="col-span-2"><Input value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
              <Field label="Address" className="col-span-2">
                <textarea className="min-h-16 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm focus:border-accent focus:ring-2 focus:ring-accent/20 focus:outline-none" value={f.address} onChange={(e) => set("address", e.target.value)} />
              </Field>
              <Field label="Phone"><Input value={f.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
              <Field label="Email"><Input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} /></Field>
              <Field label={f.taxIdLabel || "Tax ID"} hint="Printed under the shop name"><Input value={f.taxId} onChange={(e) => set("taxId", e.target.value)} /></Field>
              <Field label="Owner name"><Input value={f.ownerName ?? ""} onChange={(e) => set("ownerName", e.target.value)} /></Field>
              {f.countryCode === "IN" && <Field label="FSSAI licence no."><Input value={f.fssaiNumber} onChange={(e) => set("fssaiNumber", e.target.value)} /></Field>}
              <Field label="Instagram / website" hint="Printed in the receipt footer"><Input value={f.socialHandle} onChange={(e) => set("socialHandle", e.target.value)} placeholder="@yourshop" /></Field>
            </div>
          </Card>
          <Card title="Receipt">
            <div className="flex gap-4">
              <button type="button" onClick={pickLogo} className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-dashed border-line bg-muted text-ink-3 hover:border-accent hover:text-accent" title="Choose logo">
                {logoUrl ? <img src={logoUrl} alt="Shop logo" className="h-full w-full object-contain p-1" /> : <ImagePlus size={22} />}
              </button>
              <div className="flex-1 space-y-2">
                <p className="text-sm text-ink-2">Logo prints in black &amp; white at the top of each receipt. A simple, high-contrast PNG works best.</p>
                <div className="flex gap-2">
                  <Button size="sm" onClick={pickLogo}>{logoUrl ? "Change logo" : "Upload logo"}</Button>
                  {logoUrl && <Button size="sm" variant="ghost" onClick={() => removeLogo().catch(notify.error)}>Remove</Button>}
                </div>
                {logoUrl && <Toggle checked={f.hideStoreNameWithLogo} onChange={(v) => set("hideStoreNameWithLogo", v)} label="Hide shop name when logo is printed" hint="Use when your logo already contains the name." />}
              </div>
            </div>
            <div className="mt-4 space-y-3 border-t border-line pt-4">
              <Field label="Footer message"><Input value={f.footerMessage} onChange={(e) => set("footerMessage", e.target.value)} /></Field>
              <Toggle checked={f.showOrderTokenSlip} onChange={(v) => set("showOrderTokenSlip", v)} label="Print order token slip" hint="Adds a tear-off kitchen / pickup token below the receipt." />
            </div>
          </Card>
          <Card title="Receipt layout" subtitle="Same templates and options as the mobile app">
            <Field label="Template">
              <Segmented<ReceiptTemplate>
                value={f.receiptTemplate}
                onChange={(v) => set("receiptTemplate", v)}
                options={[{ value: "modern", label: "Modern" }, { value: "classic", label: "Classic" }, { value: "cafe", label: "Cafe" }]}
              />
            </Field>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Toggle checked={f.showStoreLogo} onChange={(v) => set("showStoreLogo", v)} label="Print store logo" />
              <Toggle checked={f.showStoreName} onChange={(v) => set("showStoreName", v)} label="Print store name" />
              <Toggle checked={f.showGstDetails} onChange={(v) => set("showGstDetails", v)} label={`Print ${f.taxLabel || "tax"} details`} />
              <Toggle checked={f.showCustomerInfo} onChange={(v) => set("showCustomerInfo", v)} label="Print customer name & phone" />
              <Toggle checked={f.showBillBarcode} onChange={(v) => set("showBillBarcode", v)} label="Print bill-number barcode" />
              {f.countryCode === "IN" && <Toggle checked={f.showUpiQrCode} onChange={(v) => set("showUpiQrCode", v)} label="Print UPI QR for payment" hint={f.upiId ? undefined : "Add your UPI ID under Billing & tax."} />}
            </div>
            <div className="mt-3 border-t border-line pt-3">
              <Field label="Kitchen slip (KOT)">
                <Segmented
                  value={f.kitchenSlipMode}
                  onChange={(v) => set("kitchenSlipMode", v)}
                  options={[{ value: "combined", label: "With the bill" }, { value: "separate", label: "Separate slip" }]}
                />
              </Field>
            </div>
          </Card>
        </>
      ) : (
        <>
          <Card title="Region & currency" subtitle="Sets currency, tax name, tax-ID label and time zone like the mobile app">
            <div className="grid grid-cols-3 gap-3">
              <Field label="Region" className="col-span-3">
                <Select
                  value={ALL_PRESETS.find((p) => p.countryCode === f.countryCode)?.id ?? ""}
                  onChange={(e) => {
                    const p = presetById(e.target.value);
                    if (p) setF({ ...f, ...applyPreset(p) });
                  }}
                >
                  {!ALL_PRESETS.some((p) => p.countryCode === f.countryCode) && <option value="">{f.countryCode || "Custom"}</option>}
                  {ALL_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </Select>
              </Field>
              <Field label="Symbol (screen)"><Input value={f.currencySymbol} onChange={(e) => set("currencySymbol", e.target.value)} /></Field>
              <Field label="Symbol (printer)" hint="Thermal printers can't print ₹"><Input value={f.printerCurrencySymbol} onChange={(e) => set("printerCurrencySymbol", e.target.value)} /></Field>
              <Field label="Number format"><Input value={f.locale} onChange={(e) => set("locale", e.target.value)} placeholder="en-IN" /></Field>
            </div>
            <div className="mt-3">
              <Toggle
                checked={f.useLocalTimezone}
                onChange={(v) => set("useLocalTimezone", v)}
                label="Use this computer's time zone for bill numbers"
                hint="Off = India Standard Time, the same as the mobile app's default."
              />
            </div>
          </Card>
          <Card title="Tax">
            <div className="grid grid-cols-3 gap-3">
              <Field label="Tax name"><Input value={f.taxLabel} onChange={(e) => set("taxLabel", e.target.value)} placeholder="GST, VAT…" /></Field>
              <Field label="Rate (%)"><NumberInput value={f.taxRate} min={0} onChange={(v) => set("taxRate", v)} /></Field>
            </div>
            <div className="mt-3 space-y-3">
              <Toggle checked={f.taxInclusive} onChange={(v) => set("taxInclusive", v)} label="Prices already include tax" hint="Tax is shown on the receipt but not added on top." />
              {f.taxLabel.toUpperCase().includes("GST") && (
                <Toggle checked={f.splitGstCgstSgst} onChange={(v) => set("splitGstCgstSgst", v)} label="Show GST as CGST + SGST" hint="Prints half the rate as CGST and half as SGST." />
              )}
              <p className="text-xs text-ink-3">Products can have their own rate (Inventory → product → tax), which overrides this one.</p>
            </div>
          </Card>
          <Card title="Charges & payments">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Default packaging charge" hint="Added to new bills; 0 = off"><NumberInput value={f.packagingCharge} min={0} onChange={(v) => set("packagingCharge", v)} /></Field>
              <Field label="Default customer name" hint="Used when no customer is entered"><Input value={f.defaultCustomerName} onChange={(e) => set("defaultCustomerName", e.target.value)} placeholder="Walk-in Customer" /></Field>
              {f.countryCode === "IN" && <Field label="Your UPI ID" hint="For the payment QR on bills" className="col-span-2"><Input value={f.upiId} onChange={(e) => set("upiId", e.target.value.trim())} placeholder="shop@upi" /></Field>}
            </div>
            <div className="mt-3">
              <Toggle checked={!f.chargesTaxExcluded} onChange={(v) => set("chargesTaxExcluded", !v)} label="Charge tax on packaging" hint="Off (default): packaging is added after tax." />
            </div>
          </Card>
          <Card title="Online orders" subtitle="Order channels shown at checkout">
            <div className="grid gap-3 sm:grid-cols-2">
              <Toggle checked={f.swiggyEnabled} onChange={(v) => set("swiggyEnabled", v)} label="Swiggy" />
              <Toggle checked={f.zomatoEnabled} onChange={(v) => set("zomatoEnabled", v)} label="Zomato" />
            </div>
            {(f.swiggyEnabled || f.zomatoEnabled) && (
              <Field label="UrbanPiper location ID" hint="Orders for this store ID arrive in Billing → online orders" className="mt-3">
                <Input value={f.urbanPiperLocationId} onChange={(e) => set("urbanPiperLocationId", e.target.value.trim())} />
              </Field>
            )}
          </Card>
          <Card title="Stock">
            <Toggle
              checked={f.stockPolicy === "block"}
              onChange={(v) => set("stockPolicy", v ? "block" : "warn")}
              label="Block sales when stock runs out"
              hint="When off, the cashier is warned but can still sell (stock goes negative)."
            />
          </Card>
          <Card title="Default receipt width">
            <Segmented value={f.paperWidth} onChange={(v) => set("paperWidth", v)} options={[{ value: "58mm", label: "58 mm" }, { value: "80mm", label: "80 mm" }]} />
            <p className="mt-2 text-xs text-ink-2">Used for the on-screen preview when no printer is set. Each printer has its own width.</p>
          </Card>
        </>
      )}
      <div className="sticky bottom-0 flex justify-end gap-2 border-t border-line bg-canvas py-3">
        <Button disabled={!dirty} onClick={() => setF(profile)}>Discard</Button>
        <Button variant="primary" type="submit" disabled={!dirty || saving}>Save changes</Button>
      </div>
    </form>
  );
}

function Appearance() {
  return (
    <Card title="Theme" subtitle="Applies instantly · saved on this computer and included in backups">
      <ThemeGrid />
    </Card>
  );
}

function HardwareDetailsCard() {
  const status = usePrinterStore((s) => s.status);
  const printer = status?.printer;
  return (
    <Card title="Hardware details">
      {printer ? (
        <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
          <div>
            <p className="text-ink-3">Active Printer</p>
            <p className="mt-0.5 font-medium text-ink">{printer.name}</p>
          </div>
          <div>
            <p className="text-ink-3">Connection</p>
            <p className="mt-0.5 font-medium uppercase text-ink">{printer.connectionType}</p>
          </div>
          <div>
            <p className="text-ink-3">Paper Width</p>
            <p className="mt-0.5 font-medium text-ink">{printer.paperWidth}</p>
          </div>
          <div>
            <p className="text-ink-3">Status &amp; Cutter</p>
            <p className="mt-0.5 flex items-center gap-1.5 font-medium text-ink">
              <Printer size={12} />
              {status?.state} · {printer.autoCut ? "Auto-cut" : "Manual tear"}
            </p>
          </div>
        </div>
      ) : (
        <p className="text-xs text-ink-3">No default printer configured yet. Add one below to view live hardware details.</p>
      )}
    </Card>
  );
}

function DataSettings() {
  const [info, setInfo] = useState<{ version: string; dataDir: string } | null>(null);
  const load = useProductStore((s) => s.load);
  useEffect(() => {
    api.appInfo().then(setInfo).catch(() => {});
  }, []);
  const seed = async (replace: boolean) => {
    if (replace && !(await confirmAction("Replace ALL products with the demo catalogue? Sales history is kept.", { danger: true, okLabel: "Replace" }))) return;
    try {
      const n = await api.seedDemoData(replace);
      await load();
      notify.success(`Loaded ${n} demo products`);
    } catch (e) {
      notify.error(e);
    }
  };
  return (
    <div className="space-y-4">
      <CloudBackups />
      <Card title="Where your data lives">
        <p className="text-sm text-ink-2">Everything is saved on this computer first, so billing works without internet. Cloud sync keeps a copy in your Printigo account.</p>
        <p className="mt-2 rounded bg-muted px-3 py-2 font-mono text-xs selectable">{info?.dataDir ?? "…"}</p>
      </Card>
      <Card title="Demo catalogue">
        <p className="text-sm text-ink-2">50 restaurant items with variants plus 72 retail items (dairy, chocolates, biscuits, snacks, beverages, staples, household…) with barcodes and stock tracking.</p>
        <div className="mt-3 flex gap-2">
          <Button onClick={() => seed(false)}>Load into empty catalogue</Button>
          <Button variant="danger" onClick={() => seed(true)}>Replace all products</Button>
        </div>
      </Card>
      <p className="text-xs text-ink-3">Printigo Desktop v{info?.version}</p>
    </div>
  );
}

function Help() {
  const shortcuts: [string, string][] = [
    ["F1 / Ctrl F", "Focus product search"],
    ["Ctrl K", "SKU / barcode lookup"],
    ["Enter", "Add highlighted product (in search)"],
    ["↑ ↓", "Move through search results"],
    ["+ / −", "Change quantity of the last item"],
    ["F2", "Customer details"],
    ["F3", "Add custom item"],
    ["Ctrl P", "Print & save bill"],
    ["Ctrl S", "Save bill without printing"],
    ["Ctrl 1–5", "Billing · Inventory · Sales · Customers · Settings"],
    ["Ctrl B", "Show / hide sidebar"],
    ["Esc", "Close dialog / clear search"],
  ];
  return (
    <div className="space-y-4">
      <Card title="Keyboard shortcuts">
        <table className="w-full text-sm">
          <tbody className="divide-y divide-line">
            {shortcuts.map(([k, d]) => (
              <tr key={k}>
                <td className="w-40 py-1.5">{k.split(" / ").map((x, i) => <span key={x}>{i > 0 && " / "}<Kbd>{x}</Kbd></span>)}</td>
                <td className="py-1.5 text-ink-2">{d}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title="Barcode scanner">
        <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2">
          <li>Any USB or Bluetooth scanner in keyboard (HID) mode works — no driver needed.</li>
          <li>Configure the scanner to send <b>Enter</b> after each code (the factory default on most models).</li>
          <li>Scans are picked up on the Billing screen even when the search box isn't focused.</li>
          <li>Unknown codes offer a one-click “Add new product” with the barcode filled in.</li>
        </ul>
      </Card>
      <Card title="Printer setup">
        <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2">
          <li><b>USB thermal printer:</b> install the vendor driver, then add it as “Installed printer”. Receipts go through as raw ESC/POS.</li>
          <li><b>Network printer:</b> hold the feed button while powering on to print its self-test page, note the IP, then add it as “Network (LAN)”. Keep the PC on the same network.</li>
          <li><b>Serial / COM:</b> pick the port and match the baud rate printed on the self-test page (usually 9600 or 115200).</li>
          <li><b>Any other printer or PDF:</b> use “Print dialog”.</li>
          <li>58 mm rolls fit 32 characters per line, 80 mm rolls fit 48.</li>
        </ul>
      </Card>
      <Card title="Privacy">
        <p className="text-sm text-ink-2">
          Printigo Desktop works offline with storage on this computer. Your shop data syncs securely to your own
          Printigo account so it matches the mobile app. It is never sold or shared.
        </p>
      </Card>
    </div>
  );
}

function TermsAndPrivacy() {
  return (
    <div className="space-y-4">
      <Card title="Privacy Policy">
        <div className="space-y-2 text-sm text-ink-2">
          <p>Printigo Desktop stores your products, bills, stock movements and customer khata on this computer.</p>
          <p>
            While you are signed in, this data syncs to your Printigo account so your phone and computer show the same shop.
            We never sell or share your business or customer data with third parties.
          </p>
        </div>
      </Card>
      <Card title="Terms of Service & Subscription Policy">
        <div className="space-y-2 text-sm text-ink-2">
          <p>One Printigo plan (trial, monthly, annual or lifetime) covers the mobile app and Printigo Desktop on the same account.</p>
          <p>
            <b>Plan &amp; pricing changes:</b> plans, trial length and prices may change in future releases. Changes apply to new
            purchases and renewals.
          </p>
        </div>
      </Card>
      <Card title="Support & Contact">
        <p className="text-sm text-ink-2">For support, billing help or data deletion requests, contact Printigo support from Settings → Account, or WhatsApp us from the renewal screen.</p>
      </Card>
    </div>
  );
}
