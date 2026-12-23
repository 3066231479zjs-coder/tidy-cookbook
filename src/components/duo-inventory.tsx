"use client";

/** 双人版：家里库存。分类增删改名、食材数量/单位/步长、+/- 调整。 */
import { useState } from "react";
import { Minus, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { toast } from "sonner";
import { UNITS, useDuo, type InventoryItem } from "@/lib/duo-store";
import { cn, haptic } from "@/lib/utils";

export function DuoInventory() {
  const categories = useDuo((s) => s.inventoryCategories);
  const inventory = useDuo((s) => s.inventory);
  const addCategory = useDuo((s) => s.addInventoryCategory);
  const renameCategory = useDuo((s) => s.renameInventoryCategory);
  const deleteCategory = useDuo((s) => s.deleteInventoryCategory);
  const adjust = useDuo((s) => s.adjustInventory);
  const [editing, setEditing] = useState<InventoryItem | "new" | null>(null);
  const [newCat, setNewCat] = useState("");

  return (
    <div>
      <div className="mb-3 flex items-center justify-between px-1">
        <p className="text-[12.5px] text-ink-2">
          家里有 <span className="tabular-nums text-ink">{inventory.length}</span> 样食材，买菜清单会先对齐这里
        </p>
        <button
          type="button"
          onClick={() => setEditing("new")}
          className="flex items-center gap-1 rounded-full bg-accent px-3.5 py-1.5 text-[12.5px] font-medium text-white active:scale-95"
        >
          <Plus size={13} weight="bold" /> 加库存
        </button>
      </div>

      {categories.map((cat) => {
        const items = inventory.filter((i) => i.categoryId === cat.id);
        return (
          <section key={cat.id} className="mb-4">
            <div className="mb-1.5 flex items-center gap-1.5 px-1">
              <h3 className="font-display text-[14px] tracking-[0.15em] text-ink">{cat.name}</h3>
              <span className="text-[10px] text-ink-3 tabular-nums">{items.length}</span>
              <span className="h-px flex-1 bg-line" />
              <button
                type="button"
                aria-label={`改名 ${cat.name}`}
                className="text-ink-3 active:opacity-60"
                onClick={() => {
                  const name = window.prompt("分类改名", cat.name)?.trim();
                  if (name) renameCategory(cat.id, name);
                }}
              >
                <PencilSimple size={13} />
              </button>
              {cat.id !== "other" && (
                <button
                  type="button"
                  aria-label={`删除分类 ${cat.name}`}
                  className="text-ink-3 active:opacity-60"
                  onClick={() => { deleteCategory(cat.id); toast(`已删分类，食材移到「其他」`); }}
                >
                  <Trash size={13} />
                </button>
              )}
            </div>
            {items.length === 0 ? (
              <p className="px-1 py-1 text-[11.5px] text-ink-3">空的</p>
            ) : (
              <ul className="divide-y divide-line rounded-card border border-line bg-card">
                {items.map((i) => (
                  <li key={i.id} className="flex items-center gap-2 px-3.5 py-2.5">
                    <button type="button" onClick={() => setEditing(i)} className="min-w-0 flex-1 text-left active:opacity-70">
                      <span className="block truncate text-[14px] text-ink">{i.name}</span>
                      <span className="block text-[10.5px] text-ink-3">步长 {i.step}{i.unit} · 点开编辑</span>
                    </button>
                    <span className={cn("shrink-0 text-[13px] tabular-nums", i.qty > 0 ? "text-ink" : "text-chili")}>
                      {i.qty}{i.unit}
                    </span>
                    <span className="flex shrink-0 items-center gap-1 rounded-full border border-line px-1 py-0.5">
                      <button type="button" aria-label="减少" onClick={() => { haptic(6); adjust(i.id, -1); }} className="grid size-7 place-items-center rounded-full text-ink-2 active:scale-90">
                        <Minus size={13} weight="bold" />
                      </button>
                      <button type="button" aria-label="增加" onClick={() => { haptic(6); adjust(i.id, 1); }} className="grid size-7 place-items-center rounded-full bg-accent text-white active:scale-90">
                        <Plus size={13} weight="bold" />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}

      <div className="flex items-center gap-2 px-1">
        <input
          value={newCat}
          onChange={(e) => setNewCat(e.target.value)}
          placeholder="新分类，如零食"
          className="min-w-0 flex-1 rounded-full border border-line bg-card px-3.5 py-2 text-[13px] text-ink outline-none placeholder:text-ink-3"
        />
        <button
          type="button"
          disabled={!newCat.trim()}
          onClick={() => { addCategory(newCat.trim()); setNewCat(""); }}
          className="shrink-0 rounded-full border border-line bg-card px-4 py-2 text-[13px] text-ink-2 active:scale-95 disabled:opacity-40"
        >
          加分类
        </button>
      </div>

      {editing && <InventoryForm item={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function InventoryForm({ item, onClose }: { item: InventoryItem | null; onClose: () => void }) {
  const categories = useDuo((s) => s.inventoryCategories);
  const upsert = useDuo((s) => s.upsertInventory);
  const remove = useDuo((s) => s.deleteInventory);
  const [name, setName] = useState(item?.name ?? "");
  const [qty, setQty] = useState(String(item?.qty ?? ""));
  const [unit, setUnit] = useState(item?.unit ?? "克");
  const [step, setStep] = useState(String(item?.step ?? 50));
  const [categoryId, setCategoryId] = useState(item?.categoryId ?? categories[0]?.id ?? "other");

  const save = () => {
    if (!name.trim()) return;
    upsert({
      id: item?.id,
      name: name.trim(),
      qty: Math.max(0, Number(qty) || 0),
      unit,
      step: Math.max(0.1, Number(step) || 1),
      categoryId,
    });
    toast(item ? "库存改好了" : `已加入库存 · ${name.trim()}`);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[60] bg-ink/35" onClick={onClose}>
      <div
        className="absolute inset-x-0 bottom-0 mx-auto max-w-[520px] rounded-t-2xl bg-paper p-5"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 1.25rem)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="font-display text-[18px] tracking-wider text-ink">{item ? "编辑库存" : "加库存"}</h2>
        <div className="mt-4 space-y-3">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="食材名，如五花肉"
            className="w-full rounded-full border border-line bg-card px-4 py-2.5 text-[14px] text-ink outline-none placeholder:text-ink-3" />
          <div className="grid grid-cols-3 gap-2">
            <label className="text-[11px] text-ink-3">数量
              <input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal"
                className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2 text-[14px] text-ink outline-none" />
            </label>
            <label className="text-[11px] text-ink-3">单位
              <select value={unit} onChange={(e) => setUnit(e.target.value)}
                className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2 text-[14px] text-ink outline-none">
                {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </label>
            <label className="text-[11px] text-ink-3">步长
              <input value={step} onChange={(e) => setStep(e.target.value)} inputMode="decimal"
                className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2 text-[14px] text-ink outline-none" />
            </label>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {categories.map((c) => (
              <button key={c.id} type="button" onClick={() => setCategoryId(c.id)}
                className={cn("rounded-full px-3.5 py-1.5 text-[12.5px] active:scale-95",
                  categoryId === c.id ? "bg-accent font-medium text-white" : "border border-line bg-card text-ink-2")}>
                {c.name}
              </button>
            ))}
          </div>
          <button type="button" disabled={!name.trim()} onClick={save}
            className="w-full rounded-full bg-accent py-3 text-[14px] font-medium text-white active:scale-[0.98] disabled:opacity-40">
            保存
          </button>
          {item && (
            <button type="button" onClick={() => { remove(item.id); toast("已移除这条库存"); onClose(); }}
              className="w-full rounded-full border border-chili/30 py-2.5 text-[13px] text-chili active:scale-[0.98]">
              移除这条库存
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
