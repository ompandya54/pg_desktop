// Mirrors printer_screen.dart / hardware_details_screen.dart for desktop transports.
import { useEffect, useState } from "react";
import { Bluetooth, Cable, Check, Loader2, Network, Plus, Printer, RefreshCw, Star, Trash2, Usb } from "lucide-react";
import { api } from "../../services/api";
import { confirmAction } from "../../services/confirm";
import { printViaDialog } from "../../services/printDialog";
import { usePrinterStore } from "../../stores/usePrinterStore";
import { notify } from "../../stores/useToastStore";
import type { BleDevice, ConnectionType, PrinterConfig, PrinterInput, SaleRecord, SerialPortInfo } from "../../types";
import { Badge, Button, Field, IconButton, Input, Modal, Segmented, Select, Toggle } from "../ui";

const TYPES: { value: ConnectionType; label: string; hint: string; icon: typeof Network }[] = [
  { value: "system", label: "Installed printer", hint: "USB thermal printer with a Windows/macOS driver. Sends raw ESC/POS through the print spooler.", icon: Usb },
  { value: "tcp", label: "Network (LAN)", hint: "Ethernet / Wi-Fi printer on port 9100. Print a self-test page on the printer to find its IP.", icon: Network },
  { value: "serial", label: "Serial / COM", hint: "USB-to-serial or RS-232 printer that appears as a COM port (Windows) or /dev/tty.* (macOS).", icon: Cable },
  { value: "bluetooth", label: "Bluetooth", hint: "Wireless Bluetooth thermal printer. Turn the printer on, then scan; or pick a printer already paired in system settings.", icon: Bluetooth },
  { value: "os", label: "Print dialog", hint: "Uses the system print dialog. Works with any printer and with “Save as PDF”; no cash drawer or auto cut.", icon: Printer },
];

const emptyInput: PrinterInput = { name: "", connectionType: "system", address: "", baudRate: 9600, paperWidth: "58mm", isDefault: false, autoCut: true, openDrawer: false };

export function PrinterSettings() {
  const { printers, load, status, refreshStatus } = usePrinterStore();
  const [editing, setEditing] = useState<PrinterInput | null>(null);
  const [testing, setTesting] = useState<string | null>(null);

  const test = async (p: PrinterConfig) => {
    setTesting(p.id);
    try {
      if (p.connectionType === "os") {
        await printViaDialog(sampleSale(), p.paperWidth);
      } else {
        await api.testPrint(p.id);
      }
      notify.success(`Test page sent to ${p.name}`);
    } catch (e) {
      notify.error(e, `Test print failed on ${p.name}`);
    } finally {
      setTesting(null);
      void refreshStatus();
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold">Printers</h2>
          <p className="text-sm text-ink-2">Receipts print on the default printer. Bills are always saved first, so a printer problem never loses a sale.</p>
        </div>
        <Button variant="primary" onClick={() => setEditing({ ...emptyInput })}>
          <Plus size={15} /> Add printer
        </Button>
      </div>

      {printers.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line p-8 text-center text-sm text-ink-2">No printers yet. Add your receipt printer to start printing bills.</div>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
          {printers.map((p) => {
            const t = TYPES.find((x) => x.value === p.connectionType)!;
            const Icon = t.icon;
            const st = p.isDefault ? status?.state : undefined;
            return (
              <li key={p.id} className="flex items-center gap-3 px-4 py-3">
                <Icon size={18} className="text-ink-3" />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    {p.name}
                    {p.isDefault && <Badge tone="blue">Default</Badge>}
                    {st === "online" && <Badge tone="green">Ready</Badge>}
                    {st === "offline" && <Badge tone="red">Offline</Badge>}
                  </p>
                  <p className="truncate text-xs text-ink-2">
                    {t.label}
                    {p.address && ` · ${addressLabel(p)}`} · {p.paperWidth}
                    {(p.connectionType === "serial" || p.address.startsWith("spp:")) && ` · ${p.baudRate} baud`}
                    {p.autoCut && " · auto cut"}
                    {p.openDrawer && " · cash drawer"}
                  </p>
                  {st === "offline" && status?.message && <p className="mt-0.5 text-xs text-red-600">{status.message}</p>}
                </div>
                <Button size="sm" disabled={testing === p.id} onClick={() => test(p)}>
                  {testing === p.id ? "Printing…" : "Test print"}
                </Button>
                {!p.isDefault && (
                  <IconButton label="Make default" onClick={async () => { await api.setDefaultPrinter(p.id); await load(); }}>
                    <Star size={15} />
                  </IconButton>
                )}
                <Button size="sm" variant="ghost" onClick={() => setEditing({ ...p })}>Edit</Button>
                <IconButton
                  label="Remove printer"
                  onClick={async () => {
                    if (!(await confirmAction(`Remove printer “${p.name}”?`, { danger: true, okLabel: "Remove" }))) return;
                    await api.deletePrinter(p.id);
                    await load();
                  }}
                >
                  <Trash2 size={15} />
                </IconButton>
              </li>
            );
          })}
        </ul>
      )}

      <PrinterFormModal input={editing} onClose={() => setEditing(null)} onSaved={load} />
    </div>
  );
}

function PrinterFormModal({ input, onClose, onSaved }: { input: PrinterInput | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const [f, setF] = useState<PrinterInput>(emptyInput);
  const [ports, setPorts] = useState<SerialPortInfo[]>([]);
  const [systemPrinters, setSystemPrinters] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refreshDevices = () => {
    api.listSerialPorts().then(setPorts).catch(() => setPorts([]));
    api.listSystemPrinters().then(setSystemPrinters).catch(() => setSystemPrinters([]));
  };

  useEffect(() => {
    if (!input) return;
    setF(input);
    setError(null);
    refreshDevices();
  }, [input]);

  if (!input) return null;
  const set = <K extends keyof PrinterInput>(k: K, v: PrinterInput[K]) => setF((s) => ({ ...s, [k]: v }));
  const type = TYPES.find((t) => t.value === f.connectionType)!;

  const save = async () => {
    setError(null);
    try {
      await api.savePrinter({ ...f, name: f.name.trim() || type.label });
      await onSaved();
      notify.success("Printer saved");
      onClose();
    } catch (e) {
      setError((e as { message?: string }).message ?? "Could not save printer");
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={input.id ? "Edit printer" : "Add printer"}
      width="max-w-lg"
      footer={
        <>
          {error && <p className="mr-auto text-sm text-red-600">{error}</p>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>Save printer</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {TYPES.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.value}
                onClick={() => t.value !== f.connectionType && setF((s) => ({ ...s, connectionType: t.value, address: t.value === input.connectionType ? input.address : "" }))}
                className={`flex items-center gap-2 rounded-md border px-3 py-2 text-left text-sm ${f.connectionType === t.value ? "border-accent bg-accent-soft text-accent" : "border-line hover:bg-muted"}`}
              >
                <Icon size={16} /> {t.label}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-ink-2">{type.hint}</p>

        <Field label="Name">
          <Input value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Counter printer" />
        </Field>

        {f.connectionType === "tcp" && (
          <Field label="IP address" hint="Port defaults to 9100. Use 192.168.1.50:9100 for another port.">
            <Input value={f.address} onChange={(e) => set("address", e.target.value)} placeholder="192.168.1.50" className="font-mono" />
          </Field>
        )}
        {f.connectionType === "serial" && (
          <div className="grid grid-cols-[1fr_140px] gap-3">
            <Field label="Port">
              <div className="flex gap-1">
                <Select value={f.address} onChange={(e) => set("address", e.target.value)}>
                  <option value="">Choose a port…</option>
                  {f.address && !ports.some((p) => p.name === f.address) && <option value={f.address}>{f.address} (not connected)</option>}
                  {ports.map((p) => <option key={p.name} value={p.name}>{p.name}{p.description && ` — ${p.description}`}</option>)}
                </Select>
                <IconButton label="Refresh ports" className="h-9 w-9 shrink-0 border border-line" onClick={refreshDevices}><RefreshCw size={14} /></IconButton>
              </div>
            </Field>
            <Field label="Baud rate">
              <Select value={f.baudRate} onChange={(e) => set("baudRate", Number(e.target.value))}>
                {[9600, 19200, 38400, 57600, 115200].map((b) => <option key={b} value={b}>{b}</option>)}
              </Select>
            </Field>
          </div>
        )}
        {f.connectionType === "system" && (
          <Field label="Installed printer" hint="Install the printer's driver first; it then appears here.">
            <div className="flex gap-1">
              <Select value={f.address} onChange={(e) => set("address", e.target.value)}>
                <option value="">Choose a printer…</option>
                {f.address && !systemPrinters.includes(f.address) && <option value={f.address}>{f.address} (not found)</option>}
                {systemPrinters.map((p) => <option key={p} value={p}>{p}</option>)}
              </Select>
              <IconButton label="Refresh printers" className="h-9 w-9 shrink-0 border border-line" onClick={refreshDevices}><RefreshCw size={14} /></IconButton>
            </div>
          </Field>
        )}

        {f.connectionType === "bluetooth" && (
          <BluetoothPicker
            key={input.id ?? "new"}
            address={f.address}
            baudRate={f.baudRate}
            ports={ports}
            onRefreshPorts={refreshDevices}
            onPick={(address, name) => setF((s) => ({ ...s, address, name: s.name.trim() ? s.name : name ?? s.name }))}
            onBaud={(b) => set("baudRate", b)}
          />
        )}

        <div className="flex items-center justify-between">
          <span className="text-sm">Paper width</span>
          <Segmented value={f.paperWidth} onChange={(v) => set("paperWidth", v)} options={[{ value: "58mm", label: "58 mm" }, { value: "80mm", label: "80 mm" }]} />
        </div>
        {f.connectionType !== "os" && (
          <>
            <Toggle checked={f.autoCut} onChange={(v) => set("autoCut", v)} label="Cut paper after each receipt" />
            <Toggle checked={f.openDrawer} onChange={(v) => set("openDrawer", v)} label="Open cash drawer after printing" hint="Drawer must be connected to the printer's RJ11 port." />
          </>
        )}
        <Toggle checked={f.isDefault} onChange={(v) => set("isDefault", v)} label="Use as default printer" />
      </div>
    </Modal>
  );
}

/** Human-readable printer address for the list. */
function addressLabel(p: PrinterConfig): string {
  if (p.connectionType !== "bluetooth") return p.address;
  if (p.address.startsWith("spp:")) return `paired · ${p.address.slice(4)}`;
  return `BLE · ${p.address.replace(/^ble:/, "")}`;
}

function BluetoothPicker({
  address,
  baudRate,
  ports,
  onRefreshPorts,
  onPick,
  onBaud,
}: {
  address: string;
  baudRate: number;
  ports: SerialPortInfo[];
  onRefreshPorts: () => void;
  onPick: (address: string, name?: string) => void;
  onBaud: (b: number) => void;
}) {
  const [mode, setMode] = useState<"ble" | "spp">(address.startsWith("spp:") ? "spp" : "ble");
  const [devices, setDevices] = useState<BleDevice[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const scan = async () => {
    setScanning(true);
    setScanError(null);
    try {
      setDevices(await api.scanBluetooth(6));
    } catch (e) {
      setScanError((e as { message?: string }).message ?? "Bluetooth scan failed");
      setDevices([]);
    } finally {
      setScanning(false);
    }
  };

  // First visit to the BLE tab: scan straight away.
  useEffect(() => {
    if (mode === "ble" && devices === null && !scanning) void scan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const connect = async () => {
    setConnecting(true);
    try {
      await api.connectBluetooth(address);
      notify.success("Bluetooth printer connected");
    } catch (e) {
      notify.error(e, "Could not connect");
    } finally {
      setConnecting(false);
    }
  };

  const switchMode = (m: "ble" | "spp") => {
    setMode(m);
    onPick(""); // the address format differs per mode
  };

  const sppPort = address.startsWith("spp:") ? address.slice(4) : "";
  const sortedPorts = [...ports].sort((a, b) => Number(b.bluetooth) - Number(a.bluetooth));
  const savedBle = address.startsWith("ble:") && !devices?.some((d) => d.address === address);

  return (
    <div className="space-y-3 rounded-md border border-line p-3">
      <Segmented
        value={mode}
        onChange={switchMode}
        options={[
          { value: "ble", label: "Scan nearby (BLE)" },
          { value: "spp", label: "Paired printer (COM)" },
        ]}
      />

      {mode === "ble" ? (
        <>
          <div className="flex items-center justify-between">
            <span className="text-sm text-ink-2">{scanning ? "Scanning for printers…" : devices?.length ? "Choose your printer" : "No devices found yet"}</span>
            <Button size="sm" disabled={scanning} onClick={scan}>
              {scanning ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Scan
            </Button>
          </div>
          {scanError && <p className="text-xs text-red-600">{scanError}</p>}
          {savedBle && (
            <p className="text-xs text-ink-2">
              Saved device: <span className="font-mono">{address.slice(4)}</span>
            </p>
          )}
          {!!devices?.length && (
            <ul className="max-h-48 divide-y divide-line overflow-y-auto rounded-md border border-line">
              {devices.map((d) => {
                const selected = d.address === address;
                return (
                  <li key={d.address}>
                    <button
                      onClick={() => onPick(d.address, d.name)}
                      className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm ${selected ? "bg-accent-soft text-accent" : "hover:bg-muted"}`}
                    >
                      <Bluetooth size={14} className="shrink-0 text-ink-3" />
                      <span className="min-w-0 flex-1 truncate">{d.name}</span>
                      {d.likelyPrinter && <Badge tone="blue">Printer</Badge>}
                      {d.rssi !== null && <span className="text-xs text-ink-3">{signal(d.rssi)}</span>}
                      {selected && <Check size={14} />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-ink-2">Printer not listed? Make sure it is on, not connected to a phone, and within a few metres.</p>
            <Button size="sm" disabled={!address.startsWith("ble:") || connecting} onClick={connect}>
              {connecting ? "Connecting…" : "Connect"}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="grid grid-cols-[1fr_140px] gap-3">
            <Field label="Bluetooth port">
              <div className="flex gap-1">
                <Select value={sppPort} onChange={(e) => onPick(e.target.value ? `spp:${e.target.value}` : "")}>
                  <option value="">Choose a port…</option>
                  {sppPort && !ports.some((p) => p.name === sppPort) && <option value={sppPort}>{sppPort} (not connected)</option>}
                  {sortedPorts.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name}
                      {p.bluetooth ? " — Bluetooth" : p.description && ` — ${p.description}`}
                    </option>
                  ))}
                </Select>
                <IconButton label="Refresh ports" className="h-9 w-9 shrink-0 border border-line" onClick={onRefreshPorts}><RefreshCw size={14} /></IconButton>
              </div>
            </Field>
            <Field label="Baud rate">
              <Select value={baudRate} onChange={(e) => onBaud(Number(e.target.value))}>
                {[9600, 19200, 38400, 57600, 115200].map((b) => <option key={b} value={b}>{b}</option>)}
              </Select>
            </Field>
          </div>
          <p className="text-xs text-ink-2">
            Pair the printer first (PIN is usually 0000 or 1234). On Windows, its port is listed under Bluetooth settings → More Bluetooth settings → COM
            Ports (use the “Outgoing” one). On macOS it appears as /dev/cu.&lt;printer name&gt;.
          </p>
        </>
      )}
    </div>
  );
}

function signal(rssi: number): string {
  return rssi >= -60 ? "Strong" : rssi >= -75 ? "Good" : "Weak";
}

function sampleSale(): SaleRecord {
  return {
    id: "test",
    billNumber: "TEST",
    billDate: "",
    createdAt: new Date().toISOString(),
    customerName: "",
    customerPhone: "",
    items: [
      { productId: null, variantId: null, name: "Test item", variantName: null, category: "", subCategory: "", quantity: 2, unitPrice: 50, costPrice: 0, lineTotal: 100 },
    ],
    subtotal: 100,
    discountAmount: 0,
    taxRate: 0,
    taxLabel: "Tax",
    taxInclusive: false,
    taxAmount: 0,
    totalAmount: 100,
    paymentMethod: "cash",
    shop: { name: "TEST PRINT", address: "Print dialog working", phone: "", taxId: "", footerMessage: "PRINT SUCCESS", currencySymbol: "", hideStoreNameWithLogo: false, showOrderTokenSlip: false },
  };
}
