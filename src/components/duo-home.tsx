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
          这台手机只选一次，之后记住。另一台手机用同一个厨房口令进来选另一位，两边就会互相收通知。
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
  const { members, me, partner, iAmCook, statusSummary } = useDuoPeople();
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

  // 选取当前最相关的餐次：优先有菜正在做的餐次，其次已开始出餐的餐次，最后最近一餐待做
  const activeMeal = useMemo(() => {
    const withCooking = upcoming.find((m) =>
      m.items.some((it) => cookMarks[`${m.id}:${it.dishId}`]?.status === "cooking"),
    );
    if (withCooking) return withCooking;
    const withServed = upcoming.find((m) =>
      m.items.some((it) => cookMarks[`${m.id}:${it.dishId}`]?.status === "served"),
    );
    if (withServed) return withServed;
    return upcoming[0];
  }, [upcoming, cookMarks]);

  const items = useMemo(
    () =>
      (activeMeal?.items ?? [])
        .map((it) => ({
          key: `${activeMeal!.id}:${it.dishId}`,
          dish: getDish(it.dishId),
          status: cookMarks[`${activeMeal!.id}:${it.dishId}`]?.status ?? "todo",
        }))
        .filter(
          (
            x,
          ): x is {
            key: string;
            dish: NonNullable<typeof x.dish>;
            status: "todo" | "cooking" | "served";
          } => !!x.dish,
        ),
    [activeMeal, cookMarks],
  );
  const todo = items.filter((x) => x.status === "todo");
  const cooking = items.filter((x) => x.status === "cooking");
  const served = items.filter((x) => x.status === "served");

  // 三场景自动切换：
  // 1. allServed（本餐全部出餐，无待做无在做）→ 餐桌摆满热菜、两个人都坐着吃饭（dining）
  // 2. 正在做菜 或 还有菜没做完（已有部分出餐且仍有待做）→ 继续站着在灶台做饭（kitchen）
  // 3. 还没开火 / 厨房空闲 → 客厅两人躺沙发看电视（living）
  const isCookingNow = cooking.length > 0;
  const allServed = items.length > 0 && todo.length === 0 && cooking.length === 0 && served.length === items.length;
  const sceneMode: "kitchen" | "dining" | "living" = allServed
    ? "dining"
    : isCookingNow || served.length > 0
      ? "kitchen"
      : "living";

  const pickJob = (job: "order" | "cook") => {
    haptic(10);
    setMyJob(job);
    toast(
      job === "cook"
        ? `已切为你的做饭模式（不影响 ${partner.name}）`
        : `已切为你的点菜模式（不影响 ${partner.name}）`,
    );
    // 留在拉下「咱们家」时所在的当前页，不强行跳回抽菜页
    onClose();
  };

  const sceneLine =
    sceneMode === "dining"
      ? `开饭啦 · ${served.length} 道全上桌`
      : isCookingNow
        ? `正在做 ${cooking[0].dish.name}${cooking.length > 1 ? ` 等 ${cooking.length} 道` : ""}`
        : sceneMode === "kitchen"
          ? `已出餐 ${served.length}/${items.length} · 还有 ${todo.length} 道待做`
          : todo.length > 0
            ? `客厅看电视中 · 有 ${todo.length} 道待做`
            : "客厅看电视中 · 厨房空闲";

  return (
    <section aria-label="咱们家" className="border-b border-line/70 pb-3.5">
      {/* 全覆盖贴边三场景水彩画：做菜/未做完站灶台、全部出餐坐桌吃饭、空闲客厅躺沙发看电视 */}
      <div
        data-home-scene={sceneMode}
        className="relative aspect-[4/3] w-full overflow-hidden bg-paper"
      >
        {/* 场景 1：厨房站着做菜底图 */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/home-cooking.webp"
          alt="咱们家厨房做菜"
          className={cn(
            "absolute inset-0 block size-full object-cover transition-opacity duration-500",
            sceneMode === "kitchen" ? "opacity-100" : "pointer-events-none opacity-0",
          )}
        />
        {/* 场景 2：全部出餐，菜端上桌两人同桌吃饭底图 */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/home-dining.webp"
          alt="全部出餐，两人坐着一起吃饭"
          className={cn(
            "absolute inset-0 block size-full object-cover transition-opacity duration-500",
            sceneMode === "dining" ? "opacity-100" : "pointer-events-none opacity-0",
          )}
        />
        {/* 场景 3：空闲客厅两人躺沙发看电视底图 */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/home-idle.webp"
          alt="咱们家客厅一起躺沙发看电视"
          className={cn(
            "absolute inset-0 block size-full object-cover transition-opacity duration-500",
            sceneMode === "living" ? "opacity-100" : "pointer-events-none opacity-0",
          )}
        />

        {/* 上下柔边渐隐融入纸色底 */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-11 bg-gradient-to-b from-paper/90 to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-paper/90 to-transparent" />

        {/* 右侧窗光微动（三场景窗户同在右侧） */}
        <div className="duo-sun pointer-events-none absolute top-[12%] right-[3%] h-36 w-36 bg-[radial-gradient(circle_at_top_right,rgba(255,220,145,0.48),transparent_72%)]" />

        <h2 className="pointer-events-none absolute top-2 left-3.5 font-display text-[18px] tracking-wider text-ink drop-shadow-[0_1px_0_rgba(255,253,248,0.9)]">
          咱们家
        </h2>

        {sceneMode === "kitchen" && (
          <>
            {/* ── 厨房做菜场景动态叠加层（正在做菜 或 还有菜没做完继续站着做饭） ── */}

            {/* 1. 左上油烟机便利贴：紧贴油烟机木面，动态显示当前待做菜品（最多 2 张） */}
            {todo.length > 0 && (
              <div className="pointer-events-none absolute top-[18%] left-[2%] flex flex-col gap-1">
                {todo.slice(0, 2).map((item, idx) => (
                  <div
                    key={item.key}
                    style={{ transform: `rotate(${idx === 0 ? -3 : 2}deg)` }}
                    className="max-w-[64px] rounded-[3px] border border-[#c9b37e] bg-[#f4e4b5]/95 px-1.5 py-0.5 text-[8.5px] leading-tight text-[#4c3b22] shadow-sm"
                  >
                    <span className="block font-medium text-[#8a5d24]">待做:</span>
                    <span className="block truncate font-medium">{item.dish.name}</span>
                  </div>
                ))}
                {todo.length > 2 && (
                  <span className="rounded bg-[#f4e4b5]/90 px-1 py-0.5 text-[8px] font-medium text-[#6e5025] shadow-xs">
                    +{todo.length - 2} 道
                  </span>
                )}
              </div>
            )}

            {/* 2. 男生头顶动态对话气泡：正在做什么菜 / 准备做下一道 */}
            {(isCookingNow || todo.length > 0) && (
              <div className="pointer-events-none absolute top-[15.5%] left-[30.5%] max-w-[44%]">
                <div className="relative flex items-center gap-1.5 rounded-xl border border-[#d6c7ad] bg-card/95 px-2.5 py-1.5 shadow-sm">
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[#f5e7cf]">
                    <svg viewBox="0 0 24 24" className="size-4.5" aria-hidden>
                      <circle cx="10" cy="11" r="6.5" fill="#463b33" stroke="#2c241e" strokeWidth="1.4" />
                      <circle cx="10" cy="11" r="4.5" fill={isCookingNow ? "#c4562c" : "#c79a4c"} />
                      <circle cx="8.5" cy="9.8" r="1.1" fill="#f3c56d" />
                      <circle cx="11.6" cy="11.8" r="1" fill="#e89a45" />
                      <path d="M15 15.5 L20.5 20.5" stroke="#5c4028" strokeWidth="2.4" strokeLinecap="round" />
                    </svg>
                  </span>
                  <div className="min-w-0 leading-tight">
                    <span className="block text-[9.5px] text-ink-3">
                      {isCookingNow ? "正在做：" : "下一道："}
                    </span>
                    <span className="block truncate font-display text-[12px] font-medium text-ink">
                      {isCookingNow ? cooking[0].dish.name : todo[0].dish.name}
                    </span>
                  </div>
                  <span
                    aria-hidden
                    className="absolute -bottom-1.5 left-3.5 size-2.5 rotate-45 border-r border-b border-[#d6c7ad] bg-card"
                  />
                </div>
              </div>
            )}

            {/* 3. 锅铲动态翻炒 + 蓝火脉动 + 锅内热气（基于原图精确像素坐标对齐，并裁切在锅内沿以上防穿模） */}
            {isCookingNow && (
              <>
                {/* 锅底燃气蓝火脉动（精确对齐 x=15.9..20.5%, y=59.0..61.4%） */}
                <div
                  aria-hidden
                  className="duo-flame pointer-events-none absolute top-[59.0%] left-[15.8%] h-[2.6%] w-[4.8%] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(82,175,255,0.9),rgba(46,120,245,0.45)_55%,transparent_80%)] blur-[1px]"
                />
                {/* 动态翻炒锅铲：外层 SVG 覆盖 x=14.5..22.5%, y=48.0..58.2%，内含锅内防穿模裁切，木柄从指尖下方伸出绕握点往复翻炒 */}
                <svg
                  viewBox="0 0 92 88"
                  aria-hidden
                  className="pointer-events-none absolute top-[48.0%] left-[14.5%] h-[10.2%] w-[8.0%] overflow-visible"
                >
                  <defs>
                    {/* 锅沿内侧防穿模裁切：上方开放给手部，底部严格截在锅前黑沿内侧（y<=80） */}
                    <clipPath id="duo-wok-inner-clip">
                      <path d="M0 0 H92 V68 Q68 82 42 82 Q16 82 0 68 Z" />
                    </clipPath>
                  </defs>
                  <g clipPath="url(#duo-wok-inner-clip)">
                    {/* 以指尖握点 (72, 19.5) 为局部原点 (0, 0)，任何浏览器都严格绕指尖转动且绝不脱离手掌 */}
                    <g transform="translate(72 19.5)">
                      <g className="duo-spatula">
                        {/* 木柄仅从指尖下方 (0, 0) 伸出，不压手腕和袖口 */}
                        <path
                          d="M0 0 L-10 15"
                          stroke="#3d2b1d"
                          strokeWidth="5.4"
                          strokeLinecap="round"
                        />
                        <path
                          d="M0 0 L-10 15"
                          stroke="#755032"
                          strokeWidth="3.6"
                          strokeLinecap="round"
                        />
                        {/* 金属连杆 */}
                        <path
                          d="M-10 15 L-22 33.5"
                          stroke="#463b33"
                          strokeWidth="3.1"
                          strokeLinecap="round"
                        />
                        <path
                          d="M-10 15 L-22 33.5"
                          stroke="#9ea5ab"
                          strokeWidth="1.7"
                          strokeLinecap="round"
                        />
                        {/* 修长手绘金属锅铲头：完全落在锅内菜肴中，绝不越过锅前黑边 */}
                        <path
                          d="M-22 32.5 L-33 43 C-34.5 44.5 -33.8 47.7 -31.4 49 L-26.2 51.3 C-23.8 52.3 -21.4 51.1 -20.4 48.9 L-16.8 37 Z"
                          fill="#bfc6cc"
                          stroke="#463b33"
                          strokeWidth="1.5"
                          strokeLinejoin="round"
                        />
                        <line x1="-29" y1="44" x2="-23.5" y2="39.5" stroke="#5c534b" strokeWidth="1.2" strokeLinecap="round" />
                        <line x1="-26" y1="46.7" x2="-20.8" y2="42.3" stroke="#5c534b" strokeWidth="1.2" strokeLinecap="round" />
                      </g>
                    </g>
                  </g>
                </svg>
                {/* 锅面翻炒小热气星点 */}
                <span
                  aria-hidden
                  className="duo-sizzle pointer-events-none absolute top-[52%] left-[16.8%] size-1.5 rounded-full bg-[#ffe4a0]/90"
                />
                <span
                  aria-hidden
                  className="duo-sizzle pointer-events-none absolute top-[51%] left-[19.8%] size-1 rounded-full bg-white/85"
                  style={{ animationDelay: "0.55s" }}
                />
              </>
            )}

            {/* 4. 炒锅飘动热气（做菜时浓郁快速升腾，刚出一道待下一道时留一丝余温轻烟） */}
            <div
              className="pointer-events-none absolute top-[39%] left-[18%] flex -translate-x-1/2 items-end gap-1"
              aria-hidden
            >
              {[0, 1, 2].map((i) => (
                <svg
                  key={i}
                  viewBox="0 0 14 38"
                  className={cn(
                    isCookingNow ? "duo-steam h-11 w-3.5" : "duo-steam-idle h-7 w-2.5",
                  )}
                  style={{ animationDelay: `${i * 0.55}s` }}
                >
                  <path
                    d="M7 36 C2 28, 12 20, 6 12 C3 7, 8 3, 7 1"
                    fill="none"
                    stroke="rgba(255,255,255,0.88)"
                    strokeWidth={isCookingNow ? "3.2" : "2.2"}
                    strokeLinecap="round"
                  />
                </svg>
              ))}
            </div>

            {/* 5. 餐桌旁女生头顶粉色飘动爱心 */}
            <div
              className="pointer-events-none absolute top-[36%] left-[69%] flex gap-1"
              aria-hidden
            >
              <span className="duo-heart text-[15px] text-[#e87993]">♥</span>
              <span
                className="duo-heart text-[11px] text-[#f29bb0]"
                style={{ animationDelay: "0.8s" }}
              >
                ♥
              </span>
            </div>

            {/* 6. 右下角橘猫打盹 Zzz */}
            <span
              className="duo-zzz pointer-events-none absolute top-[60%] left-[90%] text-[12px] font-semibold text-ink-3"
              aria-hidden
            >
              Z
            </span>
            <span
              className="duo-zzz pointer-events-none absolute top-[57%] left-[93%] text-[9.5px] font-medium text-ink-3"
              style={{ animationDelay: "1.05s" }}
              aria-hidden
            >
              z
            </span>

            {/* 7. 已先出餐的菜名标签（摆在圆桌下方） */}
            {served.length > 0 && (
              <span className="pointer-events-none absolute bottom-[6%] left-[64%] flex max-w-[56%] -translate-x-1/2 flex-wrap justify-center gap-1">
                {served.slice(0, 4).map((x) => (
                  <span
                    key={x.key}
                    className="rounded-full bg-accent/95 px-2 py-0.5 text-[10px] text-white shadow-sm"
                  >
                    {x.dish.name}
                  </span>
                ))}
              </span>
            )}
          </>
        )}

        {sceneMode === "dining" && (
          <>
            {/* ── 全部出餐 · 两人同桌吃饭动态叠加层（精准对齐 home-dining.webp） ── */}

            {/* 1. 开饭啦温馨胶囊（置于厨房中部留白墙面，绝不遮挡人物） */}
            <div className="pointer-events-none absolute top-[21%] left-[44%] -translate-x-1/2">
              <div className="flex items-center gap-1.5 rounded-full border border-[#d6c7ad] bg-card/95 px-3 py-1 shadow-sm">
                <span className="size-2 rounded-full bg-accent" />
                <span className="font-display text-[12px] font-medium tracking-wider text-ink">
                  开饭啦
                </span>
                <span className="text-[10.5px] text-ink-3">共 {served.length} 道</span>
              </div>
            </div>

            {/* 2. 圆桌热菜与汤碗上飘起的轻柔热气 */}
            <div
              aria-hidden
              className="pointer-events-none absolute top-[50%] left-[65%] flex -translate-x-1/2 gap-3"
            >
              {[0, 1, 2].map((i) => (
                <svg
                  key={i}
                  viewBox="0 0 12 32"
                  className="duo-steam-idle h-7 w-2.5"
                  style={{ animationDelay: `${i * 0.85}s` }}
                >
                  <path
                    d="M6 30 C2 23, 10 16, 5 9 C3 5, 7 2, 6 1"
                    fill="none"
                    stroke="rgba(255,255,255,0.85)"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
              ))}
            </div>

            {/* 3. 两人同桌间的粉色飘动小爱心 */}
            <div
              className="pointer-events-none absolute top-[38%] left-[63.5%] flex -translate-x-1/2 gap-1.5"
              aria-hidden
            >
              <span className="duo-heart text-[15px] text-[#e87993]">♥</span>
              <span
                className="duo-heart text-[12px] text-[#f29bb0]"
                style={{ animationDelay: "0.9s" }}
              >
                ♥
              </span>
            </div>

            {/* 4. 右下角橘猫打盹 Zzz */}
            <span
              className="duo-zzz pointer-events-none absolute top-[60%] left-[90%] text-[12px] font-semibold text-ink-3"
              aria-hidden
            >
              Z
            </span>
            <span
              className="duo-zzz pointer-events-none absolute top-[57%] left-[93%] text-[9.5px] font-medium text-ink-3"
              style={{ animationDelay: "1.05s" }}
              aria-hidden
            >
              z
            </span>

            {/* 5. 上桌的全部菜名标签（排在圆桌下方） */}
            <span className="pointer-events-none absolute bottom-[5%] left-[64%] flex max-w-[64%] -translate-x-1/2 flex-wrap justify-center gap-1">
              {served.slice(0, 4).map((x) => (
                <span
                  key={x.key}
                  className="rounded-full bg-accent/95 px-2 py-0.5 text-[10px] text-white shadow-sm"
                >
                  {x.dish.name}
                </span>
              ))}
              {served.length > 4 && (
                <span className="rounded-full bg-card/90 px-2 py-0.5 text-[10px] text-ink-2 shadow-sm">
                  +{served.length - 4}
                </span>
              )}
            </span>
          </>
        )}

        {sceneMode === "living" && (
          <>
            {/* ── 空闲场景动态叠加层：客厅两人躺沙发看电视（精准对齐 home-idle.webp） ── */}

            {/* 1. 左侧电视屏幕柔和播放光晕 */}
            <div
              aria-hidden
              className="duo-tv-glow pointer-events-none absolute top-[34%] left-[4%] h-[36%] w-[20%] bg-[radial-gradient(ellipse_at_left_center,rgba(255,244,210,0.75),rgba(255,232,175,0.28)_50%,transparent_78%)] blur-[4px]"
            />

            {/* 2. 沙发后落地灯温暖呼吸光 */}
            <div
              aria-hidden
              className="duo-glow pointer-events-none absolute top-[28%] left-[60.5%] size-20 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(255,210,120,0.55),transparent_72%)]"
            />

            {/* 3. 茶几热茶杯上方极淡轻烟 */}
            <div
              aria-hidden
              className="pointer-events-none absolute top-[53%] left-[49.5%] flex gap-1.5"
            >
              <span className="duo-steam-idle block h-4 w-1 rounded-full bg-white/80 blur-[1px]" />
              <span
                className="duo-steam-idle block h-3.5 w-1 rounded-full bg-white/75 blur-[1px]"
                style={{ animationDelay: "1.3s" }}
              />
            </div>

            {/* 4. 右下角橘猫打盹 Zzz */}
            <span
              className="duo-zzz pointer-events-none absolute top-[73%] left-[84%] text-[12px] font-semibold text-ink-3"
              aria-hidden
            >
              Z
            </span>
            <span
              className="duo-zzz pointer-events-none absolute top-[70%] left-[87.5%] text-[9.5px] font-medium text-ink-3"
              style={{ animationDelay: "1.1s" }}
              aria-hidden
            >
              z
            </span>

            {/* 5. 如果已下单但还没开火，贴一张小便签提醒待做 */}
            {todo.length > 0 && (
              <div className="pointer-events-none absolute top-[18%] left-[36%] -translate-x-1/2 rounded-full border border-[#d6c7ad] bg-card/92 px-3 py-1 text-[11px] font-medium text-chili shadow-sm">
                待做 {todo.length} 道 · {todo[0].dish.name}
              </div>
            )}
          </>
        )}
      </div>

      <p className="px-4 pt-1.5 text-center text-[12px] text-ink-3">
        {statusSummary} · {sceneLine}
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

      {/* 面板底部：「我来点菜 / 我来做饭」自由切换自己身份，不强制改变对方 */}
      <div className="grid grid-cols-2 gap-2.5 px-4 pt-2.5">
        <button
          type="button"
          onClick={() => pickJob("order")}
          className={cn(
            "relative rounded-2xl border p-3 text-left transition active:scale-[0.98]",
            !iAmCook ? "border-accent bg-accent-soft/60" : "border-line bg-card",
          )}
        >
          {!iAmCook && <Check size={16} weight="bold" className="absolute top-2.5 right-2.5 text-accent" />}
          <ForkKnife size={19} className="text-ink-2" />
          <span className="mt-1 block font-display text-[15.5px] tracking-wide text-ink">我来点菜</span>
          <span className="mt-0.5 block text-[11px] text-ink-3">
            {!iAmCook ? "当前已选 · 下单自动通知对方" : "只切换你自己，不影响对方"}
          </span>
        </button>
        <button
          type="button"
          onClick={() => pickJob("cook")}
          className={cn(
            "relative rounded-2xl border p-3 text-left transition active:scale-[0.98]",
            iAmCook ? "border-accent bg-accent-soft/60" : "border-line bg-card",
          )}
        >
          {iAmCook && <Check size={16} weight="bold" className="absolute top-2.5 right-2.5 text-accent" />}
          <ChefHat size={19} className="text-ink-2" />
          <span className="mt-1 block font-display text-[15.5px] tracking-wide text-ink">我来做饭</span>
          <span className="mt-0.5 block text-[11px] text-ink-3">
            {iAmCook ? "当前已选 · 做菜进度通知对方" : "只切换你自己，不影响对方"}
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
