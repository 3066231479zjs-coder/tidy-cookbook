"use client";

/**
 * 双人版：顶部下拉「咱们家」俯视图 + 身份选择 + 文档流通知横幅/通知中心。
 * - 五个页面顶部均可下拉跟手展开、松手吸附，不劫持正常垂直滚动。
 * - 通知横幅在文档流内占位，多条错位叠放显示「共 N 条」，左右滑删，点横幅跳转，按钮「我知道了」。
 * - 身份选择器与通知中心通过 Portal 挂到 body，绝不被底部 TabBar 遮挡。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bell, Check, ChefHat, ForkKnife, PencilSimple, SignOut } from "@phosphor-icons/react";
import { toast } from "sonner";
import { getDish } from "@/data/dishes";
import { useAuth } from "@/lib/auth-store";
import { useConfirm } from "@/lib/confirm-store";
import {
  otherId,
  useDuo,
  useDuoPeople,
  type DuoNotification,
  type MemberId,
} from "@/lib/duo-store";
import { usePrepUi } from "@/lib/prep-store";
import { useTabs } from "@/lib/tab-store";
import { useMealsSplit } from "@/lib/use-meals";
import { cn, haptic } from "@/lib/utils";

/** 判断触摸起点所有可纵向滚动的祖先容器是否都在顶部 */
function isAtScrollTop(target: EventTarget | null): boolean {
  if (typeof window === "undefined") return false;
  if (window.scrollY > 2) return false;
  let el = target instanceof HTMLElement ? target : null;
  while (el && el !== document.body) {
    const style = window.getComputedStyle(el);
    if (
      (style.overflowY === "auto" || style.overflowY === "scroll") &&
      el.scrollHeight > el.clientHeight + 2 &&
      el.scrollTop > 2
    ) {
      return false;
    }
    el = el.parentElement;
  }
  return true;
}

/** 弹窗 / 输入框 / 抽屉内部不接管下拉 */
function isIgnoredTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return !!target.closest(
    'input, textarea, select, [role="dialog"], [data-vaul-drawer], [data-no-pull]',
  );
}

export function DuoHome() {
  const myId = useDuo((s) => s.myId);
  const [open, setOpen] = useState(false);
  const [centerOpen, setCenterOpen] = useState(false);
  const [pullHeight, setPullHeight] = useState<number | null>(null);

  const homeWrapRef = useRef<HTMLDivElement>(null);
  const panelInnerRef = useRef<HTMLDivElement>(null);
  const openRef = useRef(open);
  const centerOpenRef = useRef(centerOpen);
  useEffect(() => {
    openRef.current = open;
    centerOpenRef.current = centerOpen;
  }, [open, centerOpen]);

  // 五页通用顶部下拉展开 & 上滑收起手势：
  // - 关闭时仅在页面顶部向下拖才接管，不劫持正常垂直滚动
  // - 展开时在「咱们家」面板任意位置（含手柄）或页面靠顶区向上滑均可跟手收起，松手吸附，且留在当前页绝不跳页
  useEffect(() => {
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let locked: "pull" | "ignore" | null = null;
    let baseH = 0;
    let lastPull = 0;
    let lastDy = 0;

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || centerOpenRef.current || isIgnoredTarget(e.target)) {
        locked = "ignore";
        return;
      }
      const isOpen = openRef.current;
      const inHome = !!(
        homeWrapRef.current &&
        e.target instanceof Node &&
        homeWrapRef.current.contains(e.target)
      );

      // 关闭时必须在顶部才能下拉；展开时在「咱们家」面板内部随时可上滑收起，或在顶部附近也可上滑收起
      if (!isOpen && !isAtScrollTop(e.target)) {
        locked = "ignore";
        return;
      }
      if (isOpen && !inHome && window.scrollY > 80) {
        locked = "ignore";
        return;
      }
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      startTime = Date.now();
      baseH = panelInnerRef.current?.scrollHeight || 460;
      lastPull = isOpen ? baseH : 0;
      lastDy = 0;
      locked = null;
    };

    const onMove = (e: TouchEvent) => {
      if (locked === "ignore" || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      const isOpen = openRef.current;

      if (locked === null) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        // 水平手势或方向不符（关闭时上滑 = 正常页面滚动）全部放行，不劫持滚动
        if (Math.abs(dx) * 1.15 >= Math.abs(dy)) {
          locked = "ignore";
          return;
        }
        if (!isOpen && dy <= 0) {
          locked = "ignore";
          return;
        }
        if (isOpen && dy >= 0) {
          locked = "ignore";
          return;
        }
        locked = "pull";
      }

      if (locked === "pull") {
        if (e.cancelable) e.preventDefault();
        lastDy = dy;
        const next = isOpen
          ? Math.max(0, Math.min(baseH, baseH + dy))
          : Math.max(0, Math.min(baseH, dy * 0.92));
        lastPull = next;
        setPullHeight(next);
      }
    };

    const onEnd = () => {
      if (locked === "pull") {
        const isOpen = openRef.current;
        const dt = Date.now() - startTime;
        let nextOpen: boolean;
        if (isOpen) {
          // 向上拖超 44px 或 350ms 内轻快上甩超 28px 即收起
          const quickFlickUp = lastDy < -28 && dt < 350;
          nextOpen = !quickFlickUp && lastPull > baseH - 44;
        } else {
          const quickFlickDown = lastDy > 40 && dt < 350;
          nextOpen = quickFlickDown || lastPull > Math.min(88, baseH * 0.22);
        }
        if (nextOpen !== isOpen) haptic(8);
        setOpen(nextOpen);
        setPullHeight(null);
      }
      locked = null;
    };

    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onEnd, { passive: true });
    window.addEventListener("touchcancel", onEnd, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
    };
  }, []);

  const dragging = pullHeight !== null;

  return (
    <div ref={homeWrapRef} className="relative z-30 shrink-0">
      {myId === null && <IdentityPicker />}
      <NotificationBanners onOpenCenter={() => setCenterOpen(true)} />

      {/* 顶部居中下拉 / 收起手柄 */}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          haptic(6);
          setOpen((v) => !v);
        }}
        style={{ touchAction: open ? "none" : undefined }}
        className="flex w-full flex-col items-center gap-0.5 pt-2 pb-1 text-ink-3 active:opacity-70"
      >
        <span className="h-1 w-10 rounded-full bg-line-2" />
        <span className="text-[10px] tracking-[0.22em]">
          {open ? "上滑或点此收起咱们家" : "下拉看看咱们家"}
        </span>
      </button>

      {/* 跟手展开 / 上滑收起、松手平滑吸附的「咱们家」面板 */}
      <div
        className={cn(
          "overflow-hidden",
          dragging
            ? ""
            : "grid transition-[grid-template-rows] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
          !dragging && (open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"),
        )}
        style={{
          ...(dragging ? { height: `${pullHeight}px` } : {}),
          touchAction: open ? "none" : undefined,
        }}
      >
        <div ref={panelInnerRef} className="min-h-0 overflow-hidden">
          <HomePanel
            onClose={() => setOpen(false)}
            onOpenCenter={() => setCenterOpen(true)}
          />
        </div>
      </div>

      {centerOpen && <NotificationCenter onClose={() => setCenterOpen(false)} />}
    </div>
  );
}

function IdentityPicker() {
  const members = useDuo((s) => s.members);
  const chooseMe = useDuo((s) => s.chooseMe);
  const renameMember = useDuo((s) => s.renameMember);
  const [names, setNames] = useState<Record<MemberId, string>>({
    a: members[0].name,
    b: members[1].name,
  });

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="选择你的身份"
      className="fixed inset-0 z-[80] grid place-items-center bg-ink/45 px-6 backdrop-blur-[2px]"
    >
      <div className="w-full max-w-[360px] rounded-2xl border border-line bg-paper p-5 shadow-xl">
        <h2 className="font-display text-[19px] tracking-wider text-ink">你是谁？</h2>
        <p className="mt-1 text-[12.5px] leading-relaxed text-ink-3">
          这台手机只选一次，之后记住。名字可以先改好。
        </p>
        <div className="mt-4 space-y-3">
          {members.map((m) => (
            <div key={m.id} className="flex items-center gap-2">
              <span
                className="grid size-9 shrink-0 place-items-center rounded-full text-[13px] font-medium text-white"
                style={{ background: m.color }}
              >
                {(names[m.id] || m.name).slice(0, 1)}
              </span>
              <input
                value={names[m.id]}
                onChange={(e) => setNames((n) => ({ ...n, [m.id]: e.target.value }))}
                className="min-w-0 flex-1 rounded-full border border-line bg-card px-3.5 py-2 text-[13.5px] text-ink outline-none"
                aria-label="昵称"
              />
              <button
                type="button"
                onClick={() => {
                  const nameA = names.a.trim() || members[0].name;
                  const nameB = names.b.trim() || members[1].name;
                  renameMember("a", nameA);
                  renameMember("b", nameB);
                  chooseMe(m.id);
                  haptic(10);
                  toast(`好，这台手机认的是 ${m.id === "a" ? nameA : nameB}`);
                }}
                className="shrink-0 rounded-full bg-accent px-4 py-2 text-[13px] font-medium text-white active:scale-95"
              >
                我是{names[m.id] || m.name}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function HomePanel({
  onClose,
  onOpenCenter,
}: {
  onClose: () => void;
  onOpenCenter: () => void;
}) {
  const { members, me, partner, cook, eater, iAmCook } = useDuoPeople();
  const setMyJob = useDuo((s) => s.setMyJob);
  const renameMember = useDuo((s) => s.renameMember);
  const chooseMe = useDuo((s) => s.chooseMe);
  const cookMarks = useDuo((s) => s.cookMarks);
  const notifications = useDuo((s) => s.notifications);
  const { upcoming } = useMealsSplit();
  const doLogout = useAuth((s) => s.logout);
  const confirm = useConfirm((s) => s.confirm);

  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState<Record<MemberId, string>>({
    a: members[0].name,
    b: members[1].name,
  });

  const unreadCount = notifications.filter((n) => !n.read && n.to === me.id).length;

  const meal = upcoming[0];
  const items = useMemo(
    () =>
      (meal?.items ?? [])
        .map((it) => ({
          dish: getDish(it.dishId),
          status: cookMarks[`${meal.id}:${it.dishId}`]?.status ?? "todo",
        }))
        .filter((x) => x.dish),
    [meal, cookMarks],
  );
  const todo = items.filter((x) => x.status === "todo");
  const cooking = items.filter((x) => x.status === "cooking");
  const served = items.filter((x) => x.status === "served");

  const pickJob = (job: "order" | "cook") => {
    haptic(10);
    setMyJob(job);
    toast(
      job === "cook"
        ? `好，${me.name} 做饭，${partner.name} 点菜`
        : `好，${me.name} 点菜，${partner.name} 做饭`,
    );
    // 留在拉下「咱们家」时所在的当前页，不强行跳回抽菜页
    onClose();
  };

  return (
    <section aria-label="咱们家" className="border-b border-line/70 pb-3.5">
      {/* 全覆盖贴边水彩小屋底图，无外框贴图卡片感，上下柔边融入纸底 */}
      <div className="relative w-full overflow-hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/home-scene.svg"
          alt="咱们家厨房与餐厅"
          className="block aspect-[4/3] w-full object-cover"
        />
        <div className="pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-paper to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-paper to-transparent" />

        {/* 窗户柔光 + 吊灯呼吸光（对齐吊灯位置 63%, 34%） */}
        <div className="duo-sun pointer-events-none absolute top-[14%] right-[8%] h-36 w-36 bg-[radial-gradient(circle_at_top_right,rgba(255,216,130,0.5),transparent_70%)]" />
        <div className="duo-glow pointer-events-none absolute top-[34%] left-[63%] size-24 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(255,196,95,0.62),transparent_70%)]" />

        {/* 灶台炒锅蒸汽（对齐炒锅 33%, 35%：在做时强且快，空闲时弱且慢） */}
        <div
          className="pointer-events-none absolute top-[33%] left-[33%] flex -translate-x-1/2 gap-1.5"
          aria-hidden
        >
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className={cn(
                "block rounded-full bg-white/95 blur-[2px]",
                cooking.length > 0 ? "duo-steam h-9 w-2" : "duo-steam-idle h-6 w-1.5",
              )}
              style={{ animationDelay: `${i * 0.55}s` }}
            />
          ))}
        </div>

        {/* 橘猫的 zzz（对齐橘猫 39%, bottom 24%） */}
        <span
          className="duo-zzz pointer-events-none absolute bottom-[24%] left-[39%] text-[12px] font-medium text-ink-3"
          aria-hidden
        >
          z
        </span>
        <span
          className="duo-zzz pointer-events-none absolute bottom-[27%] left-[42%] text-[9.5px] font-medium text-ink-3"
          style={{ animationDelay: "1.1s" }}
          aria-hidden
        >
          z
        </span>

        {/* 出餐后食客头顶爱心（对齐食客头顶 70%, 39%） */}
        {served.length > 0 && (
          <span
            className="duo-heart pointer-events-none absolute top-[39%] left-[70%] -translate-x-1/2 text-[17px] text-chili"
            aria-hidden
          >
            ♥
          </span>
        )}

        <h2 className="pointer-events-none absolute top-2.5 left-4 font-display text-[19px] tracking-wider text-ink drop-shadow-[0_1px_0_rgba(255,253,248,0.85)]">
          咱们家
        </h2>

        {/* 待做票据（贴在灶台左侧台面边） */}
        {todo.length > 0 && (
          <span className="absolute top-[50%] left-[10%] -rotate-3 rounded border border-dashed border-chili/55 bg-card/95 px-2 py-1 text-[11px] font-medium text-chili shadow-sm">
            待做 {todo.length} 道
          </span>
        )}

        {/* 在做菜名气泡（贴在厨师头顶 43%, 35%） */}
        {cooking.length > 0 && (
          <span className="absolute top-[35%] left-[43%] max-w-[44%] -translate-x-1/2 truncate rounded-full border border-line bg-card/95 px-2.5 py-1 text-[11px] font-medium text-ink shadow-sm">
            在做 · {cooking[0].dish!.name}
          </span>
        )}

        {/* 已出餐菜名标签（摆在餐桌下方 60%, bottom 8%） */}
        {served.length > 0 && (
          <span className="absolute bottom-[8%] left-[60%] flex max-w-[58%] -translate-x-1/2 flex-wrap justify-center gap-1">
            {served.map((x) => (
              <span
                key={x.dish!.id}
                className="rounded-full bg-accent px-2 py-0.5 text-[10.5px] text-white shadow-sm"
              >
                {x.dish!.name}
              </span>
            ))}
          </span>
        )}
      </div>

      <p className="px-4 pt-1 text-center text-[12px] text-ink-3">
        {items.length
          ? `${eater.name} 点菜 · ${cook.name} 做饭 · 已出餐 ${served.length}/${items.length}`
          : `${eater.name} 点菜 · ${cook.name} 做饭 · 厨房空闲中`}
      </p>

      {renaming && (
        <div className="mx-4 mt-2.5 space-y-2 rounded-card border border-line bg-card p-3">
          {members.map((m) => (
            <label key={m.id} className="flex items-center gap-2 text-[12.5px] text-ink-3">
              <span
                className="grid size-7 shrink-0 place-items-center rounded-full text-[11px] text-white"
                style={{ background: m.color }}
              >
                {(draft[m.id] || m.name).slice(0, 1)}
              </span>
              <input
                value={draft[m.id]}
                onChange={(e) => setDraft((d) => ({ ...d, [m.id]: e.target.value }))}
                className="min-w-0 flex-1 rounded-full border border-line bg-paper px-3 py-1.5 text-[13px] text-ink outline-none"
              />
            </label>
          ))}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setRenaming(false)}
              className="flex-1 rounded-full border border-line bg-paper py-2 text-[13px] text-ink-2 active:scale-[0.98]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => {
                renameMember("a", draft.a);
                renameMember("b", draft.b);
                setRenaming(false);
                toast("昵称改好了");
              }}
              className="flex-1 rounded-full bg-accent py-2 text-[13px] font-medium text-white active:scale-[0.98]"
            >
              保存昵称
            </button>
          </div>
        </div>
      )}

      {/* 面板底部：「我来点菜 / 我来做饭」两个大按钮 */}
      <div className="grid grid-cols-2 gap-2.5 px-4 pt-3">
        <button
          type="button"
          onClick={() => pickJob("order")}
          className={cn(
            "relative rounded-2xl border p-3.5 text-left transition active:scale-[0.98]",
            !iAmCook ? "border-accent bg-accent-soft/60" : "border-line bg-card",
          )}
        >
          {!iAmCook && <Check size={16} weight="bold" className="absolute top-2.5 right-2.5 text-accent" />}
          <ForkKnife size={20} className="text-ink-2" />
          <span className="mt-1.5 block font-display text-[16px] tracking-wide text-ink">我来点菜</span>
          <span className="mt-0.5 block text-[11px] text-ink-3">
            {!iAmCook ? `${me.name} 点菜 · ${partner.name} 做饭` : `点一下改由 ${me.name} 点菜`}
          </span>
        </button>
        <button
          type="button"
          onClick={() => pickJob("cook")}
          className={cn(
            "relative rounded-2xl border p-3.5 text-left transition active:scale-[0.98]",
            iAmCook ? "border-accent bg-accent-soft/60" : "border-line bg-card",
          )}
        >
          {iAmCook && <Check size={16} weight="bold" className="absolute top-2.5 right-2.5 text-accent" />}
          <ChefHat size={20} className="text-ink-2" />
          <span className="mt-1.5 block font-display text-[16px] tracking-wide text-ink">我来做饭</span>
          <span className="mt-0.5 block text-[11px] text-ink-3">
            {iAmCook ? `${me.name} 做饭 · ${partner.name} 点菜` : `点一下改由 ${me.name} 做饭`}
          </span>
        </button>
      </div>

      {/* 面板底部工具栏：通知中心、改名小图标 + 我不是 X，换人 */}
      <div className="mt-3 flex items-center justify-between gap-2 px-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="通知中心"
            onClick={onOpenCenter}
            className="relative grid size-9 place-items-center rounded-full border border-line bg-card text-ink-2 active:scale-95"
          >
            <Bell size={16} />
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 grid min-w-[16px] place-items-center rounded-full bg-chili px-1 text-[9.5px] leading-[16px] font-medium text-white tabular-nums">
                {unreadCount}
              </span>
            )}
          </button>
          <button
            type="button"
            aria-label="改昵称"
            onClick={() => {
              setDraft({ a: members[0].name, b: members[1].name });
              setRenaming((v) => !v);
            }}
            className="grid size-9 place-items-center rounded-full border border-line bg-card text-ink-2 active:scale-95"
          >
            <PencilSimple size={15} />
          </button>
          <button
            type="button"
            aria-label="退出厨房"
            onClick={() =>
              confirm({
                title: "退出当前厨房？",
                desc: "下次需要重新输入厨房口令",
                confirmText: "退出",
                onConfirm: () => void doLogout(),
              })
            }
            className="grid size-9 place-items-center rounded-full border border-line bg-card text-ink-3 active:scale-95"
          >
            <SignOut size={15} />
          </button>
        </div>

        <p className="text-right text-[11.5px] text-ink-3">
          当前是 <span className="font-medium text-ink-2">{me.name}</span> ·{" "}
          <button
            type="button"
            className="font-medium text-accent active:opacity-70"
            onClick={() => {
              const next = otherId(me.id);
              const nextName = members.find((m) => m.id === next)?.name ?? "";
              chooseMe(next);
              haptic(8);
              toast(`已切换为 ${nextName}`);
            }}
          >
            我不是{me.name}，换人
          </button>
        </p>
      </div>
    </section>
  );
}

/** 通知横幅：文档流占位、多条错位叠放显示「共 N 条」、左右滑删、点横幅跳转、按钮「我知道了」 */
function NotificationBanners({ onOpenCenter }: { onOpenCenter: () => void }) {
  const notifications = useDuo((s) => s.notifications);
  const myId = useDuo((s) => s.myId);
  const dismiss = useDuo((s) => s.dismissNotification);
  const setActiveTab = useTabs((s) => s.setActiveTab);
  const setPrepSeg = usePrepUi((s) => s.setSeg);

  const mine = notifications.filter((n) => !n.read && n.to === (myId ?? "a"));
  if (!mine.length) return null;
  const top = mine[0];

  const openTarget = () => {
    dismiss(top.id);
    if (top.tab === "prep") setPrepSeg("dishes");
    setActiveTab(top.tab);
  };

  return (
    <div className="px-4 pt-2.5" data-no-pull>
      <div className="relative">
        {mine.slice(1, 3).map((n, i) => (
          <div
            key={n.id}
            aria-hidden
            className="absolute inset-x-0 top-0 h-full rounded-2xl border border-chili/25 bg-[#f7e9e2]"
            style={{
              transform: `translateY(${(i + 1) * 6}px) scale(${1 - (i + 1) * 0.02})`,
              zIndex: 2 - i,
            }}
          />
        ))}
        <BannerCard
          n={top}
          count={mine.length}
          onDismiss={() => dismiss(top.id)}
          onOpen={openTarget}
          onOpenCenter={onOpenCenter}
        />
      </div>
      {mine.length > 1 && <div className="h-3.5" />}
    </div>
  );
}

function BannerCard({
  n,
  count,
  onDismiss,
  onOpen,
  onOpenCenter,
}: {
  n: DuoNotification;
  count: number;
  onDismiss: () => void;
  onOpen: () => void;
  onOpenCenter: () => void;
}) {
  const startX = useRef<number | null>(null);
  const didSwipe = useRef(false);
  const [dx, setDx] = useState(0);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => {
        if (didSwipe.current) {
          didSwipe.current = false;
          return;
        }
        onOpen();
      }}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onOpen();
        }
      }}
      onTouchStart={(e) => {
        startX.current = e.touches[0].clientX;
        didSwipe.current = false;
      }}
      onTouchMove={(e) => {
        if (startX.current === null) return;
        const delta = e.touches[0].clientX - startX.current;
        if (Math.abs(delta) > 10) didSwipe.current = true;
        setDx(delta);
      }}
      onTouchEnd={() => {
        if (Math.abs(dx) > 70) {
          haptic(8);
          onDismiss();
        }
        setDx(0);
        startX.current = null;
      }}
      className="relative z-10 flex items-center gap-3 rounded-2xl border border-chili/35 bg-[#f9ede6] px-3.5 py-3 shadow-sm transition-transform"
      style={{
        transform: `translateX(${dx}px)`,
        opacity: 1 - Math.min(Math.abs(dx) / 220, 0.6),
      }}
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-card text-chili">
        <Bell size={17} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[14px] font-medium text-ink">{n.title}</span>
          {count > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenCenter();
              }}
              className="shrink-0 rounded-full bg-chili/12 px-2 py-0.5 text-[10.5px] font-medium text-chili tabular-nums active:opacity-70"
            >
              共 {count} 条
            </button>
          )}
        </span>
        {n.body && (
          <span className="mt-0.5 block line-clamp-2 text-[12px] leading-snug text-ink-2">
            {n.body}
          </span>
        )}
      </span>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          haptic(6);
          onDismiss();
        }}
        className="shrink-0 rounded-full bg-card px-3 py-1.5 text-[12px] font-medium text-ink-2 shadow-sm active:scale-95"
      >
        我知道了
      </button>
    </div>
  );
}

function NotificationCenter({ onClose }: { onClose: () => void }) {
  const notifications = useDuo((s) => s.notifications);
  const myId = useDuo((s) => s.myId);
  const dismiss = useDuo((s) => s.dismissNotification);
  const markRead = useDuo((s) => s.markNotificationsRead);
  const setActiveTab = useTabs((s) => s.setActiveTab);
  const setPrepSeg = usePrepUi((s) => s.setSeg);

  const mine = notifications.filter((n) => n.to === (myId ?? "a"));
  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="通知中心"
      className="fixed inset-0 z-[70] bg-ink/35"
      onClick={onClose}
    >
      <div
        className="absolute inset-x-0 bottom-0 mx-auto flex max-h-[82dvh] max-w-[520px] flex-col rounded-t-2xl border-t border-line bg-paper"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 pt-3 pb-1">
          <div className="mx-auto h-1 w-10 rounded-full bg-line-2" />
        </div>
        <div className="flex shrink-0 items-center justify-between border-b border-line px-5 py-3">
          <h2 className="font-display text-[18px] tracking-wider text-ink">通知</h2>
          {mine.length > 0 && (
            <button
              type="button"
              onClick={() => {
                markRead();
                onClose();
              }}
              className="text-[12.5px] font-medium text-accent active:opacity-70"
            >
              全部已读
            </button>
          )}
        </div>
        <div
          className="no-scrollbar flex-1 overflow-y-auto overscroll-contain px-5 py-3"
          style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 1.25rem)" }}
        >
          {mine.length === 0 ? (
            <p className="py-12 text-center text-[13px] text-ink-3">没有通知</p>
          ) : (
            <ul className="space-y-2">
              {mine.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => {
                      dismiss(n.id);
                      if (n.tab === "prep") setPrepSeg("dishes");
                      setActiveTab(n.tab);
                      onClose();
                    }}
                    className={cn(
                      "w-full rounded-card border px-3.5 py-3 text-left active:bg-paper-2",
                      n.read ? "border-line bg-card opacity-70" : "border-chili/30 bg-[#f9ede6]",
                    )}
                  >
                    <span className="block text-[14px] font-medium text-ink">{n.title}</span>
                    {n.body && <span className="mt-0.5 block text-[12px] text-ink-2">{n.body}</span>}
                    <span className="mt-1 block text-[10.5px] text-ink-3">
                      {new Date(n.at).toLocaleString("zh-CN", {
                        month: "numeric",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
