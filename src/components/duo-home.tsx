"use client";

/**
 * 双人版：下拉「咱们家」+ 身份选择 + 通知横幅/通知中心。
 * 挂在 tabs layout 的 main 顶部、文档流内：通知和面板出现时把内容往下推，清掉恢复。
 * 顶栏不常驻角色按钮，分工只在这里定：我来点菜 / 我来做饭。
 */
import { useMemo, useRef, useState } from "react";
import { Bell, Check, ChefHat, ForkKnife, PencilSimple, X } from "@phosphor-icons/react";
import { toast } from "sonner";
import { getDish } from "@/data/dishes";
import { otherId, useDuo, useDuoPeople, type DuoNotification, type MemberId } from "@/lib/duo-store";
import { useCart } from "@/lib/store";
import { useTabs } from "@/lib/tab-store";
import { cn, haptic } from "@/lib/utils";

export function DuoHome() {
  const myId = useDuo((s) => s.myId);
  const [open, setOpen] = useState(false);
  const [centerOpen, setCenterOpen] = useState(false);
  const dragY = useRef<number | null>(null);

  return (
    <div className="relative z-30">
      {myId === null && <IdentityPicker />}
      <NotificationBanners onOpenCenter={() => setCenterOpen(true)} />

      {/* 下拉把手：点一下或往下拉展开咱们家 */}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onTouchStart={(e) => (dragY.current = e.touches[0].clientY)}
        onTouchMove={(e) => {
          if (dragY.current === null) return;
          const dy = e.touches[0].clientY - dragY.current;
          if (dy > 36 && !open) { setOpen(true); dragY.current = null; }
          if (dy < -36 && open) { setOpen(false); dragY.current = null; }
        }}
        onTouchEnd={() => (dragY.current = null)}
        className="flex w-full flex-col items-center gap-0.5 pt-2 pb-1 text-ink-3 active:opacity-70"
      >
        <span className="h-1 w-10 rounded-full bg-line-2" />
        <span className="text-[10px] tracking-[0.25em]">{open ? "收起" : "下拉看看咱们家"}</span>
      </button>

      <div
        className={cn(
          "grid transition-[grid-template-rows] duration-300 ease-out",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <div className="min-h-0 overflow-hidden">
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
  return (
    <div className="fixed inset-0 z-[70] grid place-items-center bg-ink/40 px-6">
      <div className="w-full max-w-[360px] rounded-2xl bg-paper p-5 shadow-xl">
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
                {names[m.id].slice(0, 1)}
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
                  renameMember("a", names.a);
                  renameMember("b", names.b);
                  chooseMe(m.id);
                  haptic(10);
                  toast(`好，这台手机认的是 ${names[m.id]}`);
                }}
                className="shrink-0 rounded-full bg-accent px-4 py-2 text-[13px] font-medium text-white active:scale-95"
              >
                我是{names[m.id]}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function HomePanel({ onClose, onOpenCenter }: { onClose: () => void; onOpenCenter: () => void }) {
  const { me, partner, cook, eater, iAmCook } = useDuoPeople();
  const setMyJob = useDuo((s) => s.setMyJob);
  const renameMember = useDuo((s) => s.renameMember);
  const chooseMe = useDuo((s) => s.chooseMe);
  const cookMarks = useDuo((s) => s.cookMarks);
  const meals = useCart((s) => s.meals);
  const setActiveTab = useTabs((s) => s.setActiveTab);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState<Record<MemberId, string>>({ a: me.name, b: partner.name });

  const meal = meals[0];
  const items = useMemo(
    () =>
      (meal?.items ?? []).map((it) => ({
        dish: getDish(it.dishId),
        status: cookMarks[`${meal.id}:${it.dishId}`]?.status ?? "todo",
      })).filter((x) => x.dish),
    [meal, cookMarks],
  );
  const todo = items.filter((x) => x.status === "todo");
  const cooking = items.filter((x) => x.status === "cooking");
  const served = items.filter((x) => x.status === "served");

  const pickJob = (job: "order" | "cook") => {
    haptic(10);
    setMyJob(job);
    toast(job === "cook" ? `好，${me.name} 做饭，${partner.name} 点菜` : `好，${me.name} 点菜，${partner.name} 做饭`);
    setActiveTab(job === "cook" ? "prep" : "draw");
    onClose();
  };

  return (
    <section aria-label="咱们家" className="pb-3">
      {/* 全覆盖底图：贴边铺满，上下渐变融入背景 */}
      <div className="relative -mx-0 overflow-hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/home-scene.jpg" alt="咱们家厨房餐厅" className="block aspect-[4/3] w-full object-cover" />
        <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-paper to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-paper to-transparent" />
        {/* 阳光 / 吊灯光晕 */}
        <div className="duo-sun pointer-events-none absolute top-0 right-0 h-40 w-40 bg-[radial-gradient(circle_at_top_right,rgba(255,214,120,0.55),transparent_70%)]" />
        <div className="duo-glow pointer-events-none absolute top-[16%] right-[24%] size-24 rounded-full bg-[radial-gradient(circle,rgba(255,190,90,0.5),transparent_70%)]" />
        {/* 炒锅蒸汽（约在画面左侧灶台上方） */}
        <div className="pointer-events-none absolute top-[34%] left-[30%] flex gap-1.5" aria-hidden>
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="duo-steam block h-8 w-1.5 rounded-full bg-white/90 blur-[2px]"
              style={{ animationDelay: `${i * 0.7}s`, opacity: cooking.length ? undefined : 0.35 }}
            />
          ))}
        </div>
        {/* 猫的 zzz */}
        <span className="duo-zzz pointer-events-none absolute bottom-[24%] left-[30%] text-[13px] text-ink-3" aria-hidden>z</span>
        <span className="duo-zzz pointer-events-none absolute bottom-[27%] left-[33%] text-[10px] text-ink-3" style={{ animationDelay: "1s" }} aria-hidden>z</span>
        {/* 已出餐时食客头顶爱心 */}
        {served.length > 0 && (
          <span className="duo-heart pointer-events-none absolute top-[30%] right-[18%] text-[16px] text-chili" aria-hidden>♥</span>
        )}

        <h2 className="absolute top-3 left-4 font-display text-[20px] tracking-wider text-ink drop-shadow-[0_1px_0_rgba(255,253,248,0.8)]">
          咱们家
        </h2>
        <div className="absolute top-3 right-3 flex gap-2">
          <button type="button" aria-label="通知中心" onClick={onOpenCenter} className="grid size-8 place-items-center rounded-full bg-card/90 text-ink-2 shadow-sm active:scale-95">
            <Bell size={16} />
          </button>
          <button
            type="button"
            aria-label="改昵称"
            onClick={() => { setDraft({ [me.id]: me.name, [partner.id]: partner.name } as Record<MemberId, string>); setRenaming((v) => !v); }}
            className="grid size-8 place-items-center rounded-full bg-card/90 text-ink-2 shadow-sm active:scale-95"
          >
            <PencilSimple size={15} />
          </button>
          <button type="button" aria-label="收起" onClick={onClose} className="grid size-8 place-items-center rounded-full bg-card/90 text-ink-2 shadow-sm active:scale-95">
            <X size={15} />
          </button>
        </div>

        {/* 状态标签 */}
        {todo.length > 0 && (
          <span className="absolute top-[52%] left-[8%] -rotate-3 rounded border border-dashed border-chili/50 bg-card/95 px-2 py-1 text-[11px] font-medium text-chili shadow-sm">
            待做 {todo.length} 道
          </span>
        )}
        {cooking.length > 0 && (
          <span className="absolute top-[38%] left-[36%] rounded-full bg-card/95 px-2.5 py-1 text-[11px] font-medium text-ink shadow-sm">
            在做 · {cooking[0].dish!.name}
          </span>
        )}
        {served.length > 0 && (
          <span className="absolute right-[10%] bottom-[16%] flex flex-wrap justify-end gap-1">
            {served.map((x) => (
              <span key={x.dish!.id} className="rounded-full bg-accent px-2 py-0.5 text-[10.5px] text-white shadow-sm">
                {x.dish!.name}
              </span>
            ))}
          </span>
        )}
      </div>

      <p className="px-4 pt-1 text-center text-[12.5px] text-ink-3">
        {items.length
          ? `${eater.name} 点菜 · ${cook.name} 做饭 · 已出餐 ${served.length}/${items.length}`
          : "厨房安安静静，点几道菜，家里就热闹了"}
      </p>

      {renaming && (
        <div className="mx-4 mt-3 space-y-2 rounded-card border border-line bg-card p-3">
          {[me, partner].map((m) => (
            <label key={m.id} className="flex items-center gap-2 text-[12.5px] text-ink-3">
              <span className="grid size-7 shrink-0 place-items-center rounded-full text-[11px] text-white" style={{ background: m.color }}>
                {m.name.slice(0, 1)}
              </span>
              <input
                value={draft[m.id]}
                onChange={(e) => setDraft((d) => ({ ...d, [m.id]: e.target.value }))}
                className="min-w-0 flex-1 rounded-full border border-line bg-paper px-3 py-1.5 text-[13px] text-ink outline-none"
              />
            </label>
          ))}
          <button
            type="button"
            onClick={() => {
              renameMember(me.id, draft[me.id]);
              renameMember(partner.id, draft[partner.id]);
              setRenaming(false);
              toast("昵称改好了");
            }}
            className="w-full rounded-full bg-accent py-2 text-[13px] font-medium text-white active:scale-[0.98]"
          >
            保存昵称
          </button>
        </div>
      )}

      <p className="px-4 pt-3 text-[13px] text-ink-2">今天你来干哪样？点一下就是你</p>
      <div className="grid grid-cols-2 gap-2.5 px-4 pt-2">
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
            {!iAmCook ? `正在用 · ${me.name} 点菜、${partner.name} 做饭` : `点了改成 ${me.name} 点菜、${partner.name} 做饭`}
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
            {iAmCook ? `正在用 · ${me.name} 做饭、${partner.name} 点菜` : `点了改成 ${me.name} 做饭、${partner.name} 点菜`}
          </span>
        </button>
      </div>
      <p className="px-4 pt-2.5 text-center text-[11px] text-ink-3">
        这台手机认的是 {me.name} ·{" "}
        <button type="button" className="text-accent active:opacity-70" onClick={() => chooseMe(otherId(me.id))}>
          我不是{me.name}，换人
        </button>
      </p>
    </section>
  );
}

/** 通知横幅：文档流占位、多条错位叠放、左右滑删除、点横幅跳转、「我知道了」清掉 */
function NotificationBanners({ onOpenCenter }: { onOpenCenter: () => void }) {
  const notifications = useDuo((s) => s.notifications);
  const myId = useDuo((s) => s.myId);
  const dismiss = useDuo((s) => s.dismissNotification);
  const setActiveTab = useTabs((s) => s.setActiveTab);
  const mine = notifications.filter((n) => !n.read && n.to === (myId ?? "a"));
  if (!mine.length) return null;
  const top = mine[0];
  return (
    <div className="px-4 pt-3">
      <div className="relative">
        {mine.slice(1, 3).map((n, i) => (
          <div
            key={n.id}
            aria-hidden
            className="absolute inset-x-0 top-0 h-full rounded-2xl border border-chili/25 bg-[#f7e9e2]"
            style={{ transform: `translateY(${(i + 1) * 5}px) scale(${1 - (i + 1) * 0.015})`, zIndex: 2 - i }}
          />
        ))}
        <BannerCard
          n={top}
          count={mine.length}
          onDismiss={() => dismiss(top.id)}
          onOpen={() => { dismiss(top.id); setActiveTab(top.tab); }}
          onOpenCenter={onOpenCenter}
        />
      </div>
      {mine.length > 1 && <div className="h-3" />}
    </div>
  );
}

function BannerCard({
  n, count, onDismiss, onOpen, onOpenCenter,
}: {
  n: DuoNotification;
  count: number;
  onDismiss: () => void;
  onOpen: () => void;
  onOpenCenter: () => void;
}) {
  const startX = useRef<number | null>(null);
  const [dx, setDx] = useState(0);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onTouchStart={(e) => (startX.current = e.touches[0].clientX)}
      onTouchMove={(e) => {
        if (startX.current !== null) setDx(e.touches[0].clientX - startX.current);
      }}
      onTouchEnd={() => {
        if (Math.abs(dx) > 70) onDismiss();
        setDx(0);
        startX.current = null;
      }}
      className="relative z-10 flex items-start gap-3 rounded-2xl border border-chili/35 bg-[#f9ede6] px-4 py-3 shadow-sm transition-transform"
      style={{ transform: `translateX(${dx}px)`, opacity: 1 - Math.min(Math.abs(dx) / 220, 0.6) }}
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-card text-chili">
        <Bell size={17} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14.5px] font-medium text-ink">{n.title}</span>
        <span className="mt-0.5 block text-[12px] leading-relaxed text-ink-2">{n.body}</span>
        {count > 1 && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onOpenCenter(); }}
            className="mt-1 text-[11px] font-medium text-chili active:opacity-70"
          >
            共 {count} 条，点开看全部
          </button>
        )}
      </span>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onDismiss(); }}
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
  const mine = notifications.filter((n) => n.to === (myId ?? "a"));
  return (
    <div className="fixed inset-0 z-[60] bg-ink/35" onClick={onClose}>
      <div
        className="absolute inset-x-0 bottom-0 mx-auto max-h-[80dvh] max-w-[520px] overflow-y-auto rounded-t-2xl bg-paper p-5"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 1.25rem)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-[18px] tracking-wider text-ink">通知</h2>
          <button type="button" onClick={() => { markRead(); onClose(); }} className="text-[12.5px] text-accent active:opacity-70">
            全部已读
          </button>
        </div>
        {mine.length === 0 ? (
          <p className="py-10 text-center text-[13px] text-ink-3">没有通知</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {mine.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => { dismiss(n.id); setActiveTab(n.tab); onClose(); }}
                  className={cn(
                    "w-full rounded-card border px-3.5 py-3 text-left active:bg-paper-2",
                    n.read ? "border-line bg-card opacity-70" : "border-chili/30 bg-[#f9ede6]",
                  )}
                >
                  <span className="block text-[14px] font-medium text-ink">{n.title}</span>
                  <span className="mt-0.5 block text-[12px] text-ink-2">{n.body}</span>
                  <span className="mt-1 block text-[10.5px] text-ink-3">
                    {new Date(n.at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
