"use client";

/** 双人版：家里库存。分类增删改名、食材数量/单位/步长、+/- 调整（不可为负），弹窗通过 Portal 挂到 body。 */
import { useState } from "react";
import { createPortal } from "react-dom";
import { Check, Minus, PencilSimple, Plus, Trash, X } from "@phosphor-icons/react";
import { toast } from "sonner";
import { useConfirm } from "@/lib/confirm-store";
import { UNITS, useDuo, type InventoryItem } from "@/lib/duo-store";
import { cn, haptic } from "@/lib/utils";

export function DuoInventory() {
  const categories = useDuo((s) => s.inventoryCategories);
  const inventory = useDuo((s) => s.inventory);
  const addCategory = useDuo((s) => s.addInventoryCategory);
  const renameCategory = useDuo((s) => s.renameInventoryCategory);
  const deleteCategory = useDuo((s) => s.deleteInventoryCategory);
  const adjust = useDuo((s) => s.adjustInventory);
  const confirm = useConfirm((s) => s.confirm);

  const [editing, setEditing] = useState<InventoryItem | "new" | null>(null);
  const [newCat, setNewCat] = useState("");
  const [renamingCatId, setRenamingCatId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const commitRename = (id: string) => {
    const clean = renameDraft.trim();
    if (clean) {
      renameCategory(id, clean);
      toast(`已改名为「${clean}」`);
    }
    setRenamingCatId(null);
    setRenameDraft("");
  };

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2 px-1">
        <p className="text-[12.5px] text-ink-2">
          家里有 <span className="tabular-nums text-ink">{inventory.length}</span> 样食材
        </p>
        <button
          type="button"
          onClick={() => {
            haptic(6);
            setEditing("new");
          }}
          className="flex items-center gap-1 rounded-full bg-accent px-3.5 py-1.5 text-[12.5px] font-medium text-white active:scale-95"
        >
          <Plus size={13} weight="bold" /> 加库存
        </button>
      </div>

      {categories.map((cat) => {
        const items = inventory.filter((i) => i.categoryId === cat.id);
        const isRenaming = renamingCatId === cat.id;
        return (
          <section key={cat.id} className="mb-4">
            <div className="mb-1.5 flex items-center gap-1.5 px-1">
              {isRenaming ? (
                <div className="flex flex-1 items-center gap-1.5">
                  <input
                    autoFocus
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitRename(cat.id);
                      if (e.key === "Escape") setRenamingCatId(null);
                    }}
                    className="min-w-0 flex-1 rounded-full border border-accent bg-card px-3 py-1 text-[13px] text-ink outline-none"
                  />
                  <button
                    type="button"
                    aria-label="确认改名"
                    onClick={() => commitRename(cat.id)}
                    className="grid size-7 place-items-center rounded-full bg-accent text-white"
                  >
                    <Check size={12} weight="bold" />
                  </button>
                  <button
                    type="button"
                    aria-label="取消改名"
                    onClick={() => setRenamingCatId(null)}
                    className="grid size-7 place-items-center rounded-full border border-line bg-card text-ink-3"
                  >
                    <X size={12} />
                  </button>
                </div>
              ) : (
                <>
                  <h3 className="font-display text-[14px] tracking-[0.15em] text-ink">{cat.name}</h3>
                  <span className="text-[10px] text-ink-3 tabular-nums">{items.length}</span>
                  <span className="h-px flex-1 bg-line" />
                  <button
                    type="button"
                    aria-label={`改名 ${cat.name}`}
                    className="p-1 text-ink-3 active:opacity-60"
                    onClick={() => {
                      setRenamingCatId(cat.id);
                      setRenameDraft(cat.name);
                    }}
                  >
                    <PencilSimple size={13} />
                  </button>
                  {cat.id !== "other" && (
                    <button
                      type="button"
                      aria-label={`删除分类 ${cat.name}`}
                      className="p-1 text-ink-3 active:opacity-60"
                      onClick={() =>
                        confirm({
                          title: `删除分类「${cat.name}」？`,
                          desc: "该分类下的食材会自动移到「其他」",
                          confirmText: "删除",
                          onConfirm: () => {
                            deleteCategory(cat.id);
                            toast("已删分类，食材移到「其他」");
                          },
                        })
                      }
                    >
                      <Trash size={13} />
                    </button>
                  )}
                </>
              )}
            </div>

            {items.length === 0 ? (
              <p className="px-1 py-1 text-[11.5px] text-ink-3">空的</p>
            ) : (
              <ul className="divide-y divide-line rounded-card border border-line bg-card">
                {items.map((i) => (
                  <li key={i.id} className="flex items-center gap-2 px-3.5 py-2.5">
                    <button
                      type="button"
                      onClick={() => setEditing(i)}
                      className="min-w-0 flex-1 text-left active:opacity-70"
                    >
                      <span className="block truncate text-[14px] text-ink">{i.name}</span>
                      <span className="block text-[10.5px] text-ink-3">
                        步进 {i.step}
                        {i.unit} · 点开编辑
                      </span>
                    </button>
                    <span
                      className={cn(
                        "shrink-0 text-[13px] tabular-nums",
                        i.qty > 0 ? "text-ink" : "text-chili",
                      )}
                    >
                      {i.qty}
                      {i.unit}
                    </span>
                    <span className="flex shrink-0 items-center gap-1 rounded-full border border-line px-1 py-0.5">
                      <button
                        type="button"
                        aria-label="减少"
                        disabled={i.qty <= 0}
                        onClick={() => {
                          haptic(6);
                          adjust(i.id, -1);
                        }}
                        className="grid size-7 place-items-center rounded-full text-ink-2 active:scale-90 disabled:opacity-30"
                      >
                        <Minus size={13} weight="bold" />
                      </button>
                      <button
                        type="button"
                        aria-label="增加"
                        onClick={() => {
                          haptic(6);
                          adjust(i.id, 1);
                        }}
                        className="grid size-7 place-items-center rounded-full bg-accent text-white active:scale-90"
                      >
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
          onClick={() => {
            addCategory(newCat.trim());
            toast(`已添加分类「${newCat.trim()}」`);
            setNewCat("");
          }}
          className="shrink-0 rounded-full border border-line bg-card px-4 py-2 text-[13px] text-ink-2 active:scale-95 disabled:opacity-40"
        >
          加分类
        </button>
      </div>

      {editing && (
        <InventoryForm item={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

function InventoryForm({ item, onClose }: { item: InventoryItem | null; onClose: () => void }) {
  const categories = useDuo((s) => s.inventoryCategories);
  const upsert = useDuo((s) => s.upsertInventory);
  const remove = useDuo((s) => s.deleteInventory);

  const [name, setName] = useState(item?.name ?? "");
  const [qty, setQty] = useState(item ? String(item.qty) : "");
  const [unit, setUnit] = useState(item?.unit ?? "克");
  const [step, setStep] = useState(String(item?.step ?? 50));
  const [categoryId, setCategoryId] = useState(item?.categoryId ?? categories[0]?.id ?? "other");

  const unitOptions = UNITS.includes(unit) ? UNITS : [...UNITS, unit];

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
    haptic(10);
    toast(item ? "库存改好了" : `已加入库存 · ${name.trim()}`);
    onClose();
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item ? "编辑库存" : "加库存"}
      style={{ pointerEvents: "auto" }}
      className="fixed inset-0 z-[75] bg-ink/40"
      onClick={onClose}
    >
      <div
        className="absolute inset-x-0 bottom-0 mx-auto flex max-h-[86dvh] max-w-[520px] flex-col rounded-t-2xl border-t border-line bg-paper"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 pt-3 pb-1">
          <div className="mx-auto h-1 w-10 rounded-full bg-line-2" />
        </div>
        <div className="shrink-0 px-5 pt-1 pb-3">
          <h2 className="font-display text-[18px] tracking-wider text-ink">
            {item ? "编辑库存" : "加库存"}
          </h2>
        </div>

        <div className="no-scrollbar flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 pb-4">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="食材名，如五花肉"
            className="w-full rounded-full border border-line bg-card px-4 py-2.5 text-[14px] text-ink outline-none placeholder:text-ink-3"
          />
          <div className="grid grid-cols-3 gap-2">
            <label className="text-[11px] text-ink-3">
              总量
              <input
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                inputMode="decimal"
                placeholder="0"
                className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2 text-[14px] text-ink outline-none"
              />
            </label>
            <label className="text-[11px] text-ink-3">
              单位
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2 text-[14px] text-ink outline-none"
              >
                {unitOptions.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-[11px] text-ink-3">
              步进量
              <input
                value={step}
                onChange={(e) => setStep(e.target.value)}
                inputMode="decimal"
                className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2 text-[14px] text-ink outline-none"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {categories.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategoryId(c.id)}
                className={cn(
                  "rounded-full px-3.5 py-1.5 text-[12.5px] active:scale-95",
                  categoryId === c.id
                    ? "bg-accent font-medium text-white"
                    : "border border-line bg-card text-ink-2",
                )}
              >
                {c.name}
              </button>
            ))}
          </div>
        </div>

        {/* 固定底栏：保存与删除完整可见，不被底部导航遮挡 */}
        <div
          className="shrink-0 space-y-2 border-t border-line bg-paper/95 px-5 pt-3 backdrop-blur-md"
          style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 1rem)" }}
        >
          <button
            type="button"
            disabled={!name.trim()}
            onClick={save}
            className="w-full rounded-full bg-accent py-3 text-[14px] font-medium text-white active:scale-[0.98] disabled:opacity-40"
          >
            保存
          </button>
          {item && (
            <button
              type="button"
              onClick={() => {
                remove(item.id);
                toast("已移除这条库存");
                onClose();
              }}
              className="w-full rounded-full border border-chili/30 py-2.5 text-[13px] text-chili active:scale-[0.98]"
            >
              移除这条库存
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
