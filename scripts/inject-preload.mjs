/**
 * 构建后处理 out/ 下的 HTML：在 <head> 里为首屏 JS 加 <link rel="preload">。
 *
 * 同时注入：
 * 1. EARLY_ME：提前发出 /api/me，与首屏 JS 下载并行；
 * 2. CSS_RECOVER：若手机浏览器因缓存旧 HTML 导致旧哈希样式表 404，自动带防循环标记强制刷新一次，避免整页退化成无样式 HTML。
 *
 * 用法: node scripts/inject-preload.mjs（已挂在 pnpm build 末尾）
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = new URL("../out/", import.meta.url).pathname;

function* htmlFiles(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) {
      if (f === "_next") continue;
      yield* htmlFiles(p);
    } else if (f.endsWith(".html")) yield p;
  }
}

const EARLY_ME = `<script data-tc-early="">(function(){try{var t=null;try{t=localStorage.getItem("tc-token")}catch(e){}var h={};if(t)h.Authorization="Bearer "+t;window.__tcMe=fetch("/api/me",{credentials:"same-origin",headers:h})}catch(e){}})()</script>`;

const CSS_RECOVER = `<script data-tc-css-guard="">(function(){try{var K="tc-css-reload";window.addEventListener("error",function(e){var el=e&&e.target;if(el&&el.tagName==="LINK"&&el.rel==="stylesheet"){try{if(sessionStorage.getItem(K)==="1")return;sessionStorage.setItem(K,"1")}catch(x){}var u=new URL(location.href);u.searchParams.set("_v",String(Date.now()));location.replace(u.toString())}},true);window.addEventListener("load",function(){try{sessionStorage.removeItem(K)}catch(x){}})}catch(e){}})()</script>`;

let pages = 0;
for (const file of htmlFiles(OUT)) {
  let html = readFileSync(file, "utf8");
  if (html.includes("data-tc-preload")) continue; // 幂等
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+\.js)"[^>]*>/g)]
    .filter((m) => !/noModule/i.test(m[0]))
    .map((m) => m[1]);
  const already = new Set(
    [...html.matchAll(/<link[^>]*rel="preload"[^>]*href="([^"]+)"/g)].map((m) => m[1]),
  );
  const links = [...new Set(scripts)]
    .filter((s) => !already.has(s))
    .map((s) => `<link rel="preload" as="script" href="${s}" data-tc-preload=""/>`)
    .join("");
  html = html.replace(/<head>/, `<head>${CSS_RECOVER}${EARLY_ME}${links}`);
  writeFileSync(file, html);
  pages++;
}
console.log(`✓ 首屏 JS 预加载与样式自愈已注入 ${pages} 个页面`);
