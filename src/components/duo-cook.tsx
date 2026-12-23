"use client";

/**
 * 双人版：出餐状态板。挂在备菜页「待做」视图顶部。
 * 每道菜 待做→在做→已出餐，记操作人/时间；做饭人推进状态通知点菜人；
 * 整餐出完触发「开饭啦」庆祝并按合并用量原子扣库存（不足整单不扣并提示缺口）。
 */
import { useState } from "react";
import { ArrowCounterClockwise, Check, ChefHat, CookingPot, Warning } from "@phosphor-icons/react";
import { toast } from "sonner";
import { getDish } from "@/data/dishes";
import { useDuo, useDuoPeople, type CookStatus } from "@/lib/duo-store";
import { mealTitle, slotName } from "@/lib/meal-time";
import type { Meal } from "@/lib/protocol";
import { useCart } from "@/lib/store";
import { useTabs } from "@/lib/tab-store";
import { cn, haptic } from "@/lib/utils";
import { DishThumb } from "./dish-thumb";

const NEXT: Record<CookStatus, { to: CookStatus; label: string } | null> = {
  todo: { to: "cooking", label: "开始做" },
  cooking: { to: "served", label: "出餐" },
  served: null,
};
const STATUS_TEXT: Record<CookStatus, string> = {
  todo: "待做",
  cooking: "在做",
  served: "已出餐",
};

function collectMealNeeds(meal: Meal): { name: string; qty: number; unit: string }[] {
  return meal.items.flatMap((it) => {
    const dish = getDish(it.dishId);
    return (dish?.ingredients ?? []).flatMap((g) =>
      g.items.flatMap((ing) => {
        const m = ing.amount.match(/^([\d.]+)\s*(\S+)$/);
        return m ? [{ name: ing.name, qty: Number(m[1]) * it.qty, unit: m[2].trim() }] : [];
      }),
    );
  });
}

export function DuoCookBoard({ meals }: { meals: Meal[] }) {
  const today = useCart((s) => s.today);
  const cookMarks = useDuo((s) => s.cookMarks);
  const setCookStatus = useDuo((s) => s.setCookStatus);
  const orderNotes = useDuo((s) => s.orderNotes);
  const deductedMealIds = useDuo((s) => s.deductedMealIds);
  const markMealDeducted = useDuo((s) => s.markMealDeducted);
  const deduct = useDuo((s) => s.deductInventory);
  const notify = useDuo((s) => s.notify);
  const setMyJob = useDuo((s) => s.setMyJob);
  useDuo((s) => s.customDishes);
  const { me, partner, iAmCook, statusSummary } = useDuoPeople();
  const setActiveTab = useTabs((s) => s.setActiveTab);

  // 记录库存不足的餐次与缺口提示，方便补齐库存后一键重试
  const [shortages, setShortages] = useState<Record<string, string[]>>({});

  const totalItems = meals.reduce((n, m) => n + m.items.length, 0);
  if (totalItems === 0) return null;

  const totalServed = meals.reduce(
    (n, m) =>
      n + m.items.filter((it) => cookMarks[`${m.id}:${it.dishId}`]?.status === "served").length,
    0,
  );

  const tryDeduct = (meal: Meal): { ok: boolean; missing: string[]; skipped?: boolean } => {
    if (deductedMealIds.includes(meal.id)) {
      return { ok: true, missing: [], skipped: true };
    }
    const needs = collectMealNeeds(meal);
    if (needs.length === 0) {
      markMealDeducted(meal.id);
      return { ok: true, missing: [] };
    }
    const res = deduct(needs);
    if (res.ok) {
      markMealDeducted(meal.id);
      setShortages((prev) => {
        const next = { ...prev };
        delete next[meal.id];
        return next;
      });
    } else {
      setShortages((prev) => ({ ...prev, [meal.id]: res.missing }));
    }
    return res;
  };

  const advance = (meal: Meal, dishId: string, dishName: string, status: CookStatus) => {
    if (!iAmCook) {
      toast("当前你是点菜模式，切到「我来做饭」即可操作出餐");
      return;
    }
    haptic(10);
    setCookStatus(meal.id, dishId, status, me.name);
    // 始终通知另一位成员（双向实时推送，不受对方当前模式限制）
    const notifyTarget = partner.id;

    if (status === "cooking") {
      notify({
        to: notifyTarget,
        from: me.name,
        title: `${me.name} 开始做${dishName}了`,
        body: `${slotName(meal.slot)} · 正在下锅`,
        tab: "prep",
      });
    }

    if (status === "served") {
      const allServed = meal.items.every(
        (it) => it.dishId === dishId || cookMarks[`${meal.id}:${it.dishId}`]?.status === "served",
      );

      notify({
        to: notifyTarget,
        from: me.name,
        title: `${dishName} 已出餐`,
        body: `${me.name} 刚端上桌`,
        tab: "cart",
      });

      if (allServed) {
        const res = tryDeduct(meal);
        notify({
          to: notifyTarget,
          from: me.name,
          title: "开饭啦",
          body: `${slotName(meal.slot)} ${meal.items.length} 道菜全部上桌了`,
          tab: "history",
        });
        if (res.ok) {
          toast(res.skipped ? "开饭啦 · 全部出餐" : "开饭啦 · 已按合并用量扣减库存");
        } else {
          toast(`开饭啦 · 库存不足未扣减（缺 ${res.missing.length} 项）`);
        }
      }
    }
  };

  return (
    <div className="rounded-card border border-line bg-card p-3.5 shadow-2xs">
      <div className="flex items-center gap-2">
        <ChefHat size={17} className="text-accent" />
        <h2 className="font-display text-[15px] tracking-wider text-ink">出餐进度</h2>
        <span
          className={cn(
            "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium",
            iAmCook ? "bg-accent-soft text-accent" : "bg-paper-2 text-ink-3",
          )}
        >
          {iAmCook ? "做饭模式" : "点菜模式"}
        </span>
        <span className="truncate text-[11px] text-ink-3">{statusSummary}</span>
        <span className="ml-auto shrink-0 text-[11.5px] tabular-nums text-ink-2">
          {totalServed}/{totalItems}
        </span>
      </div>
      {!iAmCook && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-paper-2/70 px-2.5 py-1.5 text-[11px] text-ink-3">
          <span>当前为点菜模式，仅查看进度</span>
          <button
            type="button"
            onClick={() => {
              haptic(8);
              setMyJob("cook");
              toast("已切换为你的做饭模式");
            }}
            className="shrink-0 rounded-full bg-card px-2.5 py-0.5 text-[11px] font-medium text-accent shadow-2xs active:scale-95"
          >
            切为我来做饭
          </button>
        </div>
      )}

      <div className="mt-2.5 space-y-3">
        {meals.map((meal) => {
          const allServed =
            meal.items.length > 0 &&
            meal.items.every((it) => cookMarks[`${meal.id}:${it.dishId}`]?.status === "served");
          const noteObj = orderNotes[meal.id];
          const missing = shortages[meal.id];
          const deducted = deductedMealIds.includes(meal.id);

          return (
            <div key={meal.id} className="border-t border-line/70 pt-2.5 first:border-t-0 first:pt-0">
              {meals.length > 1 && (
                <p className="mb-1 text-[11.5px] font-medium text-ink-2">
                  {mealTitle(meal.mealDate, meal.slot, today)}
                </p>
              )}

              {noteObj?.note && (
                <p className="mb-2 rounded-lg bg-chili-soft/70 px-2.5 py-1.5 text-[11.5px] text-chili">
                  整单备注：{noteObj.note}
                </p>
              )}

              {allServed && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-accent-soft px-3 py-2">
                  <span className="font-display text-[14.5px] tracking-wider text-accent">
                    开饭啦 🎉{deducted ? " · 库存已扣" : ""}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      haptic(6);
                      setActiveTab("history");
                    }}
                    className="shrink-0 rounded-full bg-accent px-3 py-1 text-[11.5px] font-medium text-white active:scale-95"
                  >
                    去评价
                  </button>
                </div>
              )}

              {missing && missing.length > 0 && (
                <div className="mb-2 rounded-xl border border-chili/30 bg-chili-soft/60 px-3 py-2 text-[11.5px] text-chili">
                  <p className="flex items-center gap-1 font-medium">
                    <Warning size={13} weight="bold" />
                    库存不足，整单未扣减：
                  </p>
                  <p className="mt-0.5 leading-relaxed">{missing.join("；")}</p>
                  {iAmCook && (
                    <button
                      type="button"
                      onClick={() => {
                        const res = tryDeduct(meal);
                        toast(
                          res.ok
                            ? "已按用量扣减库存"
                            : `仍缺少 ${res.missing.length} 项：${res.missing[0]}`,
                        );
                      }}
                      className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-chili px-2.5 py-1 text-[11px] font-medium text-white active:scale-95"
                    >
                      <ArrowCounterClockwise size={11} weight="bold" />
                      补齐后重新扣减
                    </button>
                  )}
                </div>
              )}

              <ul className="divide-y divide-line">
                {meal.items.map((it) => {
                  const dish = getDish(it.dishId);
                  if (!dish) return null;
                  const mark = cookMarks[`${meal.id}:${dish.id}`];
                  const status: CookStatus = mark?.status ?? "todo";
                  const next = NEXT[status];
                  const dishNote = noteObj?.dishNotes?.[dish.id];

                  return (
                    <li key={`${meal.id}:${dish.id}`} className="flex items-center gap-2.5 py-2.5">
                      <DishThumb dish={dish} className="size-10 shrink-0 rounded-lg" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] text-ink">
                          {dish.name}
                          {it.qty > 1 ? ` ×${it.qty}` : ""}
                        </span>
                        <span className="block truncate text-[11px] text-ink-3">
                          {it.addedBy ? `${it.addedBy} 点的` : ""}
                          {mark
                            ? `${it.addedBy ? " · " : ""}${mark.by} ${new Date(mark.at).toLocaleTimeString("zh-CN", {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}`
                            : ""}
                        </span>
                        {dishNote && (
                          <span className="mt-0.5 block truncate text-[11px] font-medium text-chili">
                            口味备注：{dishNote}
                          </span>
                        )}
                      </span>
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium",
                          status === "served"
                            ? "bg-accent text-white"
                            : status === "cooking"
                              ? "bg-caramel-soft text-caramel"
                              : "bg-paper-2 text-ink-3",
                        )}
                      >
                        {STATUS_TEXT[status]}
                      </span>
                      {iAmCook &&
                        (next ? (
                          <button
                            type="button"
                            onClick={() => advance(meal, dish.id, dish.name, next.to)}
                            className="flex shrink-0 items-center gap-1 rounded-full bg-accent px-3 py-1.5 text-[12px] font-medium text-white active:scale-95"
                          >
                            {next.to === "served" ? (
                              <Check size={13} weight="bold" />
                            ) : (
                              <CookingPot size={13} />
                            )}
                            {next.label}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setCookStatus(meal.id, dish.id, "todo", me.name)}
                            className="shrink-0 text-[11px] text-ink-3 active:opacity-60"
                          >
                            撤回
                          </button>
                        ))}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}
