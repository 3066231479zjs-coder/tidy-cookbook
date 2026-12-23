"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type MotionValue,
} from "motion/react";
import { ArrowsClockwise, Check, Plus } from "@phosphor-icons/react";
import { toast } from "sonner";
import { categories, dishes } from "@/data/dishes";
import type { CategoryId, Dish } from "@/data/types";
import { useDuo, useDuoPeople } from "@/lib/duo-store";
import { hasImage, preloadImage } from "@/lib/images";
import { useCart } from "@/lib/store";
import { useDishRatings } from "@/lib/dish-rating-store";
import { catTheme, NON_MEAL, spicyLabel } from "@/lib/theme";
import { useDishSheet } from "@/lib/ui-store";
import { useGuard } from "@/lib/use-guard";
import { cn, haptic } from "@/lib/utils";
import { DishThumb } from "./dish-thumb";
import { RatingBadge } from "./rating-badge";

type Filter = "all" | CategoryId;

const FILTERS: { id: Filter; name: string }[] = [
  { id: "all", name: "全部" },
  ...categories.map((c) => ({ id: c.id as Filter, name: c.name })),
];

type CardItem = { id: string; seq: number; dish: Dish };

/** 底部给后两张卡下沉露边预留的空间（两层 × 12px = 24px） */
const PEEK_STEP = 12;
const PEEK_RESERVE = PEEK_STEP * 2 + 4;
const FULL_DRAG = 135;
const HINT_KEY = "tc-swipe-hint";

function buildPool(
  f: Filter,
  customDishes: Dish[],
  hiddenDishIds: string[],
  deletedDishIds: string[],
): Dish[] {
  const map = new Map<string, Dish>(dishes.map((d) => [d.id, d]));
  for (const d of customDishes) map.set(d.id, d);
  const all = [...map.values()].filter(
    (d) => !hiddenDishIds.includes(d.id) && !deletedDishIds.includes(d.id),
  );
  return f === "all"
    ? all.filter((d) => !NON_MEAL.has(d.category))
    : all.filter((d) => d.category === f);
}

function pickRandomDishes(pool: Dish[], count: number): Dish[] {
  if (pool.length === 0) return [];
  const shuffled = [...pool].sort(() => 0.5 - Math.random());
  return shuffled.slice(0, Math.min(count, pool.length));
}

/** 一张菜品卡的正面：大图自适应剩余高度 + 菜名 / 描述 / 评分 · 销量 · 辣度 */
function DishFace({ dish, priority }: { dish: Dish; priority: boolean }) {
  const t = catTheme[dish.category];
  const count = useCart((s) => s.stats[dish.id] || 0);
  const main = dish.ingredients
    .find((g) => g.group === "主料")
    ?.items.slice(0, 4)
    .map((i) => i.name);

  return (
    <>
      <div className="relative min-h-[110px] w-full flex-1 overflow-hidden bg-paper-2">
        <DishThumb
          dish={dish}
          className="size-full"
          sizes="(max-width:520px) 100vw, 520px"
          priority={priority}
          variant="lg"
        />
      </div>
      <div className="shrink-0 px-4 pt-3.5 pb-3.5">
        <div className="flex items-start justify-between gap-2">
          <h2 className="truncate font-display text-[21px] leading-tight tracking-wider text-ink">
            {dish.name}
          </h2>
          <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10.5px]", t.bg, t.text)}>
            {dish.tags[0] ?? "家常"}
          </span>
        </div>
        <p className="mt-1.5 line-clamp-2 min-h-[38px] text-[12.5px] leading-relaxed text-ink-2">
          {dish.desc || "家常好味，点击查看详细做法"}
        </p>
        {main && main.length > 0 && (
          <p className="mt-1.5 hidden truncate text-[11.5px] text-ink-3 [@media(min-height:760px)]:block">
            主料 · {main.join("、")}
          </p>
        )}
        <div className="mt-2.5 flex items-center gap-2 text-[11px] text-ink-3">
          <RatingBadge dishId={dish.id} />
          {count > 0 && (
            <span className="rounded-full bg-caramel-soft px-2 py-0.5 text-[10px] font-medium text-caramel tabular-nums">
              已售 {count}
            </span>
          )}
          {!NON_MEAL.has(dish.category) && <span>{spicyLabel[dish.spicy]}</span>}
          <span className="ml-auto">查看详情 →</span>
        </div>
      </div>
    </>
  );
}

const EXIT_VARIANTS = {
  exit: (custom: { dir: number; reduced: boolean }) =>
    custom.reduced
      ? { opacity: 0, transition: { duration: 0.16 } }
      : {
          x: custom.dir * 380,
          rotate: custom.dir * 16,
          rotateY: custom.dir * -42,
          opacity: 0,
          transition: { duration: 0.3, ease: [0.32, 0.72, 0, 1] as const },
        },
};

function StackedCard({
  card,
  index,
  pos,
  exitDir,
  reduced,
  stampKey,
  onSwipe,
  onDragProgress,
  onDragCancel,
  onOpen,
}: {
  card: CardItem;
  index: number;
  pos: MotionValue<number>;
  exitDir: number;
  reduced: boolean;
  stampKey: number;
  onSwipe: (dir: "left" | "right") => void;
  onDragProgress: (p: number) => void;
  onDragCancel: () => void;
  onOpen: () => void;
}) {
  const isTop = index === 0;
  const isDraggingRef = useRef(false);
  const x = useMotionValue(0);
  const dragRotate = useTransform(x, [-220, 220], reduced ? [0, 0] : [-12, 12]);
  const dragRotateY = useTransform(x, [-220, 220], reduced ? [0, 0] : [20, -20]);
  const hintRef = useRef<ReturnType<typeof animate> | null>(null);

  const depth = useTransform(pos, (v) => Math.max(0, card.seq - v));
  const scale = useTransform(depth, [0, 1, 2, 3], [1, 0.94, 0.88, 0.82]);
  // 后两张向下沉并缩小，露出底边两层景深；拖走顶牌时后牌随拖拽进度实时放大上浮变清晰
  const y = useTransform(depth, [0, 1, 2, 3], [0, PEEK_STEP, PEEK_STEP * 2, PEEK_STEP * 3]);
  const tint = useTransform(depth, [0, 1, 2], [0, 0.28, 0.56]);
  const blur = useTransform(
    depth,
    [0, 1, 2],
    reduced ? ["blur(0px)", "blur(0px)", "blur(0px)"] : ["blur(0px)", "blur(1.2px)", "blur(2.5px)"],
  );
  const appear = useTransform(depth, [2, 3], [1, 0]);

  useEffect(() => {
    if (!isTop || reduced) return;
    try {
      if (localStorage.getItem(HINT_KEY)) return;
      localStorage.setItem(HINT_KEY, "1");
    } catch {
      return;
    }
    hintRef.current = animate(x, [0, -20, 14, 0], { duration: 1.0, delay: 0.9, ease: "easeInOut" });
    return () => hintRef.current?.stop();
  }, [isTop, x, reduced]);

  return (
    <motion.div
      initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.84 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: reduced ? 0.14 : 0.24 }}
      custom={{ dir: exitDir, reduced }}
      variants={EXIT_VARIANTS}
      exit="exit"
      drag={isTop ? "x" : false}
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.78}
      onDragStart={() => {
        hintRef.current?.stop();
        isDraggingRef.current = true;
      }}
      onDrag={(_, info) => onDragProgress(Math.min(1, Math.abs(info.offset.x) / FULL_DRAG))}
      onDragEnd={(_, info) => {
        setTimeout(() => {
          isDraggingRef.current = false;
        }, 60);
        const swipeThreshold = 72;
        const velocityThreshold = 340;
        if (info.offset.x > swipeThreshold || info.velocity.x > velocityThreshold) {
          onSwipe("right");
        } else if (info.offset.x < -swipeThreshold || info.velocity.x < -velocityThreshold) {
          onSwipe("left");
        } else {
          onDragCancel();
        }
      }}
      onClick={() => {
        if (isDraggingRef.current) return;
        onOpen();
      }}
      className={cn(
        "absolute inset-x-0 top-0 cursor-pointer select-none will-change-transform",
        isTop ? "active:cursor-grabbing" : "pointer-events-none",
      )}
      style={{
        bottom: PEEK_RESERVE,
        x,
        rotate: isTop ? dragRotate : 0,
        rotateY: isTop ? dragRotateY : 0,
        transformPerspective: 960,
        transformOrigin: "50% 60%",
        // 在 stageRef 的 isolate 层叠上下文内部排序，绝不会盖到外面的底部按钮或导航栏
        zIndex: 10000 - card.seq,
        touchAction: "pan-y",
        overscrollBehaviorX: "none",
      }}
    >
      <motion.div
        style={{
          scale,
          y,
          opacity: appear,
          filter: blur,
          transformOrigin: "50% 100%",
        }}
        className={cn(
          "relative flex h-full flex-col overflow-hidden rounded-2xl border bg-card text-left",
          isTop
            ? "border-line shadow-[0_10px_26px_-10px_rgba(0,0,0,0.16)]"
            : "border-line-2 shadow-[0_6px_14px_-8px_rgba(0,0,0,0.12)]",
        )}
      >
        <DishFace dish={card.dish} priority={isTop} />
        <motion.span
          aria-hidden
          style={{ opacity: tint }}
          className="pointer-events-none absolute inset-0 bg-paper-2"
        />

        {/* 加入点菜单盖章确认动效 */}
        <AnimatePresence>
          {isTop && stampKey > 0 && (
            <motion.div
              key={stampKey}
              initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 1.9, rotate: -18 }}
              animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1, rotate: -12 }}
              exit={{ opacity: 0, scale: reduced ? 1 : 0.92 }}
              transition={
                reduced
                  ? { duration: 0.14 }
                  : { type: "spring", stiffness: 520, damping: 24, mass: 0.7 }
              }
              className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-paper/10"
            >
              <div className="flex flex-col items-center justify-center rounded-full border-[3px] border-accent bg-card/92 px-6 py-4 shadow-[0_10px_28px_rgba(46,99,73,0.22)] ring-2 ring-accent/25 ring-offset-2 ring-offset-card/60">
                <Check size={24} weight="bold" className="text-accent" />
                <span className="mt-0.5 font-display text-[17px] font-semibold tracking-[0.22em] text-accent">
                  已加入
                </span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
}

export function DrawView() {
  const reduced = !!useReducedMotion();
  const [filter, setFilter] = useState<Filter>("all");
  const [exitDir, setExitDir] = useState<number>(1);
  const [stampKey, setStampKey] = useState(0);
  const stampTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const historyRef = useRef<string[]>([]);
  const idSeqRef = useRef(1);
  const isAnimatingRef = useRef(false);

  const customDishes = useDuo((s) => s.customDishes);
  const hiddenDishIds = useDuo((s) => s.hiddenDishIds);
  const deletedDishIds = useDuo((s) => s.deletedDishIds);
  const { iAmCook, eater } = useDuoPeople();

  const add = useCart((s) => s.add);
  const openSheet = useDishSheet((s) => s.open);

  const refreshRatings = useDishRatings((s) => s.refresh);
  useEffect(() => {
    void refreshRatings();
  }, [refreshRatings]);

  const pool = useMemo(
    () => buildPool(filter, customDishes, hiddenDishIds, deletedDishIds),
    [filter, customDishes, hiddenDishIds, deletedDishIds],
  );

  const pickNextDish = useCallback(
    (customPool?: Dish[]) => {
      const p = customPool ?? pool;
      if (p.length === 0) return null;
      const recent = historyRef.current.slice(-Math.min(10, Math.max(1, p.length - 1)));
      const candidates = p.filter((d) => !recent.includes(d.id));
      const from = candidates.length > 0 ? candidates : p;
      const next = from[Math.floor(Math.random() * from.length)];
      historyRef.current.push(next.id);
      if (hasImage(next.id)) void preloadImage(next.image);
      return next;
    },
    [pool],
  );

  const [cards, setCards] = useState<CardItem[]>(() => {
    const { customDishes: cd, hiddenDishIds: hd, deletedDishIds: dd } = useDuo.getState();
    const initialPool = buildPool("all", cd, hd, dd);
    const picked = pickRandomDishes(initialPool, 3);
    for (const d of picked) {
      if (hasImage(d.id)) void preloadImage(d.image);
    }
    return picked.map((d, i) => ({ id: `init-${d.id}-${i + 1}`, seq: i, dish: d }));
  });

  const nextSeqRef = useRef(3);
  const pos = useMotionValue(0);
  const posAnim = useRef<ReturnType<typeof animate> | null>(null);
  const topSeq = cards[0]?.seq ?? 0;

  // 菜品被编辑 / 下架 / 删除后，立刻同步刷新卡堆里的内容
  useEffect(() => {
    const byId = new Map(pool.map((d) => [d.id, d]));
    setCards((prev) => {
      let changed = false;
      const updated = prev
        .map((c) => {
          const fresh = byId.get(c.dish.id);
          if (!fresh) {
            changed = true;
            return null;
          }
          if (fresh !== c.dish) {
            changed = true;
            return { ...c, dish: fresh };
          }
          return c;
        })
        .filter((c): c is CardItem => c !== null);

      while (updated.length < Math.min(3, pool.length)) {
        const used = new Set(updated.map((c) => c.dish.id));
        const candidate = pool.find((d) => !used.has(d.id)) ?? pool[0];
        if (!candidate) break;
        changed = true;
        updated.push({
          id: `sync-${candidate.id}-${idSeqRef.current++}`,
          seq: nextSeqRef.current++,
          dish: candidate,
        });
      }
      return changed ? updated : prev;
    });
  }, [pool]);

  useEffect(() => {
    posAnim.current?.stop();
    if (reduced || Math.abs(pos.get() - topSeq) > 1.5) {
      pos.set(topSeq);
      return;
    }
    posAnim.current = animate(pos, topSeq, {
      type: "spring",
      stiffness: 380,
      damping: 32,
      mass: 0.8,
    });
    return () => posAnim.current?.stop();
  }, [topSeq, pos, reduced]);

  useEffect(() => {
    return () => {
      if (stampTimerRef.current) clearTimeout(stampTimerRef.current);
    };
  }, []);

  const onDragProgress = useCallback(
    (p: number) => {
      posAnim.current?.stop();
      pos.set(topSeq + p);
    },
    [pos, topSeq],
  );

  const onDragCancel = useCallback(() => {
    posAnim.current?.stop();
    if (reduced) {
      pos.set(topSeq);
      return;
    }
    posAnim.current = animate(pos, topSeq, {
      type: "spring",
      stiffness: 380,
      damping: 32,
      mass: 0.8,
    });
  }, [pos, topSeq, reduced]);

  const handleFilter = (fId: Filter) => {
    if (filter === fId) return;
    haptic(6);
    setFilter(fId);

    const newPool = buildPool(fId, customDishes, hiddenDishIds, deletedDishIds);
    historyRef.current = [];
    const picked = pickRandomDishes(newPool, 3);
    for (const d of picked) {
      if (hasImage(d.id)) void preloadImage(d.image);
    }
    setCards(
      picked.map((d) => ({
        id: `f-${d.id}-${idSeqRef.current++}`,
        seq: nextSeqRef.current++,
        dish: d,
      })),
    );
  };

  const handleSwipe = useCallback(
    (dir: "left" | "right") => {
      if (isAnimatingRef.current || pool.length === 0) return;
      isAnimatingRef.current = true;
      setTimeout(() => {
        isAnimatingRef.current = false;
      }, 240);

      haptic(15);
      setExitDir(dir === "left" ? -1 : 1);
      setStampKey(0);

      const nextDish = pickNextDish();
      if (!nextDish) return;
      setCards((prev) => [
        ...prev.slice(1),
        {
          id: `queue-${nextDish.id}-${idSeqRef.current++}`,
          seq: nextSeqRef.current++,
          dish: nextDish,
        },
      ]);
    },
    [pickNextDish, pool.length],
  );

  const topCard = cards[0];

  const onAdd = useGuard(() => {
    if (!topCard) return;
    if (iAmCook) {
      haptic(6);
      toast(`当前你是做饭身份，由 ${eater.name} 点菜；下拉「咱们家」可切换「我来点菜」`);
      return;
    }
    haptic(25);
    add(topCard.dish.id);
    toast(`已加入 · ${topCard.dish.name}`);
    setStampKey((k) => k + 1);
    if (stampTimerRef.current) clearTimeout(stampTimerRef.current);
    stampTimerRef.current = setTimeout(() => setStampKey(0), 650);
  }, 350);

  const onOpenTop = () => {
    if (!topCard) return;
    haptic(10);
    openSheet(topCard.dish.id);
  };

  return (
    <div
      data-draw-page
      className="flex min-h-[480px] flex-1 flex-col overflow-x-clip px-5 pt-1.5"
    >
      {/* 顶栏已撤掉：上方仅保留居中「下拉看看咱们家」，直接进入分类筛选 */}
      <div className="no-scrollbar -mx-5 flex shrink-0 gap-2 overflow-x-auto px-5 pb-2.5">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => handleFilter(f.id)}
            className={cn(
              "shrink-0 rounded-full border px-3.5 py-1.5 text-[12px] transition",
              filter === f.id
                ? "border-accent bg-accent text-white"
                : "border-line bg-card text-ink-2",
            )}
          >
            {f.name}
          </button>
        ))}
      </div>

      {/* 三层景深卡堆舞台：自适应撑满全部剩余高度，杜绝底部大留白且绝不遮挡按钮 */}
      <div className="relative isolate flex min-h-[300px] flex-1 flex-col py-1">
        {cards.length === 0 ? (
          <div className="flex flex-1 items-center justify-center text-center">
            <p className="font-display text-[15px] text-ink-3">这个分类暂时没有可抽的菜</p>
          </div>
        ) : (
          <div
            className="relative mx-auto min-h-0 w-full flex-1"
            style={{ overscrollBehaviorX: "none" }}
          >
            <AnimatePresence initial={false} custom={{ dir: exitDir, reduced }}>
              {cards.slice(0, 3).map((c, idx) => (
                <StackedCard
                  key={c.id}
                  card={c}
                  index={idx}
                  pos={pos}
                  exitDir={exitDir}
                  reduced={reduced}
                  stampKey={idx === 0 ? stampKey : 0}
                  onSwipe={handleSwipe}
                  onDragProgress={onDragProgress}
                  onDragCancel={onDragCancel}
                  onOpen={onOpenTop}
                />
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>

      {/* 底部操作条：紧贴底部导航上方，完整露出不留大片空白 */}
      <div className="relative z-20 flex shrink-0 gap-2.5 pt-2.5 pb-3">
        <button
          type="button"
          onClick={() => handleSwipe("right")}
          disabled={!topCard}
          className="flex flex-1 items-center justify-center gap-2 rounded-full border border-line bg-card py-3.5 text-[14px] font-medium tracking-wide text-ink shadow-sm transition active:scale-[0.98] disabled:opacity-40"
        >
          <ArrowsClockwise size={16} weight="bold" />
          换一道
        </button>
        <button
          type="button"
          onClick={onAdd}
          disabled={!topCard}
          className={cn(
            "flex flex-1 items-center justify-center gap-2 rounded-full py-3.5 text-[14px] font-medium tracking-wide shadow-sm transition active:scale-[0.98] disabled:opacity-40",
            iAmCook
              ? "border border-line bg-paper-2 text-ink-3"
              : "bg-accent text-white",
          )}
        >
          <Plus size={16} weight="bold" />
          {iAmCook ? `由 ${eater.name} 点菜` : "加入点菜单"}
        </button>
      </div>
    </div>
  );
}
