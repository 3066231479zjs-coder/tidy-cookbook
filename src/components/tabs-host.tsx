"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { AnimatePresence } from "motion/react";
import { getTabFromPath, useTabs } from "@/lib/tab-store";
import { useLeaderboard } from "@/lib/ui-store";
import { DrawView } from "./draw-view";
import { MenuView } from "./menu-view";
import { CartView } from "./cart-view";
import { PrepView } from "./prep-view";
import { HistoryView } from "./history-view";
import { DishSheet } from "./dish-sheet";
import { CustomOptionDrawer } from "./custom-option-drawer";
import { MealEditSheet } from "./meal-edit-sheet";
import { Leaderboard } from "./leaderboard";

export function TabsHost() {
  const pathname = usePathname();
  const activeTab = useTabs((s) => s.activeTab);
  const mountedTabs = useTabs((s) => s.mountedTabs);
  const setActiveTab = useTabs((s) => s.setActiveTab);
  const initFromPath = useTabs((s) => s.initFromPath);
  const warmupAllTabs = useTabs((s) => s.warmupAllTabs);

  const boardOpen = useLeaderboard((s) => s.open);
  const boardMounted = useLeaderboard((s) => s.mounted);
  const hideBoard = useLeaderboard((s) => s.hide);
  const pendingTab = useRef<"cart" | null>(null);

  const [initialPath] = useState(() => pathname);

  useEffect(() => {
    initFromPath(initialPath);
  }, [initFromPath, initialPath]);

  useEffect(() => {
    const runWarmup = () => {
      warmupAllTabs();
    };
    if (typeof window !== "undefined") {
      if ("requestIdleCallback" in window) {
        const id = window.requestIdleCallback(runWarmup, { timeout: 3000 });
        return () => window.cancelIdleCallback(id);
      } else {
        const timer = setTimeout(runWarmup, 1500);
        return () => clearTimeout(timer);
      }
    }
  }, [warmupAllTabs]);

  useEffect(() => {
    const onPopState = () => {
      const tab = getTabFromPath(window.location.pathname);
      setActiveTab(tab, false);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [setActiveTab]);

  const initialTab = getTabFromPath(initialPath);

  return (
    <>
      {/* 抽菜 (draw)：flex-1 撑满顶部手柄与底部导航之间的全部剩余视口高度，杜绝底部留白 */}
      {(mountedTabs.draw || activeTab === "draw" || initialTab === "draw") && (
        <div className={activeTab === "draw" ? "flex flex-1 flex-col" : "hidden"}>
          <DrawView />
        </div>
      )}

      {/* 菜单 (menu) */}
      {(mountedTabs.menu || activeTab === "menu" || initialTab === "menu") && (
        <div className={activeTab === "menu" ? "block" : "hidden"}>
          <MenuView />
        </div>
      )}

      {/* 点菜单 (cart) */}
      {(mountedTabs.cart || activeTab === "cart" || initialTab === "cart") && (
        <div className={activeTab === "cart" ? "flex flex-1 flex-col" : "hidden"}>
          <CartView />
        </div>
      )}

      {/* 备菜 (prep) */}
      {(mountedTabs.prep || activeTab === "prep" || initialTab === "prep") && (
        <div className={activeTab === "prep" ? "flex flex-1 flex-col" : "hidden"}>
          <PrepView />
        </div>
      )}

      {/* 订单 (history) */}
      {(mountedTabs.history || activeTab === "history" || initialTab === "history") && (
        <div className={activeTab === "history" ? "flex flex-1 flex-col" : "hidden"}>
          <HistoryView />
        </div>
      )}

      {/* 全局唯一详情抽屉、自选定制抽屉、订单编辑面板与排行榜 */}
      <DishSheet />
      <CustomOptionDrawer />
      <MealEditSheet />

      {boardMounted &&
        typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence
            onExitComplete={() => {
              if (pendingTab.current) {
                const t = pendingTab.current;
                pendingTab.current = null;
                setTimeout(() => setActiveTab(t), 150);
              }
            }}
          >
            {boardOpen && (
              <Leaderboard
                onClose={hideBoard}
                onGoCart={() => {
                  pendingTab.current = "cart";
                  hideBoard();
                }}
              />
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}
