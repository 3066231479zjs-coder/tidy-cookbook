"use client";

/**
 * 双人版：出餐状态板。挂在备菜页菜品视图顶部。
 * 每道菜 待做→在做→已出餐，记操作人/时间；整餐完成庆祝并扣库存（不足不部分扣）。
 */
import { useMemo, useState } from "react";
import { Check, ChefHat, CookingPot } from "@phosphor-icons/react";
import { toast } from "sonner";
import { getDish } from "@/data/dishes";
import { useDuo, useDuoPeople, type CookStatus } from "@/lib/duo-store";
import { slotName } from "@/lib/meal-time";
import type { Meal } from "@/lib/protocol";
import { DishThumb } from "./dish-thumb";
import { cn, haptic } from "@/lib/utils";

const NEXT: Record<CookStatus, { to: CookStatus; label: string } | null> = {
  todo: { to: "cooking", label: "开始做" },
  cooking: { to: "served", label: "出餐" },
  served: null,
};
const STATUS_TEXT: Record<CookStatus, string> = { todo: "待做", cooking: "在做", served: "已出餐" };

export function DuoCookBoard({ meals }: { meals: Meal[] }) {
  const cookMarks = useDuo((s) => s.cookMarks);
  const setCookStatus = useDuo((s) => s.setCookStatus);
  const orderNotes = useDuo((s) => s.orderNotes);
  const deduct = useDuo((s) => s.deductInventory);
  const notify = useDuo((s) => s.notify);
  const { me, partner, cook, eater } = useDuoPeople();
  const [celebrated, setCelebrated] = useState<string | null>(null);

  const rows = useMemo(
    () =>
      meals.flatMap((meal) =>
        meal.items.map((it) => ({
          meal,
          dish: getDish(it.dishId),
          qty: it.qty,
          addedBy: it.addedBy,
          mark: cookMarks[`${meal.id}:${it.dishId}`],
          note: orderNotes[meal.id]?.dishNotes[it.dishId],
        })),
      ).filter((r) => r.dish),
    [meals, cookMarks, orderNotes],
  );
  if (!rows.length) return null;

  const advance = (meal: Meal, dishId: string, dishName: string, status: CookStatus) => {
    haptic(10);
    setCookStatus(meal.id, dishId, status, me.name);
    if (status === "cooking") {
      notify({ to: partner.id, from: me.name, title: `${me.name} 开始做${dishName}了`, body: "稍等一会儿，马上好", tab: "prep" });
    }
    if (status === "served") {
      notify({ to: partner.id, from: me.name, title: `${dishName} 出餐啦`, body: "端上桌了，快来吃", tab: "prep" });
      const allServed = meal.items.every(
        (it) => it.dishId === dishId || cookMarks[`${meal.id}:${it.dishId}`]?.status === "served",
      );
      if (allServed) {
        // 整餐完成：按菜谱用量扣库存，不足整单不扣并提示缺口
        const needs = meal.items.flatMap((it) => {
          const dish = getDish(it.dishId);
          return (dish?.ingredients ?? []).flatMap((g) =>
            g.items.flatMap((ing) => {
              const m = ing.amount.match(/^([\d.]+)\s*(.*)$/);
              return m ? [{ name: ing.name, qty: Number(m[1]) * it.qty, unit: m[2].trim() }] : [];
            }),
          );
        });
        const merged = new Map<string, { name: string; qty: number; unit: string }>();
        for (const n of needs) {
          const k = `${n.name}|${n.unit}`;
          const cur = merged.get(k);
          merged.set(k, cur ? { ...cur, qty: cur.qty + n.qty } : n);
        }
        const res = deduct([...merged.values()]);
        setCelebrated(meal.id);
        notify({ to: partner.id, from: me.name, title: "开饭啦", body: `${slotName(meal.slot)} ${meal.items.length} 道菜全上桌了`, tab: "prep" });
        toast(res.ok ? "开饭啦 · 库存已按用量扣减" : `开饭啦 · 库存不足没扣：${res.missing.slice(0, 2).join("；")}`);
      }
    }
  };

  return (
    <div className="mb-4 rounded-card border border-line bg-card p-3.5">
      <div className="flex items-center gap-2">
        <ChefHat size={17} className="text-accent" />
        <h2 className="font-display text-[15px] tracking-wider text-ink">出餐进度</h2>
        <span className="text-[11px] text-ink-3">{eater.name} 点菜 · {cook.name} 做饭</span>
        <span className="ml-auto text-[11.5px] tabular-nums text-ink-2">
          已出餐 {rows.filter((r) => r.mark?.status === "served").length}/{rows.length}
        </span>
      </div>

      {celebrated && meals.some((m) => m.id === celebrated) && (
        <p className="mt-2.5 rounded-xl bg-accent-soft px-3 py-2 text-center font-display text-[15px] tracking-wider text-accent">
          开饭啦 🎉
        </p>
      )}

      <ul className="mt-2.5 divide-y divide-line">
        {rows.map(({ meal, dish, qty, addedBy, mark, note }) => {
          const status = mark?.status ?? "todo";
          const next = NEXT[status];
          return (
            <li key={`${meal.id}:${dish!.id}`} className="flex items-center gap-2.5 py-2.5">
              <DishThumb dish={dish!} className="size-10 shrink-0 rounded-lg" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] text-ink">
                  {dish!.name}{qty > 1 ? ` ×${qty}` : ""}
                </span>
                <span className="block truncate text-[11px] text-ink-3">
                  {addedBy ? `${addedBy} 点的` : ""}
                  {note ? ` · 备注：${note}` : ""}
                  {mark ? ` · ${mark.by} ${new Date(mark.at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}` : ""}
                </span>
                {orderNotes[meal.id]?.note && (
                  <span className="block truncate text-[11px] text-chili">整单备注：{orderNotes[meal.id].note}</span>
                )}
              </span>
              <span
                className={cn(
                  "shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium",
                  status === "served" ? "bg-accent text-white" : status === "cooking" ? "bg-caramel-soft text-caramel" : "bg-paper-2 text-ink-3",
                )}
              >
                {STATUS_TEXT[status]}
              </span>
              {next ? (
                <button
                  type="button"
                  onClick={() => advance(meal, dish!.id, dish!.name, next.to)}
                  className="flex shrink-0 items-center gap-1 rounded-full bg-accent px-3 py-1.5 text-[12px] font-medium text-white active:scale-95"
                >
                  {next.to === "served" ? <Check size={13} weight="bold" /> : <CookingPot size={13} />}
                  {next.label}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setCookStatus(meal.id, dish!.id, "todo", me.name)}
                  className="shrink-0 text-[11px] text-ink-3 active:opacity-60"
                >
                  撤回
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
