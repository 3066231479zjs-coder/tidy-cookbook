import { AuthGate } from "@/components/auth-gate";
import { TabBar } from "@/components/tab-bar";
import { TabsHost } from "@/components/tabs-host";
import { DuoHome } from "@/components/duo-home";

export default function TabsLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthGate>
      <div className="relative mx-auto flex min-h-dvh max-w-[520px] flex-col bg-paper shadow-[0_0_80px_rgba(0,0,0,0.06)]">
        <main className="relative z-10 flex flex-1 flex-col pb-[calc(3.625rem+env(safe-area-inset-bottom,0px))]">
          <DuoHome />
          <TabsHost />
          {children}
        </main>
        <TabBar />
      </div>
    </AuthGate>
  );
}
