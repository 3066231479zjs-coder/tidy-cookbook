"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CaretDown, MagnifyingGlass, Plus, Trophy, X } from "@phosphor-icons/react";
import { categories, dishes, getDish, sections } from "@/data/dishes";
import type { Dish, SubId } from "@/data/types";
import { useDuo } from "@/lib/duo-store";
import { glideScroll, windowScroller } from "@/lib/glide-scroll";
import { catIcon } from "@/lib/icons";
import {
  hasImage,
  preloadPriorityImages,
  scheduleIdlePreload,
} from "@/lib/images";
import { useDishRatings } from "@/lib/dish-rating-store";
import { searchDishes } from "@/lib/search";
import { useCart } from "@/lib/store";
import { useTabs } from "@/lib/tab-store";
import { catTheme } from "@/lib/theme";
import { useLeaderboard } from "@/lib/ui-store";
import { cn, haptic } from "@/lib/utils";
import { DishCard } from "./dish-card";
import { DishEditor } from "./duo-dish-editor";

export function MenuView() {
  const [q, setQ] = useState("");
  const [openCat, setOpenCat] = useState<string | null>(categories[0].id);
  const [adding, setAdding] = useState(false);

  const customDishes = useDuo((s) => s.customDishes);
  const hiddenDishIds = useDuo((s) => s.hiddenDishIds);
  const deletedDishIds = useDuo((s) => s.deletedDishIds);
  const setDishHidden = useDuo((s) => s.setDishHidden);
  const openBoard = useLeaderboard((s) => s.show);
  const activeTab = useTabs((s) => s.activeTab);

  // 双人版菜品合并：内置 + 自定义/编辑覆盖 - 下架 - 删除
  const dishMap = useMemo(() => {
    const map = new Map<string, Dish>(dishes.map((d) => [d.id, d]));
    for (const d of customDishes) map.set(d.id, d);
    return map;
  }, [customDishes]);

  const allDishes = useMemo(
    () =>
      [...dishMap.values()].filter(
        (d) => !hiddenDishIds.includes(d.id) && !deletedDishIds.includes(d.id),
      ),
    [dishMap, hiddenDishIds, deletedDishIds],
  );

  const hiddenDishes = useMemo(
    () =>
      [...dishMap.values()].filter(
        (d) => hiddenDishIds.includes(d.id) && !deletedDishIds.includes(d.id),
      ),
    [dishMap, hiddenDishIds, deletedDishIds],
  );

  const liveSections = useMemo(
    () =>
      sections
        .map((s) => ({ ...s, dishes: allDishes.filter((d) => d.sub === s.key) }))
        .filter((s) => s.dishes.length > 0),
    [allDishes],
  );

  const [active, setActive] = useState<SubId>((liveSections[0]?.key ?? sections[0].key) as SubId);
  const searching = q.trim().length > 0;

  const headerRef = useRef<HTMLDivElement>(null);
  const lockRef = useRef<{ y: number; until: number } | null>(null);
  const glideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const manualCollapseRef = useRef(false);

  const cartItems = useCart((s) => s.items);
  const { pickedBySub, pickedByCat } = useMemo(() => {
    const bySub = new Map<SubId, number>();
    const byCat = new Map<string, number>();
    for (const it of cartItems) {
      const d = dishMap.get(it.dishId) ?? getDish(it.dishId);
      if (!d) continue;
      bySub.set(d.sub, (bySub.get(d.sub) ?? 0) + 1);
      byCat.set(d.category, (byCat.get(d.category) ?? 0) + 1);
    }
    return { pickedBySub: bySub, pickedByCat: byCat };
  }, [cartItems, dishMap]);

  const refreshRatings = useDishRatings((s) => s.refresh);
  useEffect(() => {
    void refreshRatings();
  }, [refreshRatings]);

  const results = useMemo(
    () => (searching ? searchDishes(allDishes, q) : []),
    [q, searching, allDishes],
  );

  const headerH = () => headerRef.current?.offsetHeight ?? 0;

  const sectionY = useCallback((key: string) => {
    const el = document.getElementById(`sec-${key}`);
    if (!el) return null;
    const maxY = document.documentElement.scrollHeight - window.innerHeight;
    const y = el.getBoundingClientRect().top + window.scrollY - headerH();
    return Math.max(0, Math.min(y, maxY));
  }, []);

  const cancelGlide = useCallback(() => {
    if (glideTimer.current) clearTimeout(glideTimer.current);
    glideTimer.current = null;
    lockRef.current = null;
  }, []);

  // 滚动联动：仅在菜单 Tab 可见时高亮当前小类，并自动只展开当前所属的一级分类
  useEffect(() => {
    if (activeTab !== "menu" || searching || liveSections.length === 0) return;
    let rafId = 0;
    const onScroll = () => {
      if (!headerRef.current || headerRef.current.offsetParent === null) return;
      const lock = lockRef.current;
      if (lock) {
        if (Math.abs(window.scrollY - lock.y) > 2 && Date.now() < lock.until) return;
        lockRef.current = null;
      }
      let nextKey = liveSections[0].key;
      const scrollable = document.documentElement.scrollHeight > window.innerHeight + 20;
      if (
        scrollable &&
        window.scrollY > 4 &&
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4
      ) {
        nextKey = liveSections[liveSections.length - 1].key;
      } else {
        const line = headerH() + 8;
        for (const s of liveSections) {
          const el = document.getElementById(`sec-${s.key}`);
          if (el && el.getBoundingClientRect().top <= line) nextKey = s.key;
        }
      }
      setActive((prev) => {
        if (prev !== nextKey) {
          manualCollapseRef.current = false;
          const ownerCat = liveSections.find((s) => s.key === nextKey)?.category;
          if (ownerCat) setOpenCat(ownerCat);
        }
        return nextKey as SubId;
      });
    };
    rafId = requestAnimationFrame(() => {
      rafId = requestAnimationFrame(onScroll);
    });
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("touchstart", cancelGlide, { passive: true });
    window.addEventListener("wheel", cancelGlide, { passive: true });
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("touchstart", cancelGlide);
      window.removeEventListener("wheel", cancelGlide);
    };
  }, [activeTab, searching, cancelGlide, liveSections]);

  useEffect(() => cancelGlide, [cancelGlide]);

  const glideTo = useCallback(
    (key: string) => {
      const y = sectionY(key);
      if (y === null) return false;
      cancelGlide();
      glideTimer.current = glideScroll(windowScroller, y, () => sectionY(key), (top) => {
        lockRef.current = { y: top, until: Date.now() + 1000 };
      });
      return true;
    },
    [sectionY, cancelGlide],
  );

  const jump = useCallback(
    (key: SubId) => {
      haptic(8);
      manualCollapseRef.current = false;
      setActive(key);

      const sec = liveSections.find((s) => s.key === key);
      if (sec) {
        setOpenCat(sec.category);
        preloadPriorityImages(
          sec.dishes.filter((d) => hasImage(d.id)).map((d) => d.image),
          6,
        );
      }

      if (glideTo(key)) return;
      setQ("");
      requestAnimationFrame(() => requestAnimationFrame(() => glideTo(key)));
    },
    [glideTo, liveSections],
  );

  useEffect(() => {
    if (searching) return;
    const i = liveSections.findIndex((s) => s.key === active);
    const next = liveSections[i + 1];
    if (i < 0 || !next) return;
    scheduleIdlePreload(
      next.dishes.filter((d) => hasImage(d.id)).map((d) => d.image),
      2,
    );
  }, [active, searching, liveSections]);

  return (
    <div className="relative">
      <div className="flex items-start">
        {/* ── 左侧竖向可折叠分类目录 ───────────────── */}
        <aside
          className={cn(
            "no-scrollbar sticky top-0 z-20 w-[68px] shrink-0 overflow-y-auto border-r border-line bg-paper-2/40",
            "h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))]",
          )}
        >
          <div className="flex flex-col py-2">
            {categories.map((c) => {
              const t = catTheme[c.id];
              const Icon = catIcon[c.id];
              const visibleSubs = c.subs.filter((s) =>
                liveSections.some((ls) => ls.key === s.id),
              );
              if (visibleSubs.length === 0) return null;
              const isOpen = openCat === c.id;
              const catPicked = pickedByCat.get(c.id) ?? 0;

              return (
                <div key={c.id} className="mb-1">
                  {/* 一级分类：点击展开子类并定位右侧列表；折叠时显示已点数量 */}
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => {
                      haptic(6);
                      if (isOpen) {
                        manualCollapseRef.current = true;
                        setOpenCat(null);
                      } else {
                        manualCollapseRef.current = false;
                        setOpenCat(c.id);
                        if (visibleSubs[0]) jump(visibleSubs[0].id);
                      }
                    }}
                    className="relative flex w-full items-center justify-center gap-0.5 px-1 pt-2.5 pb-1.5 whitespace-nowrap active:opacity-60"
                  >
                    <Icon size={11} weight="fill" color={t.hex} style={{ opacity: 0.7 }} />
                    <span className="text-[10.5px] font-medium tracking-[0.06em] text-ink-2">
                      {c.name}
                    </span>
                    <CaretDown
                      size={9}
                      className={cn("text-ink-3 transition-transform", isOpen && "rotate-180")}
                    />
                    {!isOpen && catPicked > 0 && (
                      <span
                        aria-label={`${c.name}已点 ${catPicked} 样`}
                        className="absolute top-1 right-0.5 grid min-w-[14px] place-items-center rounded-full bg-accent px-0.5 text-[9px] leading-[14px] font-medium text-white tabular-nums"
                      >
                        {catPicked}
                      </span>
                    )}
                  </button>

                  {isOpen &&
                    visibleSubs.map((s) => {
                      const on = active === s.id && !searching;
                      const picked = pickedBySub.get(s.id) ?? 0;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => jump(s.id)}
                          className="relative flex h-9 w-full items-center justify-center"
                        >
                          <span
                            className={cn(
                              "absolute inset-x-1.5 inset-y-0.5 rounded-lg transition-all duration-200",
                              on
                                ? "scale-100 bg-card opacity-100 shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                                : "pointer-events-none scale-95 opacity-0",
                            )}
                          />
                          <span
                            className={cn(
                              "relative text-[12px] leading-none whitespace-nowrap transition-colors duration-200",
                              on ? "font-medium" : "text-ink-3",
                            )}
                            style={on ? { color: t.hex } : undefined}
                          >
                            {s.name}
                          </span>
                          {picked > 0 && (
                            <span
                              aria-label={`已点 ${picked} 样`}
                              className="absolute top-0.5 right-1 grid size-[14px] place-items-center rounded-full bg-accent text-[9px] leading-none font-medium text-white tabular-nums"
                            >
                              {picked}
                            </span>
                          )}
                        </button>
                      );
                    })}
                </div>
              );
            })}
          </div>
        </aside>

        {/* ── 右侧列表 ───────────────────────── */}
        <div className="min-w-0 flex-1">
          <div
            ref={headerRef}
            className="sticky top-0 z-10 bg-paper/90 px-3 pt-2.5 pb-2.5 backdrop-blur-lg hairline-b"
          >
            {/* 搜索框 + 排行榜入口 */}
            <div className="flex items-center gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-line bg-card px-3 py-2">
                <MagnifyingGlass size={15} className="shrink-0 text-ink-3" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="搜菜名、首字母、食材"
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3"
                />
                {q && (
                  <button type="button" onClick={() => setQ("")} aria-label="清空">
                    <X size={14} className="text-ink-3" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  haptic(6);
                  openBoard();
                }}
                aria-label="排行榜"
                className="flex shrink-0 items-center gap-1 rounded-full border border-line bg-card px-3 py-2 text-[12px] font-medium text-ink-2 transition active:scale-95"
              >
                <Trophy size={14} className="text-caramel" />
                <span>榜单</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                haptic(6);
                setAdding(true);
              }}
              className="mt-2 flex w-full items-center justify-center gap-1 rounded-full border border-dashed border-accent/55 bg-accent-soft/25 py-2 text-[12.5px] font-medium text-accent transition active:scale-[0.98]"
            >
              <Plus size={14} weight="bold" /> 新增菜品
            </button>
          </div>

          {searching ? (
            <div className="px-3 pt-3 pb-8">
              <p className="mb-2.5 text-[11px] text-ink-3">
                找到 <span className="tabular-nums text-ink">{results.length}</span> 道
              </p>
              <div className="space-y-2">
                {results.map((d, index) => (
                  <DishCard key={d.id} dish={d} priority={index < 6} />
                ))}
              </div>
              {results.length === 0 && (
                <p className="py-16 text-center font-display text-[15px] text-ink-3">
                  没有这道菜
                </p>
              )}
            </div>
          ) : (
            <div className="px-3 pb-[50vh]">
              {liveSections.map((s) => (
                <section key={s.key} id={`sec-${s.key}`} className="pt-3.5">
                  <div className="mb-2.5 flex items-baseline gap-2">
                    <h2 className="font-display text-[15px] tracking-[0.2em] text-ink">
                      {s.subName}
                    </h2>
                    <span
                      className="text-[10px] tabular-nums"
                      style={{ color: catTheme[s.category].hex, opacity: 0.7 }}
                    >
                      {s.dishes.length}
                    </span>
                    <span className="h-px flex-1 bg-line" />
                  </div>
                  <div className="space-y-2">
                    {s.dishes.map((d, index) => (
                      <DishCard
                        key={d.id}
                        dish={d}
                        priority={s.key === active && index < 6}
                      />
                    ))}
                  </div>
                </section>
              ))}
              {hiddenDishes.length > 0 && (
                <div className="pt-6">
                  <p className="mb-2 text-[11px] tracking-[0.2em] text-ink-3">
                    已下架 {hiddenDishes.length}
                  </p>
                  <div className="space-y-2">
                    {hiddenDishes.map((d) => (
                      <div
                        key={d.id}
                        className="flex items-center gap-2 rounded-card border border-line bg-card px-3 py-2.5 opacity-75"
                      >
                        <span className="min-w-0 flex-1 truncate text-[13.5px] text-ink-2">
                          {d.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => setDishHidden(d.id, false)}
                          className="shrink-0 rounded-full bg-accent px-3 py-1 text-[11.5px] font-medium text-white active:scale-95"
                        >
                          恢复上架
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {adding && <DishEditor dish={null} onClose={() => setAdding(false)} />}
    </div>
  );
}
