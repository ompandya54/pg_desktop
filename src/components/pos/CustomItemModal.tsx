// Mirrors add_custom_item_dialog.dart: a one-off line not in the catalogue.
import { useEffect, useState } from "react";
import { Button, Field, Input, Modal, NumberInput } from "../ui";

export function CustomItemModal({ open, onAdd, onClose }: { open: boolean; onAdd: (name: string, price: number, qty: number) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState(0);
  const [qty, setQty] = useState(1);
  useEffect(() => {
    if (open) {
      setName("");
      setPrice(0);
      setQty(1);
    }
  }, [open]);
  const valid = name.trim().length > 0 && price >= 0 && qty >= 1;
  const submit = () => {
    if (!valid) return;
    onAdd(name, price, qty);
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add custom item"
      width="max-w-sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!valid} onClick={submit}>Add to bill</Button>
        </>
      }
    >
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label="Item name">
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Packing charge" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Price">
            <NumberInput value={price} min={0} onChange={setPrice} />
          </Field>
          <Field label="Quantity">
            <NumberInput value={qty} min={1} step={1} onChange={(v) => setQty(Math.max(1, Math.round(v)))} />
          </Field>
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
