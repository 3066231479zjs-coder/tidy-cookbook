"use client";

import { useState } from "react";
import Image from "next/image";
import { setToken, useAuth, type Me } from "@/lib/auth-store";
import { cn } from "@/lib/utils";


export function LoginCard() {
  const setMe = useAuth((s) => s.setMe);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      const r = await fetch(`/api/login`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = (await r.json()) as { user?: Me; token?: string; error?: string };
      if (!r.ok || !data.user) {
        setErr(data.error ?? "出错了，请重试");
        return;
      }
      setToken(data.token ?? null);
      setMe(data.user);
    } catch {
      setErr("无法连接服务器");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-dvh place-items-center bg-paper px-6">
      <div className="w-full max-w-[320px]">
        <h1 className="flex items-center gap-2 font-display text-[26px] tracking-wide text-ink">
          <Image src="/logo-mark.webp" alt="" width={42} height={32} priority />
          慧厨时光
        </h1>
        <p className="mt-2 text-[11.5px] leading-relaxed text-ink-3">
          两人共用同一个厨房口令，名字填自己的就行，第一次填会自动建好
        </p>

        <form onSubmit={submit} className="mt-7 flex flex-col gap-2.5">
          <Field
            label="你的名字"
            value={username}
            onChange={setUsername}
            autoComplete="username"
          />
          <Field
            label="厨房口令"
            value={password}
            onChange={setPassword}
            type="password"
            autoComplete="current-password"
          />

          {err && <p className="px-1 text-[11px] text-chili">{err}</p>}

          <button
            type="submit"
            disabled={busy || !username || !password}
            className={cn(
              "mt-2 h-11 rounded-full bg-accent text-[14px] tracking-wider text-white transition",
              "active:scale-[0.98] disabled:opacity-40",
            )}
          >
            {busy ? "请稍候…" : "进入厨房"}
          </button>
        </form>

      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  autoComplete,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  autoComplete?: string;
}) {
  return (
    <label className="flex items-center gap-3 rounded-xl border border-line bg-card px-3.5 py-2.5">
      <span className="w-[56px] shrink-0 whitespace-nowrap text-[12px] text-ink-3">{label}</span>
      <input
        type={type}
        value={value}
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect="off"
        onChange={(e) => onChange(e.target.value)}
        className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-3"
      />
    </label>
  );
}
