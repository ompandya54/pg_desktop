// Single-box customer picker: search past customers by name or mobile, select to attach, or add new.
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, Plus, Search, UserRound, X } from "lucide-react";
import { matchesCustomerQuery, type CustomerRecord } from "../../services/customers";
import { useCustomerStore } from "../../stores/useCustomerStore";
import { Button, cx, Field, IconButton, inputClass, Modal } from "../ui";

function looksLikePhone(value: string): boolean {
  const t = value.trim();
  return /^[+\d][\d\s\-()]{4,}$/.test(t) && !/[a-zA-Z]/.test(t);
}

export function CustomerModal({
  open,
  name,
  phone,
  onSave,
  onClose,
}: {
  open: boolean;
  name: string;
  phone: string;
  onSave: (name: string, phone: string) => void;
  onClose: () => void;
}) {
  const customers = useCustomerStore((s) => s.customers);
  const loading = useCustomerStore((s) => s.loading);
  const loadCustomers = useCustomerStore((s) => s.load);

  const [mode, setMode] = useState<"search" | "create">("search");
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");

  const searchRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setMode("search");
      setQuery("");
      setHighlight(0);
      setNewName(name);
      setNewPhone(phone);
      void loadCustomers().catch(() => {});
    }
  }, [open, name, phone, loadCustomers]);

  const filtered = useMemo(() => {
    if (!query.trim()) return customers;
    return customers.filter((c) => matchesCustomerQuery(c, query));
  }, [customers, query]);

  const hasExactMatch = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return false;
    const qCompact = q.replace(/[\s\-()]+/g, "");
    return customers.some(
      (c) =>
        c.name.toLowerCase() === q ||
        (qCompact.length > 0 && c.phone.replace(/[\s\-()]+/g, "").toLowerCase() === qCompact),
    );
  }, [customers, query]);

  useEffect(() => {
    setHighlight(0);
  }, [query]);

  const pickCustomer = (c: CustomerRecord) => {
    onSave(c.name, c.phone);
    onClose();
  };

  const startCreate = (initial: string) => {
    const t = initial.trim();
    const isPhone = looksLikePhone(t);
    setNewName(isPhone ? "" : t);
    setNewPhone(isPhone ? t : "");
    setMode("create");
    setTimeout(() => {
      if (isPhone) nameRef.current?.focus();
      else phoneRef.current?.focus();
    }, 0);
  };

  const saveNew = () => {
    const n = newName.trim();
    const p = newPhone.trim();
    if (!n && !p) return;
    onSave(n || p, p);
    onClose();
  };

  const onSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, Math.max(0, filtered.length - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = filtered[highlight];
      if (pick) {
        pickCustomer(pick);
      } else if (query.trim()) {
        startCreate(query);
      }
    }
  };

  const currentLabel = name || phone;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === "search" ? "Customer" : "New customer"}
      width="max-w-sm"
      footer={
        mode === "search" ? (
          <>
            {currentLabel && (
              <Button variant="ghost" className="mr-auto" onClick={() => { onSave("", ""); onClose(); }}>
                Remove customer
              </Button>
            )}
            <Button onClick={onClose}>Cancel</Button>
            {query.trim() && filtered.length === 0 && (
              <Button variant="primary" onClick={() => startCreate(query)}>
                <Plus size={14} /> Add new
              </Button>
            )}
          </>
        ) : (
          <>
            <Button
              variant="ghost"
              className="mr-auto"
              onClick={() => {
                setMode("search");
                setTimeout(() => searchRef.current?.focus(), 0);
              }}
            >
              <ArrowLeft size={14} /> Back
            </Button>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={!newName.trim() && !newPhone.trim()} onClick={saveNew}>
              Save customer
            </Button>
          </>
        )
      }
    >
      {mode === "search" ? (
        <div className="space-y-2.5">
          {currentLabel && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-line bg-muted/60 px-3 py-1.5 text-xs">
              <span className="flex min-w-0 items-center gap-1.5 text-ink">
                <UserRound size={13} className="shrink-0 text-accent" />
                <span className="truncate font-medium">{name || phone}</span>
                {name && phone && <span className="num shrink-0 text-ink-2">· {phone}</span>}
              </span>
              <button
                type="button"
                className="shrink-0 font-medium text-accent hover:underline"
                onClick={() => {
                  setNewName(name);
                  setNewPhone(phone);
                  setMode("create");
                  setTimeout(() => nameRef.current?.focus(), 0);
                }}
              >
                Edit
              </button>
            </div>
          )}

          <div className="relative">
            <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" />
            <input
              ref={searchRef}
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onSearchKeyDown}
              placeholder="Search name or mobile, or add new…"
              className={cx(inputClass, "pr-8 pl-8")}
            />
            {query && (
              <IconButton
                label="Clear"
                onClick={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
                className="absolute top-1/2 right-1.5 h-6 w-6 -translate-y-1/2"
              >
                <X size={13} />
              </IconButton>
            )}
          </div>

          <div className="max-h-60 divide-y divide-line overflow-y-auto rounded-md border border-line bg-surface">
            {loading && customers.length === 0 ? (
              <p className="px-3 py-4 text-center text-xs text-ink-3">Loading customers…</p>
            ) : filtered.length === 0 && !query.trim() ? (
              <p className="px-3 py-4 text-center text-xs text-ink-3">
                No past customers yet. Type a name or mobile number above to add one.
              </p>
            ) : (
              <>
                {filtered.map((c, idx) => {
                  const isCurrent =
                    c.name.toLowerCase() === name.trim().toLowerCase() && c.phone === phone.trim();
                  const isHighlighted = idx === highlight;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => pickCustomer(c)}
                      onMouseEnter={() => setHighlight(idx)}
                      className={cx(
                        "flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors",
                        isCurrent
                          ? "bg-accent-soft text-accent"
                          : isHighlighted
                            ? "bg-muted"
                            : "hover:bg-muted",
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{c.name}</p>
                        {c.phone && <p className="num truncate text-xs text-ink-2">{c.phone}</p>}
                      </div>
                      <span className="num shrink-0 text-[11px] text-ink-3">
                        {c.billCount} {c.billCount === 1 ? "bill" : "bills"}
                      </span>
                      {isCurrent && <Check size={14} className="shrink-0 text-accent" />}
                    </button>
                  );
                })}

                {query.trim() && !hasExactMatch && (
                  <button
                    type="button"
                    onClick={() => startCreate(query)}
                    className={cx(
                      "flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm font-medium text-accent transition-colors hover:bg-accent-soft/60",
                      filtered.length === 0 && "bg-accent-soft/50",
                    )}
                  >
                    <Plus size={15} className="shrink-0" />
                    <span className="truncate">Add “{query.trim()}” as new customer</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            saveNew();
          }}
        >
          <Field label="Name">
            <input
              ref={nameRef}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Customer name"
              className={inputClass}
            />
          </Field>
          <Field label="Mobile">
            <input
              ref={phoneRef}
              value={newPhone}
              onChange={(e) => setNewPhone(e.target.value)}
              placeholder="Mobile number (optional)"
              inputMode="tel"
              className={inputClass}
            />
          </Field>
          <button type="submit" hidden />
        </form>
      )}
    </Modal>
  );
}
