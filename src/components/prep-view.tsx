"use client";

import { useMemo, useState } from "react";
import { CookingPot, type Icon } from "@phosphor-icons/react";
import { motion, useMotionValueEvent, useTransform } from "motion/react";
import { useDuo } from "@/lib/duo-store";
import { catIcon, prepTabIcon } from "@/lib/icons";
import { dayLabel, shortDate } from "@/lib/meal-time";
import { deleteMeal } from "@/lib/meal-actions";
import { usePrepUi, type PrepSeg } from "@/lib/prep-store";
import type { Meal } from "@/lib/protocol";
import { useCart } from "@/lib/store";
import { catTheme } from "@/lib/theme";
import { useMealsSplit } from "@/lib/use-meals";
import { useTabs } from "@/lib/tab-store";
import { ui } from "@/lib/ui";
import { cn, haptic } from "@/lib/utils";
import { MealTicket } from "./meal-ticket";
import { ShoppingList, useShoppingData } from "./shopping-list";
import { SwipePanels, usePager, type Pager } from "./swipe-panels";
import { DuoCookBoard } from "./duo-cook";
import { DuoInventory } from "./duo-inventory";

/** 日期胶囊里「全部」的值 */
const ALL = "all";

const SEGS: PrepSeg[] = ["dishes", "shop", "stock"];

/**
 * 备菜页：顶部始终提供三段切换（待做 / 买菜清单 / 库存），默认进「待做」。
 * 无论有没有待做订单，库存都收在「库存」分段里，不直接铺在待做页面下方。
 */
export function PrepView() {
  const { upcoming: meals } = useMealsSplit();
  const today = useCart((s) => s.today);
  const seg = usePrepUi((s) => s.seg);
  const setSeg = usePrepUi((s) => s.setSeg);
  const inventoryCount = useDuo((s) => s.inventory.length);
  const [picked, setPicked] = useState<string | null>(null);

  const index = Math.max(0, SEGS.indexOf(seg));
  const pager = usePager(index);

  const sorted = useMemo(
    () =>
      [...meals].sort((a, b) =>
        a.mealDate === b.mealDate ? a.slot - b.slot : a.mealDate < b.mealDate ? -1 : 1,
      ),
    [meals],
  );
  const days = useMemo(() => [...new Set(sorted.map((m) => m.mealDate))], [sorted]);

  const day = picked === ALL ? ALL : picked && days.includes(picked) ? picked : (days[0] ?? ALL);
  const shown = useMemo(
    () => (day === ALL ? sorted : sorted.filter((m) => m.mealDate === day)),
    [sorted, day],
  );

  const shop = useShoppingData(shown);
  const dishCount = shown.reduce((n, m) => n + m.items.length, 0);
  const label = (d: string) => dayLabel(d, today) ?? shortDate(d, today);

  const pick = (i: number) => {
    if (i === index) return;
    haptic(6);
    pager.snapTo(i);
    setSeg(SEGS[i]);
  };

  return (
    <div className="flex min-h-[calc(100dvh-3.5rem-2.35rem-env(safe-area-inset-bottom))] flex-col">
      <header className="px-4 pt-3 pb-1">
        <h1 className="font-display text-[22px] tracking-wider text-ink">备菜</h1>
        <p className="mt-1 text-[12px] text-ink-3">
          {shown.length > 0 ? (
            <>
              <span className="tabular-nums text-ink-2">{shown.length}</span> 餐 ·{" "}
              <span className="tabular-nums text-ink-2">{dishCount}</span> 道菜
            </>
          ) : (
            "暂无待做订单"
          )}
        </p>
      </header>

      {/* 吸顶：三段切换（待做 / 买菜清单 / 库存）+ 日期筛选 */}
      <div className="sticky top-0 z-20 bg-paper/90 backdrop-blur-lg hairline-b">
        <PrepSegmented
          pager={pager}
          index={index}
          onPick={pick}
          items={[
            {
              text: "待做",
              Icon: prepTabIcon.dishes,
              badge: dishCount > 0 ? String(dishCount) : undefined,
            },
            {
              text: "买菜清单",
              Icon: prepTabIcon.shopping,
              badge: shop.total > 0 ? `${shop.done}/${shop.total}` : undefined,
            },
            {
              text: "库存",
              Icon: prepTabIcon.stock,
              badge: inventoryCount > 0 ? String(inventoryCount) : undefined,
            },
          ]}
        />
        {seg !== "stock" && days.length > 1 && (
          <div
            role="radiogroup"
            aria-label="按天筛选"
            className="no-scrollbar flex gap-2 overflow-x-auto px-4 pt-0.5 pb-2.5"
          >
            {[ALL, ...days].map((d) => {
              const on = d === day;
              return (
                <button
                  key={d}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => {
                    if (on) return;
                    haptic(6);
                    setPicked(d);
                  }}
                  className={cn(ui.chip, on ? ui.chipOn : ui.chipOff)}
                >
                  {d === ALL ? "全部" : label(d)}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <SwipePanels
        className="flex-1"
        pager={pager}
        index={index}
        onIndexChange={(i) => setSeg(SEGS[i])}
        panels={[
          <div key="dishes" className="px-4 pt-3 pb-10">
            {shown.length === 0 ? <Empty /> : <DishGroups meals={shown} />}
          </div>,
          <div key="shop" className="px-4 pt-3 pb-10">
            {shown.length === 0 ? (
              <p className="py-16 text-center text-[13px] text-ink-3">暂无待做订单，无需采购</p>
            ) : (
              <ShoppingList meals={shown} />
            )}
          </div>,
          <div key="stock" className="px-4 pt-3 pb-10">
            <DuoInventory />
          </div>,
        ]}
      />
    </div>
  );
}

/** iOS 分段控件：三段滑块跟手平移 */
function PrepSegmented({
  pager,
  index,
  onPick,
  items,
}: {
  pager: Pager;
  index: number;
  onPick: (i: number) => void;
  items: { text: string; Icon: Icon; badge?: string }[];
}) {
  const [near, setNear] = useState(index);
  useMotionValueEvent(pager.pos, "change", (v) => setNear(Math.max(0, Math.min(2, Math.round(v)))));
  const thumbX = useTransform(pager.pos, (p) => `${p * 100}%`);

  return (
    <div className="px-4 pt-2 pb-2.5">
      <div
        role="tablist"
        aria-label="备菜视图"
        className="relative grid h-9 grid-cols-3 rounded-[10px] bg-paper-2 p-0.5"
      >
        <motion.div
          aria-hidden
          style={{ x: thumbX }}
          className="pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(33.333%-2px)] rounded-lg bg-card shadow-2xs"
        />
        {items.map((it, i) => (
          <button
            key={it.text}
            type="button"
            role="tab"
            aria-selected={i === index}
            onClick={() => onPick(i)}
            className={cn(
              "relative z-10 inline-flex items-center justify-center gap-1 text-[12.5px] whitespace-nowrap transition-colors active:opacity-60",
              i === near ? "font-medium text-ink" : "text-ink-3",
            )}
          >
            <it.Icon size={14} weight={i === near ? "fill" : "regular"} className="shrink-0" />
            <span>{it.text}</span>
            {it.badge && (
              <span className="ml-0.5 font-normal text-[11px] tabular-nums text-ink-3">
                {it.badge}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

/** 待做视图：出餐进度板 + 每餐小票（整餐出完后可直接点评） */
function DishGroups({ meals }: { meals: Meal[] }) {
  const cookMarks = useDuo((s) => s.cookMarks);

  return (
    <div className="flex flex-col gap-3">
      <DuoCookBoard meals={meals} />
      {meals.map((meal) => {
        const allServed =
          meal.items.length > 0 &&
          meal.items.every((it) => cookMarks[`${meal.id}:${it.dishId}`]?.status === "served");
        return (
          <MealTicket
            key={meal.id}
            meal={meal}
            dishFocus="ingredients"
            enableReview={allServed}
            onDelete={async () => (await deleteMeal({ mealId: meal.id, date: meal.mealDate })).ok}
          />
        );
      })}
    </div>
  );
}

const FishIcon = catIcon.seafood;

function Empty() {
  const setActiveTab = useTabs((s) => s.setActiveTab);
  return (
    <div className="flex flex-col items-center justify-center px-8 py-16 text-center">
      <p className="flex items-center gap-1.5 font-display text-[18px] tracking-wider text-ink">
        大厨摸鱼中
        <FishIcon
          size={20}
          weight="fill"
          color={catTheme.seafood.hex}
          style={{ opacity: 0.7 }}
          aria-hidden
        />
      </p>
      <p className="mt-2 text-[12.5px] leading-relaxed text-ink-3">
        快去下单吧，大厨随时火力全开！
      </p>
      <button
        type="button"
        onClick={() => {
          haptic(6);
          setActiveTab("cart");
        }}
        className="mt-6 flex items-center gap-1.5 rounded-full bg-accent px-5 py-2.5 text-[13px] text-white transition active:scale-[0.97]"
      >
        <CookingPot size={15} weight="regular" />
        去下单
      </button>
    </div>
  );
}
