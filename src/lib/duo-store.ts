"use client";

/**
 * 双人版状态层（慧厨时光·双人版改动）。
 *
 * Zustand persist 存 localStorage 做离线缓存，同时整包同步到自托管后端
 * （GET/PUT /api/duo + WebSocket 广播，见 server/app.py）；myId 只存本机不上传。
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Dish } from "@/data/types";
import { registerCustomDishes } from "@/data/dishes";
import { authHeaders } from "./auth-store";

export type MemberId = "a" | "b";
export type MemberMode = "order" | "cook";
export type Member = { id: MemberId; name: string; color: string };
export type CookStatus = "todo" | "cooking" | "served";
export type CookMark = { status: CookStatus; by: string; at: number };
export type DuoNotification = {
  id: string;
  to: MemberId;
  from: string;
  title: string;
  body: string;
  tab: "draw" | "menu" | "cart" | "prep" | "history";
  at: number;
  read: boolean;
};
export type InventoryItem = {
  id: string;
  name: string;
  qty: number;
  unit: string;
  step: number;
  categoryId: string;
};
export type InventoryCategory = { id: string; name: string };

export const TASTE_TAGS = ["微辣", "中辣", "不要辣", "少盐", "不要香菜", "多放醋"];
export const UNITS = [
  "克", "千克", "毫升", "升", "个", "根", "颗", "只", "片", "袋", "盒", "瓶", "罐", "包", "份",
];

const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

type DuoState = {
  members: Member[];
  /** 这台设备是谁；null = 还没选过，首次打开要选 */
  myId: MemberId | null;
  /** 兼容旧版字段（保留防旧数据解析失败） */
  cookId: MemberId;
  /** 每位成员各自当前的身份模式（互不强制覆盖，两人可同时点菜、同时做饭或各司其职） */
  memberModes: Record<MemberId, MemberMode>;
  inventoryCategories: InventoryCategory[];
  inventory: InventoryItem[];
  /** 自定义菜 + 对内置菜的编辑覆盖（同 id 覆盖） */
  customDishes: Dish[];
  hiddenDishIds: string[];
  deletedDishIds: string[];
  /** 点菜单里每道菜的口味备注：dishId -> 备注 */
  dishNotes: Record<string, string>;
  /** 整单备注（下单前） */
  mealNote: string;
  /** 已下单的备注：mealId -> { 整单备注, 每道菜备注 } */
  orderNotes: Record<string, { note: string; dishNotes: Record<string, string> }>;
  /** 出餐状态：`${mealId}:${dishId}` -> 状态 */
  cookMarks: Record<string, CookMark>;
  /** 已成功扣减库存的 mealId 列表，避免撤回重出重复扣减 */
  deductedMealIds: string[];
  notifications: DuoNotification[];

  chooseMe: (id: MemberId) => void;
  renameMember: (id: MemberId, name: string) => void;
  /** 我来点菜 / 我来做饭：仅切换当前设备自己的身份模式，不强制修改对方 */
  setMyJob: (job: MemberMode) => void;
  addInventoryCategory: (name: string) => void;
  renameInventoryCategory: (id: string, name: string) => void;
  deleteInventoryCategory: (id: string) => void;
  upsertInventory: (item: Omit<InventoryItem, "id"> & { id?: string }) => void;
  adjustInventory: (id: string, dir: 1 | -1) => void;
  deleteInventory: (id: string) => void;
  /** 买到加入库存：同名同单位累加，没有就新建 */
  addBoughtToInventory: (name: string, qty: number, unit: string) => void;
  /** 出餐扣减：先按归一单位合并，全部够才扣，不足返回缺口清单且不扣任何一项 */
  deductInventory: (needs: { name: string; qty: number; unit: string }[]) => { ok: boolean; missing: string[] };
  markMealDeducted: (mealId: string) => void;
  saveDish: (dish: Dish) => void;
  setDishHidden: (dishId: string, hidden: boolean) => void;
  deleteDish: (dishId: string) => void;
  setDishNote: (dishId: string, note: string) => void;
  setMealNote: (note: string) => void;
  saveOrderNotes: (mealId: string, orderedDishIds?: string[]) => void;
  setCookStatus: (mealId: string, dishId: string, status: CookStatus, by: string) => void;
  notify: (n: Omit<DuoNotification, "id" | "at" | "read">) => void;
  dismissNotification: (id: string) => void;
  markNotificationsRead: () => void;
};

export const memberOf = (s: DuoState, id: MemberId) => s.members.find((m) => m.id === id)!;
export const otherId = (id: MemberId): MemberId => (id === "a" ? "b" : "a");

export function getMyDuoName(): string {
  const s = useDuo.getState();
  return s.members.find((m) => m.id === (s.myId ?? "a"))?.name ?? "我";
}

const DEFAULT_CATEGORIES: InventoryCategory[] = [
  { id: "meat", name: "肉类" },
  { id: "veggie", name: "蔬菜" },
  { id: "seasoning", name: "调料" },
  { id: "fruit", name: "水果" },
  { id: "staple", name: "主食" },
  { id: "other", name: "其他" },
];

/** 单位归一：g/克、kg/千克、ml/毫升、L/升 互认，换算到克/毫升比大小 */
export function normalizeUnit(unit: string): { base: string; factor: number } {
  const u = unit.trim().toLowerCase();
  if (["g", "克"].includes(u)) return { base: "克", factor: 1 };
  if (["kg", "千克", "公斤"].includes(u)) return { base: "克", factor: 1000 };
  if (["ml", "毫升"].includes(u)) return { base: "毫升", factor: 1 };
  if (["l", "升"].includes(u)) return { base: "毫升", factor: 1000 };
  return { base: unit.trim(), factor: 1 };
}

export const useDuo = create<DuoState>()(
  persist(
    (set, get) => ({
      members: [
        { id: "a", name: "我", color: "#2e6349" },
        { id: "b", name: "TA", color: "#a4381f" },
      ],
      myId: null,
      cookId: "b",
      memberModes: { a: "order", b: "cook" },
      inventoryCategories: DEFAULT_CATEGORIES,
      inventory: [],
      customDishes: [],
      hiddenDishIds: [],
      deletedDishIds: [],
      dishNotes: {},
      mealNote: "",
      orderNotes: {},
      cookMarks: {},
      deductedMealIds: [],
      notifications: [],

      chooseMe: (id) => set({ myId: id }),
      renameMember: (id, name) =>
        set((s) => ({
          members: s.members.map((m) => (m.id === id ? { ...m, name: name.trim() || m.name } : m)),
        })),
      setMyJob: (job) => {
        const s = get();
        const me = s.myId ?? "a";
        set({
          memberModes: { ...(s.memberModes ?? { a: "order", b: "cook" }), [me]: job },
          ...(job === "cook" ? { cookId: me } : {}),
        });
      },
      addInventoryCategory: (name) =>
        set((s) => ({ inventoryCategories: [...s.inventoryCategories, { id: uid(), name }] })),
      renameInventoryCategory: (id, name) =>
        set((s) => ({
          inventoryCategories: s.inventoryCategories.map((c) => (c.id === id ? { ...c, name } : c)),
        })),
      deleteInventoryCategory: (id) =>
        set((s) => ({
          inventoryCategories: s.inventoryCategories.filter((c) => c.id !== id),
          inventory: s.inventory.map((i) => (i.categoryId === id ? { ...i, categoryId: "other" } : i)),
        })),
      upsertInventory: (item) =>
        set((s) => ({
          inventory: item.id
            ? s.inventory.map((i) => (i.id === item.id ? { ...item, qty: Math.max(0, item.qty), id: item.id } : i))
            : [...s.inventory, { ...item, qty: Math.max(0, item.qty), id: uid() }],
        })),
      adjustInventory: (id, dir) =>
        set((s) => ({
          inventory: s.inventory.map((i) =>
            i.id === id ? { ...i, qty: Math.max(0, +(i.qty + dir * i.step).toFixed(3)) } : i,
          ),
        })),
      deleteInventory: (id) => set((s) => ({ inventory: s.inventory.filter((i) => i.id !== id) })),
      addBoughtToInventory: (name, qty, unit) => {
        const s = get();
        const { base, factor } = normalizeUnit(unit);
        const exist = s.inventory.find(
          (i) => i.name === name && normalizeUnit(i.unit).base === base,
        );
        if (exist) {
          const ef = normalizeUnit(exist.unit).factor;
          get().upsertInventory({ ...exist, qty: +(exist.qty + (qty * factor) / ef).toFixed(3) });
        } else {
          get().upsertInventory({
            name,
            qty: +(qty * factor).toFixed(3),
            unit: base,
            step: base === "克" || base === "毫升" ? 50 : 1,
            categoryId: "other",
          });
        }
      },
      deductInventory: (needs) => {
        const s = get();
        // 先按 食材名 + 归一基础单位 合并总用量，防止同食材不同写法漏算或重复扣
        const merged = new Map<string, { name: string; base: string; need: number }>();
        for (const n of needs) {
          if (!n.unit || !Number.isFinite(n.qty) || n.qty <= 0) continue;
          const { base, factor } = normalizeUnit(n.unit);
          const key = `${n.name}|${base}`;
          const prev = merged.get(key);
          const add = n.qty * factor;
          merged.set(key, prev ? { ...prev, need: +(prev.need + add).toFixed(3) } : { name: n.name, base, need: +add.toFixed(3) });
        }
        const missing: string[] = [];
        const plan = new Map<string, number>();
        for (const { name, base, need } of merged.values()) {
          const item = s.inventory.find(
            (i) => i.name === name && normalizeUnit(i.unit).base === base,
          );
          const ef = item ? normalizeUnit(item.unit).factor : 1;
          const have = item ? +(item.qty * ef).toFixed(3) : 0;
          if (!item || have + 1e-6 < need) {
            const gap = +(Math.max(0, need - have)).toFixed(3);
            missing.push(`${name} 缺 ${gap}${base}（需 ${need}${base}，有 ${have}${base}）`);
          } else {
            plan.set(item.id, Math.max(0, +(item.qty - need / ef).toFixed(3)));
          }
        }
        if (missing.length) return { ok: false, missing };
        set((st) => ({
          inventory: st.inventory.map((i) => (plan.has(i.id) ? { ...i, qty: plan.get(i.id)! } : i)),
        }));
        return { ok: true, missing: [] };
      },
      markMealDeducted: (mealId) =>
        set((s) => ({
          deductedMealIds: s.deductedMealIds.includes(mealId)
            ? s.deductedMealIds
            : [...s.deductedMealIds, mealId].slice(-100),
        })),
      saveDish: (dish) => {
        set((s) => ({
          customDishes: [...s.customDishes.filter((d) => d.id !== dish.id), dish],
          hiddenDishIds: s.hiddenDishIds.filter((id) => id !== dish.id),
          deletedDishIds: s.deletedDishIds.filter((id) => id !== dish.id),
        }));
        registerCustomDishes(get().customDishes);
      },
      setDishHidden: (dishId, hidden) =>
        set((s) => ({
          hiddenDishIds: hidden
            ? [...new Set([...s.hiddenDishIds, dishId])]
            : s.hiddenDishIds.filter((id) => id !== dishId),
        })),
      deleteDish: (dishId) => {
        set((s) => ({
          customDishes: s.customDishes.filter((d) => d.id !== dishId),
          deletedDishIds: [...new Set([...s.deletedDishIds, dishId])],
          hiddenDishIds: s.hiddenDishIds.filter((id) => id !== dishId),
        }));
        registerCustomDishes(get().customDishes);
      },
      setDishNote: (dishId, note) =>
        set((s) => ({ dishNotes: { ...s.dishNotes, [dishId]: note } })),
      setMealNote: (note) => set({ mealNote: note }),
      saveOrderNotes: (mealId, orderedDishIds) => {
        const s = get();
        const prev = s.orderNotes[mealId] ?? { note: "", dishNotes: {} };
        const pickedDishNotes: Record<string, string> = {};
        const remainDishNotes: Record<string, string> = {};
        for (const [id, note] of Object.entries(s.dishNotes)) {
          const clean = note.trim();
          if (!orderedDishIds || orderedDishIds.includes(id)) {
            if (clean) pickedDishNotes[id] = clean;
          } else if (clean) {
            remainDishNotes[id] = note;
          }
        }
        const incomingNote = s.mealNote.trim();
        const mergedNote = [prev.note, incomingNote].filter(Boolean).join("；");
        set({
          orderNotes: {
            ...s.orderNotes,
            [mealId]: {
              note: mergedNote,
              dishNotes: { ...prev.dishNotes, ...pickedDishNotes },
            },
          },
          mealNote: "",
          dishNotes: remainDishNotes,
        });
      },
      setCookStatus: (mealId, dishId, status, by) =>
        set((s) => ({
          cookMarks: {
            ...s.cookMarks,
            [`${mealId}:${dishId}`]: { status, by, at: Date.now() },
          },
        })),
      notify: (n) =>
        set((s) => ({
          notifications: [{ ...n, id: uid(), at: Date.now(), read: false }, ...s.notifications].slice(0, 60),
        })),
      dismissNotification: (id) =>
        set((s) => ({ notifications: s.notifications.filter((n) => n.id !== id) })),
      markNotificationsRead: () =>
        set((s) => ({ notifications: s.notifications.map((n) => ({ ...n, read: true })) })),
    }),
    {
      name: "hui-chu-duo",
      version: 3,
      migrate: (old) => {
        const o = (old ?? {}) as Partial<DuoState>;
        const legacyCook: MemberId = o.cookId === "a" ? "a" : "b";
        return {
          ...o,
          memberModes: o.memberModes ?? {
            a: legacyCook === "a" ? "cook" : "order",
            b: legacyCook === "b" ? "cook" : "order",
          },
          deductedMealIds: Array.isArray(o.deductedMealIds) ? o.deductedMealIds : [],
        } as DuoState;
      },
      onRehydrateStorage: () => (state) => {
        if (state) registerCustomDishes(state.customDishes);
      },
    },
  ),
);

/** 当前设备的人 / 对方 / 双方各自独立的点菜或做饭模式 */
export function useDuoPeople() {
  const members = useDuo((s) => s.members);
  const myId = useDuo((s) => s.myId);
  const memberModes = useDuo((s) => s.memberModes);
  const me = members.find((m) => m.id === (myId ?? "a"))!;
  const partner = members.find((m) => m.id !== me.id)!;
  const myMode: MemberMode = memberModes?.[me.id] ?? "order";
  const partnerMode: MemberMode = memberModes?.[partner.id] ?? "cook";
  const iAmCook = myMode === "cook";
  const label = (m: MemberMode) => (m === "cook" ? "做饭" : "点菜");
  const statusSummary = `${me.name}${label(myMode)} · ${partner.name}${label(partnerMode)}`;
  return {
    members,
    myId,
    me,
    partner,
    myMode,
    partnerMode,
    iAmCook,
    statusSummary,
    cook: iAmCook ? me : partner,
    eater: iAmCook ? partner : me,
  };
}

// ── 服务端同步（自托管后端 /api/duo）──
const SYNC_FIELDS = [
  "members", "cookId", "memberModes", "inventoryCategories", "inventory", "customDishes",
  "hiddenDishIds", "deletedDishIds", "dishNotes", "mealNote", "orderNotes",
  "cookMarks", "deductedMealIds", "notifications",
] as const;
type DuoPayload = Pick<DuoState, (typeof SYNC_FIELDS)[number]>;
const clientId = uid();
let applyingRemote = false;
let hydratedFromServer = false;
let pendingDirtyBeforeHydrate = false;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let lastPayloadJson = "";

function payloadOf(s: DuoState): DuoPayload {
  const out = {} as Record<string, unknown>;
  for (const k of SYNC_FIELDS) out[k] = s[k];
  return out as DuoPayload;
}

async function pushDuo() {
  const payload = payloadOf(useDuo.getState());
  const payloadJson = JSON.stringify(payload);
  if (payloadJson === lastPayloadJson) return;
  const body = JSON.stringify({ state: payload, clientId });
  try {
    const r = await fetch("/api/duo", {
      method: "PUT",
      credentials: "same-origin",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body,
    });
    if (r.ok) lastPayloadJson = payloadJson;
  } catch {
    /* 离线先存本地，下次变更再推 */
  }
}

function schedulePush() {
  if (applyingRemote) return;
  const currentJson = JSON.stringify(payloadOf(useDuo.getState()));
  // 只改了本机 myId（不在 SYNC_FIELDS 中），不触发推送
  if (currentJson === lastPayloadJson) return;
  if (!hydratedFromServer) {
    pendingDirtyBeforeHydrate = true;
    return;
  }
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void pushDuo(), 300);
}

/** WebSocket 收到对方的双人状态 */
export function handleDuoRemote(state: unknown, from: string) {
  if (from === clientId || !state || typeof state !== "object") return;
  applyingRemote = true;
  try {
    const raw = state as Record<string, unknown>;
    const patch = {} as Record<string, unknown>;
    for (const k of SYNC_FIELDS) {
      if (k in raw) patch[k] = raw[k];
    }
    // 兼容远端尚未存过 memberModes 的旧快照：按 cookId 推一次初始值
    if (!("memberModes" in raw) && "cookId" in raw) {
      const legacyCook = raw.cookId === "a" ? "a" : "b";
      patch.memberModes = {
        a: legacyCook === "a" ? "cook" : "order",
        b: legacyCook === "b" ? "cook" : "order",
      };
    }
    useDuo.setState(patch as Partial<DuoState>);
    registerCustomDishes(useDuo.getState().customDishes);
    lastPayloadJson = JSON.stringify(payloadOf(useDuo.getState()));
    hydratedFromServer = true;
  } finally {
    applyingRemote = false;
  }
}

/** 登录后启动：先拉服务端状态（避免新设备空状态覆盖服务端），之后本地变更自动推送 */
export function startDuoSync() {
  hydratedFromServer = false;
  pendingDirtyBeforeHydrate = false;
  lastPayloadJson = JSON.stringify(payloadOf(useDuo.getState()));

  void (async () => {
    try {
      const r = await fetch("/api/duo", { credentials: "same-origin", headers: authHeaders() });
      if (r.ok) {
        const { state } = (await r.json()) as { state: DuoPayload | null };
        if (state) {
          handleDuoRemote(state, "server");
        } else {
          hydratedFromServer = true;
          lastPayloadJson = "";
          void pushDuo();
        }
      } else {
        hydratedFromServer = true;
      }
    } catch {
      hydratedFromServer = true;
    }
    if (hydratedFromServer && pendingDirtyBeforeHydrate) {
      pendingDirtyBeforeHydrate = false;
      void pushDuo();
    }
  })();

  return useDuo.subscribe(schedulePush);
}
