"use client";

/**
 * 双人版状态层（慧厨时光·双人版改动）。
 *
 * 原项目的数据层是 Cloudflare D1 + Durable Objects（点菜单/订单实时同步），
 * 双人版新增的身份、分工、库存、出餐状态、通知、备注、菜品增删改落在这里：
 * Zustand persist 存 localStorage 做离线缓存，同时整包同步到自托管后端
 * （GET/PUT /api/duo + WebSocket 广播，见 server/app.py）；myId 只存本机不上传。
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Dish } from "@/data/types";
import { registerCustomDishes } from "@/data/dishes";
import { authHeaders } from "./auth-store";

export type MemberId = "a" | "b";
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
export const UNITS = ["克", "千克", "毫升", "升", "个", "根", "颗", "只", "片", "袋", "盒", "瓶", "罐", "包", "份", "勺"];

const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

type DuoState = {
  members: Member[];
  /** 这台设备是谁；null = 还没选过，首次打开要选 */
  myId: MemberId | null;
  /** 谁做饭；另一个自动点菜。名字绑在人身上，只换分工 */
  cookId: MemberId;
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
  notifications: DuoNotification[];

  chooseMe: (id: MemberId) => void;
  renameMember: (id: MemberId, name: string) => void;
  /** 我来点菜 / 我来做饭：只改分工 */
  setMyJob: (job: "order" | "cook") => void;
  addInventoryCategory: (name: string) => void;
  renameInventoryCategory: (id: string, name: string) => void;
  deleteInventoryCategory: (id: string) => void;
  upsertInventory: (item: Omit<InventoryItem, "id"> & { id?: string }) => void;
  adjustInventory: (id: string, dir: 1 | -1) => void;
  deleteInventory: (id: string) => void;
  /** 买到加入库存：同名同单位累加，没有就新建 */
  addBoughtToInventory: (name: string, qty: number, unit: string) => void;
  /** 出餐扣减：全部够才扣，不足返回缺口清单且不扣任何一项 */
  deductInventory: (needs: { name: string; qty: number; unit: string }[]) => { ok: boolean; missing: string[] };
  saveDish: (dish: Dish) => void;
  setDishHidden: (dishId: string, hidden: boolean) => void;
  deleteDish: (dishId: string) => void;
  setDishNote: (dishId: string, note: string) => void;
  setMealNote: (note: string) => void;
  saveOrderNotes: (mealId: string) => void;
  setCookStatus: (mealId: string, dishId: string, status: CookStatus, by: string) => void;
  notify: (n: Omit<DuoNotification, "id" | "at" | "read">) => void;
  dismissNotification: (id: string) => void;
  markNotificationsRead: () => void;
};

export const memberOf = (s: DuoState, id: MemberId) => s.members.find((m) => m.id === id)!;
export const otherId = (id: MemberId): MemberId => (id === "a" ? "b" : "a");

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
      inventoryCategories: DEFAULT_CATEGORIES,
      inventory: [],
      customDishes: [],
      hiddenDishIds: [],
      deletedDishIds: [],
      dishNotes: {},
      mealNote: "",
      orderNotes: {},
      cookMarks: {},
      notifications: [],

      chooseMe: (id) => set({ myId: id }),
      renameMember: (id, name) =>
        set((s) => ({
          members: s.members.map((m) => (m.id === id ? { ...m, name: name.trim() || m.name } : m)),
        })),
      setMyJob: (job) => {
        const s = get();
        const me = s.myId ?? "a";
        set({ cookId: job === "cook" ? me : otherId(me) });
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
            ? s.inventory.map((i) => (i.id === item.id ? { ...item, id: item.id } : i))
            : [...s.inventory, { ...item, id: uid() }],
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
            qty,
            unit: base,
            step: base === "克" || base === "毫升" ? 50 : 1,
            categoryId: "other",
          });
        }
      },
      deductInventory: (needs) => {
        const s = get();
        const missing: string[] = [];
        const plan: { id: string; qty: number }[] = [];
        for (const n of needs) {
          const { base, factor } = normalizeUnit(n.unit);
          const need = n.qty * factor;
          const item = s.inventory.find(
            (i) => i.name === n.name && normalizeUnit(i.unit).base === base,
          );
          const have = item ? item.qty * normalizeUnit(item.unit).factor : 0;
          if (!item || have < need) {
            missing.push(`${n.name} 需要 ${need}${base}，家里有 ${have}${base}`);
          } else {
            plan.push({ id: item.id, qty: +(item.qty - need / normalizeUnit(item.unit).factor).toFixed(3) });
          }
        }
        if (missing.length) return { ok: false, missing };
        set((st) => ({
          inventory: st.inventory.map((i) => {
            const p = plan.find((x) => x.id === i.id);
            return p ? { ...i, qty: p.qty } : i;
          }),
        }));
        return { ok: true, missing: [] };
      },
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
      saveOrderNotes: (mealId) => {
        const s = get();
        set({
          orderNotes: {
            ...s.orderNotes,
            [mealId]: { note: s.mealNote, dishNotes: { ...s.dishNotes } },
          },
          mealNote: "",
          dishNotes: {},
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
      version: 1,
      onRehydrateStorage: () => (state) => {
        if (state) registerCustomDishes(state.customDishes);
      },
    },
  ),
);

/** 当前设备的人 / 对方 / 做饭的人 / 点菜的人 */
export function useDuoPeople() {
  const members = useDuo((s) => s.members);
  const myId = useDuo((s) => s.myId);
  const cookId = useDuo((s) => s.cookId);
  const me = members.find((m) => m.id === (myId ?? "a"))!;
  const partner = members.find((m) => m.id !== me.id)!;
  const cook = members.find((m) => m.id === cookId)!;
  const eater = members.find((m) => m.id !== cookId)!;
  return { members, myId, me, partner, cook, eater, iAmCook: cook.id === me.id };
}

// ── 服务端同步（自托管后端 /api/duo）──
const SYNC_FIELDS = [
  "members", "cookId", "inventoryCategories", "inventory", "customDishes",
  "hiddenDishIds", "deletedDishIds", "dishNotes", "mealNote", "orderNotes",
  "cookMarks", "notifications",
] as const;
type DuoPayload = Pick<DuoState, (typeof SYNC_FIELDS)[number]>;
const clientId = uid();
let applyingRemote = false;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let lastPushed = "";

function payloadOf(s: DuoState): DuoPayload {
  const out = {} as Record<string, unknown>;
  for (const k of SYNC_FIELDS) out[k] = s[k];
  return out as DuoPayload;
}

async function pushDuo() {
  const payload = payloadOf(useDuo.getState());
  const body = JSON.stringify({ state: payload, clientId });
  if (body === lastPushed) return;
  try {
    const r = await fetch("/api/duo", {
      method: "PUT", credentials: "same-origin",
      headers: authHeaders({ "Content-Type": "application/json" }), body,
    });
    if (r.ok) lastPushed = body;
  } catch { /* 离线先存本地，下次变更再推 */ }
}

function schedulePush() {
  if (applyingRemote) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void pushDuo(), 400);
}

/** WebSocket 收到对方的双人状态 */
export function handleDuoRemote(state: unknown, from: string) {
  if (from === clientId || !state || typeof state !== "object") return;
  applyingRemote = true;
  try {
    const patch = {} as Record<string, unknown>;
    for (const k of SYNC_FIELDS) {
      if (k in (state as Record<string, unknown>)) patch[k] = (state as Record<string, unknown>)[k];
    }
    useDuo.setState(patch as Partial<DuoState>);
    registerCustomDishes(useDuo.getState().customDishes);
    lastPushed = JSON.stringify({ state: payloadOf(useDuo.getState()), clientId });
  } finally {
    applyingRemote = false;
  }
}

/** 登录后启动：先拉服务端状态（没有就把本地推上去），之后本地变更自动推送 */
export function startDuoSync() {
  void (async () => {
    try {
      const r = await fetch("/api/duo", { credentials: "same-origin", headers: authHeaders() });
      if (r.ok) {
        const { state } = (await r.json()) as { state: DuoPayload | null };
        if (state) handleDuoRemote(state, "server");
        else void pushDuo();
      }
    } catch { /* 离线用本地缓存 */ }
  })();
  return useDuo.subscribe(schedulePush);
}
