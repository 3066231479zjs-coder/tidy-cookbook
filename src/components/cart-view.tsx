"use client";

import { useState } from "react";
import {
  BookOpen,
  Check,
  CookingPot,
  Knife,
  PencilSimple,
  Sparkle,
  Trash,
} from "@phosphor-icons/react";
import Link from "next/link";
import { toast } from "sonner";
import { CUSTOM_CONFIGS, formatCustomSummary } from "@/data/custom-options";
import { categories, getDish } from "@/data/dishes";
import type { CategoryId } from "@/data/types";
import { canDelete, useAuth } from "@/lib/auth-store";
import { useConfirm } from "@/lib/confirm-store";
import { useCustomModal } from "@/lib/custom-modal-store";
import { useCustomStore } from "@/lib/custom-store";
import { TASTE_TAGS, useDuo, useDuoPeople, type CookStatus } from "@/lib/duo-store";
import { mealDayOf, mealTitle, type Slot } from "@/lib/meal-time";
import { useCart } from "@/lib/store";
import { useTabs } from "@/lib/tab-store";
import { catTheme } from "@/lib/theme";
import { useDishSheet } from "@/lib/ui-store";
import { ui } from "@/lib/ui";
import { useGuard } from "@/lib/use-guard";
import { useMealsSplit } from "@/lib/use-meals";
import { cn, formatPersonName, haptic } from "@/lib/utils";
import { AddButton } from "./add-button";
import { Avatar } from "./avatar";
import { DishThumb } from "./dish-thumb";
import { OrderConfirmSheet } from "./order-confirm-sheet";
import { SwipeRow } from "./swipe-row";

const STATUS_BADGE: Record<CookStatus, { text: string; cls: string }> = {
  todo: { text: "待做", cls: "bg-paper-2 text-ink-3" },
  cooking: { text: "在做", cls: "bg-caramel-soft text-caramel" },
  served: { text: "已出餐", cls: "bg-accent text-white" },
};

function toggleTagText(current: string, tag: string): string {
  const parts = current
    .split(/[、,，]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const exists = parts.includes(tag);
  const next = exists ? parts.filter((s) => s !== tag) : [...parts, tag];
  return next.join("、");
}

export function CartView() {
  const items = useCart((s) => s.items);
  const today = useCart((s) => s.today);
  const removeMany = useCart((s) => s.removeMany);
  const clear = useCart((s) => s.clear);
  const removeOne = useCart((s) => s.remove);
  const openSheet = useDishSheet((s) => s.open);
  const openCustom = useCustomModal((s) => s.open);
  const getChoice = useCustomStore((s) => s.getChoice);
  const confirm = useConfirm((s) => s.confirm);
  const me = useAuth((s) => s.me);
  const { upcoming } = useMealsSplit();
  const meals = useCart((s) => s.meals);

  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setPicked] = useState<string[]>([]);
  const [swipedId, setSwipedId] = useState<string | null>(null);
  const [orderSheetOpen, setOrderSheetOpen] = useState(false);
  const [orderSelection, setOrderSelection] = useState({ dishIds: [] as string[], seq: 0 });
  const [lastOrder, setLastOrder] = useState<{
    date: string;
    slot: Slot;
    count: number;
    seen?: boolean;
  } | null>(null);

  // 订阅 customDishes 保证编辑菜品名后点菜单立即更新
  useDuo((s) => s.customDishes);
  const dishNotes = useDuo((s) => s.dishNotes);
  const setDishNote = useDuo((s) => s.setDishNote);
  const mealNote = useDuo((s) => s.mealNote);
  const setMealNote = useDuo((s) => s.setMealNote);
  const notify = useDuo((s) => s.notify);
  const cookMarks = useDuo((s) => s.cookMarks);
  const { me: duoMe, partner, cook, eater, iAmCook } = useDuoPeople();
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const setActiveTab = useTabs((s) => s.setActiveTab);

  const rows = items
    .map((i) => ({ item: i, dish: getDish(i.dishId)! }))
    .filter((r) => r.dish);

  const picked = selectedIds.filter((id) => rows.some((r) => r.dish.id === id));

  const byCat = categories
    .map((c) => ({
      cat: c.id as CategoryId,
      name: c.name,
      rows: rows.filter((r) => r.dish.category === c.id),
    }))
    .filter((g) => g.rows.length > 0);

  const addedAts = items
    .map((i) => i.addedAt)
    .filter((t): t is number => typeof t === "number" && t > 0);
  const earliestAddedAt = addedAts.length > 0 ? Math.min(...addedAts) : null;
  const earliestDay = earliestAddedAt ? mealDayOf(earliestAddedAt) : null;
  const isStale = earliestDay !== null && earliestDay < today;
  const staleDateText = earliestDay ? earliestDay.slice(5).replace("-", "/") : "";

  const openOrderConfirm = useGuard(() => {
    if (iAmCook) {
      haptic(6);
      toast(`当前你是做饭身份，由 ${eater.name} 下单；下拉「咱们家」可切换「我来点菜」`);
      return;
    }
    const dishIds = selecting ? picked : rows.map((r) => r.dish.id);
    if (dishIds.length === 0) return;
    haptic(10);
    setSwipedId(null);
    setOrderSelection((s) => ({ dishIds, seq: s.seq + 1 }));
    setOrderSheetOpen(true);
  }, 400);

  if (rows.length > 0 && lastOrder) setLastOrder(null);
  if (lastOrder) {
    const exists = meals.some((m) => m.mealDate === lastOrder.date && m.slot === lastOrder.slot);
    if (exists && !lastOrder.seen) setLastOrder({ ...lastOrder, seen: true });
    else if (!exists && lastOrder.seen) setLastOrder(null);
  }

  // 进行中的最近一餐出餐进度卡片（点菜人随时在点菜单页查看进度）
  const activeMeal = upcoming[0];
  const progressCard = activeMeal ? (
    <div className="mt-3 rounded-card border border-line bg-card px-3.5 py-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12.5px] font-medium text-ink">
          {mealTitle(activeMeal.mealDate, activeMeal.slot, today)} · 出餐进度
        </p>
        <span className="text-[11.5px] tabular-nums text-accent">
          {
            activeMeal.items.filter(
              (i) => cookMarks[`${activeMeal.id}:${i.dishId}`]?.status === "served",
            ).length
          }
          /{activeMeal.items.length}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {activeMeal.items.map((it) => {
          const d = getDish(it.dishId);
          if (!d) return null;
          const st: CookStatus = cookMarks[`${activeMeal.id}:${it.dishId}`]?.status ?? "todo";
          const b = STATUS_BADGE[st];
          return (
            <span
              key={it.dishId}
              className="inline-flex items-center gap-1 rounded-full border border-line bg-paper px-2.5 py-1 text-[11px] text-ink-2"
            >
              <span>{d.name}</span>
              <span className={cn("rounded-full px-1.5 py-0.2 text-[9.5px] font-medium", b.cls)}>
                {b.text}
              </span>
            </span>
          );
        })}
      </div>
    </div>
  ) : null;

  if (rows.length === 0) {
    return (
      <div className="flex min-h-[calc(100dvh-3.5rem-2.35rem-env(safe-area-inset-bottom))] flex-col px-4 pt-3">
        <header className="flex items-end justify-between gap-3">
          <h1 className="font-display text-[22px] tracking-wider text-ink">点菜单</h1>
          <button
            type="button"
            onClick={() => {
              notify({
                to: partner.id,
                from: duoMe.name,
                title: `${duoMe.name} 提醒你看看厨房`,
                body: activeMeal
                  ? `${mealTitle(activeMeal.mealDate, activeMeal.slot, today)} 等着开饭啦`
                  : "来看看今天想吃点什么",
                tab: activeMeal ? "prep" : "cart",
              });
              haptic(10);
              toast(`已提醒 ${partner.name}`);
            }}
            className="shrink-0 rounded-full border border-chili/40 px-3.5 py-1.5 text-[12px] font-medium text-chili active:scale-95"
          >
            提醒 {partner.name}
          </button>
        </header>

        {progressCard}

        <div className="flex flex-1 flex-col items-center justify-center px-8 pb-16 text-center">
          {lastOrder ? (
            <>
              <p className="font-display text-[18px] tracking-wider text-ink">
                已下单：{mealTitle(lastOrder.date, lastOrder.slot, today)} · {lastOrder.count} 道
              </p>
              <p className="mt-2 text-[12.5px] leading-relaxed text-ink-3">
                已通知 {cook.name}，可在上方随时查看出餐进度
              </p>
              <div className="mt-6 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    haptic(6);
                    setActiveTab("prep");
                  }}
                  className="flex items-center gap-1.5 rounded-full bg-accent px-5 py-2.5 text-[13px] text-white transition active:scale-[0.97]"
                >
                  <Knife size={15} weight="regular" />
                  去备菜
                </button>
                <button
                  type="button"
                  onClick={() => {
                    haptic(6);
                    setActiveTab("menu");
                  }}
                  className="flex items-center gap-1.5 rounded-full border border-line-2 bg-card px-5 py-2.5 text-[13px] text-ink transition active:scale-[0.97]"
                >
                  <BookOpen size={15} weight="regular" />
                  继续点菜
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="font-display text-[18px] tracking-wider text-ink">菜单空空</p>
              <p className="mt-2 text-[12.5px] leading-relaxed text-ink-3">
                天大地大，吃饭最大，快去点菜吧
              </p>
              <div className="mt-6 flex items-center gap-2.5">
                <Link
                  href="/menu/"
                  onClick={(e) => {
                    e.preventDefault();
                    setActiveTab("menu");
                  }}
                  className="flex items-center gap-1.5 rounded-full bg-accent px-5 py-2.5 text-[13px] text-white transition active:scale-[0.97]"
                >
                  <BookOpen size={15} weight="regular" />
                  去点菜
                </Link>
                <Link
                  href="/"
                  onClick={(e) => {
                    e.preventDefault();
                    setActiveTab("draw");
                  }}
                  className="flex items-center gap-1.5 rounded-full border border-line-2 bg-card px-5 py-2.5 text-[13px] text-ink transition active:scale-[0.97]"
                >
                  <Sparkle size={15} weight="regular" />
                  抽一道
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="px-4 pt-3">
      <header className="sticky top-0 z-20 -mx-4 -mt-3 bg-paper/90 px-4 pt-3 pb-3 backdrop-blur-lg hairline-b">
        <div className="flex items-end justify-between">
          <div>
            <h1 className="font-display text-[22px] tracking-wider text-ink">点菜单</h1>
            <p className="mt-1 text-[11px] text-ink-3">
              {selecting && (
                <>
                  已选 <span className="tabular-nums text-accent">{picked.length}</span> /{" "}
                </>
              )}
              共 <span className="tabular-nums text-ink-2">{rows.length}</span> 道
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              haptic(6);
              setSelecting((v) => !v);
              setPicked([]);
            }}
            className={cn(
              ui.chip,
              selecting ? "border border-accent bg-accent-soft font-medium text-accent" : ui.chipOff,
            )}
          >
            {selecting ? (
              <>
                <Check size={12} weight="bold" />
                <span>完成</span>
              </>
            ) : (
              <>
                <PencilSimple size={12} weight="regular" />
                <span>管理</span>
              </>
            )}
          </button>
        </div>

        {isStale && (
          <div className="mt-2.5 flex items-center justify-between rounded-lg bg-paper-2 px-3 py-2 text-[11.5px] text-ink-2">
            <span>这些菜是 {staleDateText} 加的</span>
            {canDelete(me) && (
              <button
                type="button"
                onClick={() => {
                  confirm({
                    title: "清空点菜单？",
                    desc: "清空后需要重新添加。",
                    confirmText: "清空",
                    danger: true,
                    onConfirm: () => {
                      clear();
                      toast("点菜单已清空");
                    },
                  });
                }}
                className="font-medium text-chili transition active:opacity-70"
              >
                清空
              </button>
            )}
          </div>
        )}
      </header>

      {/* 双人分工 + 唯一一个「提醒 TA」按钮 */}
      <div className="mt-3.5 flex items-center gap-3 rounded-card border border-line bg-card px-3.5 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium",
                iAmCook ? "bg-caramel-soft text-caramel" : "bg-accent-soft text-accent",
              )}
            >
              {iAmCook ? "你是做饭人" : "你是点菜人"}
            </span>
            <p className="truncate text-[13px] text-ink">
              {eater.name} 点菜 · {cook.name} 做饭
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            notify({
              to: partner.id,
              from: duoMe.name,
              title: `${duoMe.name} 提醒你看点菜单`,
              body: `点了 ${rows.length} 道：${rows
                .map((r) => r.dish.name + (dishNotes[r.dish.id] ? `（${dishNotes[r.dish.id]}）` : ""))
                .join("、")}${mealNote ? `；整单备注：${mealNote}` : ""}`,
              tab: "cart",
            });
            haptic(10);
            toast(`已提醒 ${partner.name}`);
          }}
          className="shrink-0 rounded-full border border-chili/40 px-4 py-1.5 text-[12.5px] font-medium text-chili active:scale-95"
        >
          提醒 {partner.name}
        </button>
      </div>

      {progressCard}

      <div className="mt-4 space-y-5">
        {byCat.map((g) => (
          <section key={g.cat}>
            <div className="mb-2 flex items-baseline gap-2">
              <h2
                className="font-display text-[13px] tracking-[0.2em]"
                style={{ color: catTheme[g.cat].hex }}
              >
                {g.name}
              </h2>
              <span className="text-[10px] text-ink-3 tabular-nums">{g.rows.length}</span>
              <span className="h-px flex-1 bg-line" />
            </div>
            <div className="space-y-2">
              {g.rows.map(({ item, dish }) => {
                const on = picked.includes(dish.id);
                const isCustom = !!CUSTOM_CONFIGS[dish.id];
                const customSummary = isCustom
                  ? formatCustomSummary(dish.id, getChoice(dish.id))
                  : [];
                const activeTags = (dishNotes[dish.id] ?? "")
                  .split(/[、,，]+/)
                  .map((s) => s.trim())
                  .filter(Boolean);

                return (
                  <SwipeRow
                    key={dish.id}
                    open={swipedId === dish.id}
                    onOpenChange={(o) => setSwipedId(o ? dish.id : null)}
                    disabled={selecting}
                    onDelete={() => {
                      haptic(12);
                      removeOne(dish.id);
                      setSwipedId(null);
                      toast(`已移除 · ${dish.name}`);
                    }}
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      aria-label={dish.name}
                      aria-pressed={selecting ? on : undefined}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " "))
                          return;
                        e.preventDefault();
                        e.currentTarget.click();
                      }}
                      onClick={() => {
                        if (selecting) {
                          haptic(6);
                          setPicked((p) =>
                            p.includes(dish.id)
                              ? p.filter((x) => x !== dish.id)
                              : [...p, dish.id],
                          );
                        } else if (isCustom) {
                          openCustom(dish.id);
                        } else {
                          openSheet(dish.id);
                        }
                      }}
                      className={cn(
                        "flex items-center gap-3 rounded-card border bg-card p-2.5 transition",
                        on ? "border-accent/40 bg-accent-soft/40" : "border-line",
                      )}
                    >
                      {selecting && (
                        <span
                          className={cn(
                            "grid size-[18px] shrink-0 place-items-center rounded-full border",
                            on ? "border-accent bg-accent text-white" : "border-line-2",
                          )}
                        >
                          {on && <Check size={11} weight="bold" />}
                        </span>
                      )}
                      <DishThumb dish={dish} className="size-[46px] shrink-0 rounded-lg" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <h3 className="truncate font-display text-[15px] tracking-wide text-ink">
                            {dish.name}
                          </h3>
                          {isCustom && (
                            <span className="shrink-0 rounded bg-paper-2 px-1.5 py-0.5 text-[9.5px] text-ink-3">
                              改规格
                            </span>
                          )}
                        </div>
                        {customSummary.length > 0 && (
                          <p className="mt-0.5 line-clamp-1 text-[10.5px] leading-tight text-accent">
                            {customSummary.join(" · ")}
                          </p>
                        )}
                        {item.addedBy && (
                          <p className="mt-0.5 flex items-center gap-1 text-[10.5px] text-ink-3">
                            <Avatar name={formatPersonName(item.addedBy)} />
                            <span className="truncate">{formatPersonName(item.addedBy)} 点的</span>
                          </p>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setNoteFor(noteFor === dish.id ? null : dish.id);
                          }}
                          className="mt-1 text-left text-[11px] font-medium text-chili active:opacity-70"
                        >
                          {dishNotes[dish.id] ? `备注：${dishNotes[dish.id]}` : "＋ 口味备注"}
                        </button>
                        {noteFor === dish.id && (
                          <span className="mt-1.5 block" onClick={(e) => e.stopPropagation()}>
                            <span className="flex flex-wrap gap-1">
                              {TASTE_TAGS.map((t) => (
                                <button
                                  key={t}
                                  type="button"
                                  onClick={() =>
                                    setDishNote(dish.id, toggleTagText(dishNotes[dish.id] ?? "", t))
                                  }
                                  className={cn(
                                    "rounded-full px-2.5 py-1 text-[11px] active:scale-95",
                                    activeTags.includes(t)
                                      ? "bg-chili font-medium text-white"
                                      : "border border-line bg-paper text-ink-2",
                                  )}
                                >
                                  {t}
                                </button>
                              ))}
                            </span>
                            <input
                              value={dishNotes[dish.id] ?? ""}
                              onChange={(e) => setDishNote(dish.id, e.target.value)}
                              placeholder="自由输入口味备注，如多放醋、不要香菜"
                              className="mt-1.5 w-full rounded-full border border-line bg-paper px-3 py-1.5 text-[12px] text-ink outline-none placeholder:text-ink-3"
                            />
                          </span>
                        )}
                      </div>
                      {selecting ? (
                        <span className="text-[12px] text-ink-3 tabular-nums">×{item.qty}</span>
                      ) : (
                        <AddButton dish={dish} confirmRemove />
                      )}
                    </div>
                  </SwipeRow>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      {/* 整单备注 */}
      <div className="mt-5 pb-36">
        <label className="block text-[12px] text-ink-3">整单备注</label>
        <input
          value={mealNote}
          onChange={(e) => setMealNote(e.target.value)}
          placeholder="如今晚晚点吃、配米饭"
          className="mt-1.5 w-full rounded-full border border-line bg-card px-4 py-2.5 text-[13px] text-ink outline-none placeholder:text-ink-3"
        />
      </div>

      {/* 底部操作条：仅「继续点菜 / 确认下单」两个按钮，不放提醒按钮和解释文字 */}
      <div
        className="fixed inset-x-0 bottom-[58px] z-30 mx-auto max-w-[520px] border-t border-line bg-paper/92 px-4 py-3 backdrop-blur-lg"
        style={{ marginBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        {selecting ? (
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() =>
                setPicked(picked.length === rows.length ? [] : rows.map((r) => r.dish.id))
              }
              className="flex h-12 shrink-0 items-center justify-center rounded-full border border-line bg-card px-4 text-[13px] text-ink-2 transition active:scale-[0.97]"
            >
              {picked.length === rows.length ? "取消全选" : "全选"}
            </button>
            <button
              type="button"
              disabled={picked.length === 0}
              onClick={() => {
                const names = picked
                  .map((id) => rows.find((r) => r.dish.id === id)?.dish.name)
                  .filter(Boolean)
                  .join("、");
                confirm({
                  title: `删除选中的 ${picked.length} 道菜？`,
                  desc: names.length > 40 ? `${names.slice(0, 40)}…` : names,
                  confirmText: "删除",
                  danger: true,
                  onConfirm: () => {
                    removeMany(picked);
                    toast(`已删除 ${picked.length} 道`);
                    setPicked([]);
                    setSelecting(false);
                  },
                });
              }}
              className="flex h-12 flex-1 items-center justify-center gap-1.5 rounded-full border border-chili/25 bg-card text-[13px] text-chili transition active:scale-[0.97] disabled:opacity-40"
            >
              <Trash size={14} weight="regular" />
              删除 {picked.length > 0 && <span className="tabular-nums">{picked.length}</span>}
            </button>
            <button
              type="button"
              disabled={picked.length === 0}
              onClick={openOrderConfirm}
              className="flex h-12 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-accent text-[13px] text-white transition active:scale-[0.97] disabled:opacity-40"
            >
              下单所选 {picked.length > 0 && <span className="tabular-nums">{picked.length}</span>}
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                haptic(6);
                setActiveTab("menu");
              }}
              className="flex h-12 flex-1 items-center justify-center gap-1.5 rounded-full border border-line bg-card text-[13.5px] text-ink transition active:scale-[0.97]"
            >
              <BookOpen size={16} />
              继续点菜
            </button>
            <button
              type="button"
              onClick={openOrderConfirm}
              className={cn(
                "flex h-12 flex-[1.4] items-center justify-center gap-1.5 rounded-full text-[14px] font-medium transition active:scale-[0.97]",
                iAmCook
                  ? "border border-line bg-paper-2 text-ink-3"
                  : "bg-accent text-white",
              )}
            >
              <CookingPot size={17} weight="regular" />
              {iAmCook ? `等 ${eater.name} 下单` : "确认下单"}
            </button>
          </div>
        )}
      </div>

      <OrderConfirmSheet
        key={orderSelection.seq}
        dishIds={orderSelection.dishIds}
        open={orderSheetOpen}
        onOpenChange={setOrderSheetOpen}
        onPlaced={(order) => {
          setPicked([]);
          setSelecting(false);
          setLastOrder(order);
        }}
      />
    </div>
  );
}
