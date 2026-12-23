"use client";

import { create } from "zustand";

export type PrepSeg = "dishes" | "shop" | "stock";

type PrepUi = {
  /** 备菜页分段：默认进「待做」 */
  seg: PrepSeg;
  setSeg: (seg: PrepSeg) => void;
};

export const usePrepUi = create<PrepUi>()((set) => ({
  seg: "dishes",
  setSeg: (seg) => set({ seg }),
}));
