"use client";

import { useEffect, useMemo, useState } from "react";
import { useDuo } from "./duo-store";
import { isMealOver } from "./meal-time";
import type { Meal } from "./protocol";
import { useCart } from "./store";

/** 每分钟刷新一次的当前时间，用来让「过了饭点」的订单按时挪走 */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    const onVisible = () => document.visibilityState === "visible" && setNow(Date.now());
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return now;
}

/**
 * 快照里的订单（就餐日期 >= 今天）按状态拆组：
 * - upcoming：还没到饭点结束，显示在备菜页、算进买菜清单
 * - finishedToday：今天已经过了饭点的
 * - reviewableToday：今天已过饭点 或 整餐全部已出餐的（订单页立即可评价、进排行榜）
 */
export function useMealsSplit(): {
  upcoming: Meal[];
  finishedToday: Meal[];
  reviewableToday: Meal[];
} {
  const meals = useCart((s) => s.meals);
  const today = useCart((s) => s.today);
  const cookMarks = useDuo((s) => s.cookMarks);
  const now = useMinuteClock();
  return useMemo(() => {
    const upcoming: Meal[] = [];
    const finishedToday: Meal[] = [];
    const reviewableToday: Meal[] = [];
    for (const m of meals) {
      const over = isMealOver(m.mealDate, m.slot, now, today);
      const allServed =
        m.items.length > 0 &&
        m.items.every((it) => cookMarks[`${m.id}:${it.dishId}`]?.status === "served");
      if (over) {
        finishedToday.push(m);
        reviewableToday.push(m);
      } else {
        upcoming.push(m);
        if (allServed) reviewableToday.push(m);
      }
    }
    finishedToday.sort((a, b) => b.slot - a.slot);
    reviewableToday.sort((a, b) =>
      a.mealDate === b.mealDate ? b.slot - a.slot : a.mealDate > b.mealDate ? -1 : 1,
    );
    return { upcoming, finishedToday, reviewableToday };
  }, [meals, today, now, cookMarks]);
}
