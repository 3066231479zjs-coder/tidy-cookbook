"use client";

/** 双人版：菜品新增/编辑/下架/删除。编辑入口只在详情页和菜单「新增菜品」，卡片上无铅笔图标。 */
import { useState } from "react";
import { toast } from "sonner";
import { categories } from "@/data/dishes";
import type { CategoryId, Dish, SubId } from "@/data/types";
import { useDuo } from "@/lib/duo-store";
import { useCart } from "@/lib/store";
import { cn } from "@/lib/utils";

const inputCls =
  "w-full rounded-xl border border-line bg-card px-3.5 py-2.5 text-[13.5px] text-ink outline-none placeholder:text-ink-3";

export function DishEditor({ dish, onClose }: { dish: Dish | null; onClose: () => void }) {
  const saveDish = useDuo((s) => s.saveDish);
  const setDishHidden = useDuo((s) => s.setDishHidden);
  const deleteDish = useDuo((s) => s.deleteDish);
  const hiddenDishIds = useDuo((s) => s.hiddenDishIds);
  const removeFromCart = useCart((s) => s.remove);

  const [name, setName] = useState(dish?.name ?? "");
  const [desc, setDesc] = useState(dish?.desc ?? "");
  const [sub, setSub] = useState<SubId>(dish?.sub ?? categories[0].subs[0].id);
  const [spicy, setSpicy] = useState(dish?.spicy ?? 0);
  const [tags, setTags] = useState((dish?.tags ?? []).join("、"));
  const ingText = (g: string) =>
    dish?.ingredients.find((x) => x.group === g)?.items.map((i) => `${i.name} ${i.amount}`).join("；") ?? "";
  const [main, setMain] = useState(ingText("主料"));
  const [aux, setAux] = useState(ingText("辅料"));
  const [season, setSeason] = useState(ingText("调料"));
  const [steps, setSteps] = useState((dish?.steps ?? []).join("\n"));

  const parse = (text: string) =>
    text.split(/[；;\n]/).map((t) => t.trim()).filter(Boolean).map((t) => {
      const m = t.match(/^(.+?)\s+([\d.]+\s*\S*|适量|少许)$/);
      return m ? { name: m[1].trim(), amount: m[2].trim() } : { name: t, amount: "" };
    });

  const save = () => {
    if (!name.trim()) return;
    const cat = categories.find((c) => c.subs.some((s) => s.id === sub))!;
    const next: Dish = {
      id: dish?.id ?? `custom-${Date.now().toString(36)}`,
      name: name.trim(),
      desc: desc.trim(),
      category: cat.id as CategoryId,
      sub,
      spicy: spicy as Dish["spicy"],
      tags: tags.split(/[、,，\s]+/).filter(Boolean),
      ingredients: [
        { group: "主料", items: parse(main) },
        { group: "辅料", items: parse(aux) },
        { group: "调料", items: parse(season) },
      ].filter((g) => g.items.length > 0) as Dish["ingredients"],
      steps: steps.split("\n").map((t) => t.trim()).filter(Boolean),
      pinyin: dish?.pinyin ?? name.trim(),
      initials: dish?.initials ?? name.trim(),
      image: dish?.image ?? "",
    };
    saveDish(next);
    toast(dish ? `已保存 · ${next.name}` : `已新增 · ${next.name}`);
    onClose();
  };

  const hidden = dish ? hiddenDishIds.includes(dish.id) : false;

  return (
    <div className="fixed inset-0 z-[60] bg-ink/35" onClick={onClose}>
      <div
        className="absolute inset-x-0 bottom-0 mx-auto max-h-[88dvh] max-w-[520px] overflow-y-auto rounded-t-2xl bg-paper p-5"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 1.25rem)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="font-display text-[18px] tracking-wider text-ink">{dish ? "编辑菜品" : "新增菜品"}</h2>
        <div className="mt-4 space-y-3">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="菜名" className={inputCls} />
          <input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="一句话描述吃起来什么样" className={inputCls} />
          <div className="flex flex-wrap gap-1.5">
            {categories.flatMap((c) =>
              c.subs.map((s) => (
                <button key={s.id} type="button" onClick={() => setSub(s.id)}
                  className={cn("rounded-full px-3 py-1.5 text-[12px] active:scale-95",
                    sub === s.id ? "bg-accent font-medium text-white" : "border border-line bg-card text-ink-2")}>
                  {c.name}·{s.name}
                </button>
              )),
            )}
          </div>
          <div className="flex items-center gap-2 text-[12.5px] text-ink-3">
            辣度
            {[0, 1, 2, 3].map((n) => (
              <button key={n} type="button" onClick={() => setSpicy(n as Dish["spicy"])}
                className={cn("rounded-full px-3 py-1 text-[12px] active:scale-95",
                  spicy === n ? "bg-chili font-medium text-white" : "border border-line bg-card text-ink-2")}>
                {["不辣", "微辣", "中辣", "很辣"][n]}
              </button>
            ))}
          </div>
          <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="标签，顿号分隔，如下饭、快手" className={inputCls} />
          <textarea value={main} onChange={(e) => setMain(e.target.value)} rows={2} placeholder="主料，如：五花肉 300克；青椒 100克" className={inputCls} />
          <textarea value={aux} onChange={(e) => setAux(e.target.value)} rows={2} placeholder="辅料，如：姜 4片；蒜 3瓣" className={inputCls} />
          <textarea value={season} onChange={(e) => setSeason(e.target.value)} rows={2} placeholder="调料，如：生抽 2勺；盐 适量" className={inputCls} />
          <textarea value={steps} onChange={(e) => setSteps(e.target.value)} rows={4} placeholder={"做法，一行一步"} className={inputCls} />
          <button type="button" disabled={!name.trim()} onClick={save}
            className="w-full rounded-full bg-accent py-3 text-[14px] font-medium text-white active:scale-[0.98] disabled:opacity-40">
            保存菜品
          </button>
          {dish && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setDishHidden(dish.id, !hidden);
                  if (!hidden) removeFromCart(dish.id);
                  toast(hidden ? `已恢复上架 · ${dish.name}` : `已下架 · ${dish.name}（点菜单里的也移除了）`);
                  onClose();
                }}
                className="flex-1 rounded-full border border-line bg-card py-2.5 text-[13px] text-ink-2 active:scale-[0.98]"
              >
                {hidden ? "恢复上架" : "下架这道菜"}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!window.confirm(`删除「${dish.name}」？历史订单仍保留菜名。`)) return;
                  deleteDish(dish.id);
                  removeFromCart(dish.id);
                  toast(`已删除 · ${dish.name}`);
                  onClose();
                }}
                className="flex-1 rounded-full border border-chili/30 py-2.5 text-[13px] text-chili active:scale-[0.98]"
              >
                删除这道菜
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
