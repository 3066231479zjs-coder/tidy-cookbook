/**
 * 构建后处理 out/_next/static/chunks/*.css：
 * 让 Tailwind CSS v4 产物在国产手机内置浏览器 / 旧版 Android WebView /
 * 微信 X5 / 夸克 U4 / 旧版 Safari（Chromium < 111 / Safari < 16.2）下也能 100% 正常渲染。
 *
 * 处理内容（全部保持与现代浏览器像素级一致的级联顺序）：
 * 1. 按原顺序解包顶层 @layer（properties → theme → base → utilities），移除空 @layer components;
 * 2. 将 ::backdrop 从全局 reset 选择器列表中拆出，避免旧 WebView 因未知伪元素丢弃整条 box-sizing/margin/padding 重置；
 * 3. 无条件初始化 --tw-* 自定义属性（替代 @supports 条件包裹），兼容不支持 @property 的内核；
 * 4. 将 color-mix(in oklab|srgb, var(--color-X) P%, transparent) 精确展开为 rgba(r,g,b,alpha)，
 *    并解包对应的 @supports (color:color-mix(...)) 包裹；
 * 5. 为所有 dvh 声明补前置 vh 兜底；
 * 6. 为 inset / inset-inline / inset-block / margin-inline / padding-inline 等逻辑属性补前置物理属性兜底；
 * 7. 解除 .space-y-* / .divide-* 外层的 :where(...) 包裹以兼容 Chromium < 88；
 * 8. 追加 @supports not (translate: 0) 块，为独立 translate/scale/rotate 提供 transform 兜底且不与现代内核重复叠加。
 *
 * 用法: node scripts/compat-css.mjs（已挂在 pnpm build 末尾）
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = fileURLToPath(new URL("../out/_next/static/", import.meta.url));

function* cssFiles(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) yield* cssFiles(p);
    else if (f.endsWith(".css")) yield p;
  }
}

/** 找到从 openBraceIdx ('{') 开始匹配的闭合 '}' 索引 */
function findMatchingBrace(str, openBraceIdx) {
  let depth = 0;
  let inStr = null;
  for (let i = openBraceIdx; i < str.length; i++) {
    const ch = str[i];
    if (inStr) {
      if (ch === "\\") {
        i++;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** 解析 hex (#rgb 或 #rrggbb) 为 [r, g, b] */
function hexToRgb(hex) {
  const h = hex.trim().replace(/^#/, "");
  if (h.length === 3) {
    return [
      parseInt(h[0] + h[0], 16),
      parseInt(h[1] + h[1], 16),
      parseInt(h[2] + h[2], 16),
    ];
  }
  if (h.length === 6) {
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ];
  }
  return null;
}

/** 解包所有顶层 @layer <name>{...}，并移除空声明 @layer <name>; */
function unwrapTopLevelLayers(css) {
  let out = "";
  let i = 0;
  let depth = 0;
  let inStr = null;

  while (i < css.length) {
    const ch = css[i];
    if (inStr) {
      out += ch;
      if (ch === "\\" && i + 1 < css.length) {
        out += css[++i];
      } else if (ch === inStr) {
        inStr = null;
      }
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
      out += ch;
      i++;
      continue;
    }
    if (depth === 0 && css.startsWith("@layer", i)) {
      const m = css.slice(i).match(/^@layer\s+([a-zA-Z0-9_-]+)\s*([{;])/);
      if (m) {
        const name = m[1];
        const sep = m[2];
        if (sep === ";") {
          i += m[0].length;
          continue;
        }
        const openIdx = i + m[0].length - 1;
        const closeIdx = findMatchingBrace(css, openIdx);
        if (closeIdx > openIdx) {
          let inner = css.slice(openIdx + 1, closeIdx);
          // @layer properties 内部的 @supports (...) 包装一并解开，让不支持 @property 的旧内核也有 --tw-* 初始值
          if (name === "properties") {
            const supMatch = inner.match(/^@supports\s+[^{]+\{/);
            if (supMatch) {
              const sOpen = supMatch[0].length - 1;
              const sClose = findMatchingBrace(inner, sOpen);
              if (sClose > sOpen) {
                inner = inner.slice(sOpen + 1, sClose);
              }
            }
          }
          out += inner;
          i = closeIdx + 1;
          continue;
        }
      }
    }
    if (ch === "{") depth++;
    else if (ch === "}") depth = Math.max(0, depth - 1);
    out += ch;
    i++;
  }
  return out;
}

/** 仅当 @supports (color:color-mix(in lab, red, red)) 内不再含 color-mix( 时才解包 */
function unwrapResolvedColorMixSupports(css) {
  const re = /@supports\s*\(color:\s*color-mix\(in\s+lab,\s*red,\s*red\)\)\s*\{/g;
  let out = "";
  let i = 0;
  let m;
  while ((m = re.exec(css)) !== null) {
    if (m.index < i) continue;
    out += css.slice(i, m.index);
    const openIdx = m.index + m[0].length - 1;
    const closeIdx = findMatchingBrace(css, openIdx);
    if (closeIdx < 0) {
      out += css.slice(m.index);
      i = css.length;
      break;
    }
    const inner = css.slice(openIdx + 1, closeIdx);
    if (!inner.includes("color-mix(")) {
      out += inner;
    } else {
      out += css.slice(m.index, closeIdx + 1);
    }
    i = closeIdx + 1;
    re.lastIndex = i;
  }
  if (i < css.length) out += css.slice(i);
  return out;
}

/** 为声明块中的 env()、dvh 和逻辑属性插入兼容兜底 */
function addDeclarationFallbacks(css) {
  // 0. 统一给 env(safe-area-inset-*) 补 0px 兜底，并为含 env() 的 calc() 补前置纯无 env() 声明
  css = css.replace(/env\((safe-area-inset-[a-z]+)\)/g, "env($1,0px)");
  css = css.replace(
    /([;{])([a-z-]+):([^;{}]*?calc\([^;{}]*env\([^;{}]*\)[^;{}]*)/g,
    (full, sep, prop, val) => {
      const noEnv = val.replace(/env\([^)]+\)/g, "0px").replace(/(\d)dvh\b/g, "$1vh");
      return `${sep}${prop}:${noEnv};${prop}:${val}`;
    },
  );

  // 1. dvh → 前置一份 vh 声明（如 100dvh → 100vh, 88dvh → 88vh）
  css = css.replace(
    /([;{])([a-z-]+):([^;{}]*?\ddvh\b[^;{}]*)/g,
    (full, sep, prop, val) => {
      const fallbackVal = val.replace(/(\d)dvh\b/g, "$1vh");
      return `${sep}${prop}:${fallbackVal};${prop}:${val}`;
    },
  );

  // 2. inset: <val>（单值，如 inset:0）→ top/right/bottom/left 兜底
  css = css.replace(/([;{])inset:([^;{}]+)/g, (full, sep, val) => {
    const parts = val.trim().split(/\s+/);
    if (parts.length === 1) {
      const v = parts[0];
      return `${sep}top:${v};right:${v};bottom:${v};left:${v};inset:${val}`;
    }
    return full;
  });

  // 3. 逻辑属性 → 物理属性兜底（中文页面 LTR 方向完全等价）
  const logicalReplacements = [
    [
      /([;{])inset-inline:([^;{}]+)/g,
      (_, sep, val) => `${sep}left:${val};right:${val};inset-inline:${val}`,
    ],
    [
      /([;{])inset-block:([^;{}]+)/g,
      (_, sep, val) => `${sep}top:${val};bottom:${val};inset-block:${val}`,
    ],
    [
      /([;{])margin-inline:([^;{}]+)/g,
      (_, sep, val) => `${sep}margin-left:${val};margin-right:${val};margin-inline:${val}`,
    ],
    [
      /([;{])padding-inline:([^;{}]+)/g,
      (_, sep, val) => `${sep}padding-left:${val};padding-right:${val};padding-inline:${val}`,
    ],
    [
      /([;{])padding-block:([^;{}]+)/g,
      (_, sep, val) => `${sep}padding-top:${val};padding-bottom:${val};padding-block:${val}`,
    ],
    [
      /([;{])margin-block-start:([^;{}]+)/g,
      (_, sep, val) => `${sep}margin-top:${val};margin-block-start:${val}`,
    ],
    [
      /([;{])margin-block-end:([^;{}]+)/g,
      (_, sep, val) => `${sep}margin-bottom:${val};margin-block-end:${val}`,
    ],
    [
      /([;{])margin-inline-end:([^;{}]+)/g,
      (_, sep, val) => `${sep}margin-right:${val};margin-inline-end:${val}`,
    ],
    [
      /([;{])padding-inline-start:([^;{}]+)/g,
      (_, sep, val) => `${sep}padding-left:${val};padding-inline-start:${val}`,
    ],
    [
      /([;{])border-inline-start-width:([^;{}]+)/g,
      (_, sep, val) => `${sep}border-left-width:${val};border-inline-start-width:${val}`,
    ],
    [
      /([;{])border-inline-end-width:([^;{}]+)/g,
      (_, sep, val) => `${sep}border-right-width:${val};border-inline-end-width:${val}`,
    ],
    [
      /([;{])border-inline-start:([^;{}]+)/g,
      (_, sep, val) => `${sep}border-left:${val};border-inline-start:${val}`,
    ],
    [
      /([;{])border-inline-end:([^;{}]+)/g,
      (_, sep, val) => `${sep}border-right:${val};border-inline-end:${val}`,
    ],
    [
      /([;{])border-inline-style:([^;{}]+)/g,
      (_, sep, val) =>
        `${sep}border-left-style:${val};border-right-style:${val};border-inline-style:${val}`,
    ],
  ];

  for (const [re, fn] of logicalReplacements) {
    css = css.replace(re, fn);
  }
  return css;
}

const TRANSFORM_FALLBACK =
  "@supports not (translate:0){" +
  ".-translate-x-1\\/2{transform:translateX(-50%)}" +
  ".-translate-y-1\\/2{transform:translateY(-50%)}" +
  ".rotate-180{transform:rotate(180deg)}" +
  ".-rotate-3{transform:rotate(-3deg)}" +
  ".scale-95{transform:scale(.95)}" +
  ".scale-100{transform:scale(1)}" +
  ".scale-\\[1\\.12\\]{transform:scale(1.12)}" +
  ".active\\:scale-90:active{transform:scale(.9)}" +
  ".active\\:scale-95:active{transform:scale(.95)}" +
  ".active\\:scale-125:active{transform:scale(1.25)}" +
  ".active\\:scale-\\[0\\.96\\]:active{transform:scale(.96)}" +
  ".active\\:scale-\\[0\\.97\\]:active{transform:scale(.97)}" +
  ".active\\:scale-\\[0\\.98\\]:active{transform:scale(.98)}" +
  ".active\\:scale-\\[0\\.99\\]:active{transform:scale(.99)}" +
  "}";

function transformCss(css) {
  if (css.includes("/* tc-css-compat */")) return css;

  // 1. 提取所有 --color-* 的十六进制色值
  const colorMap = new Map();
  for (const m of css.matchAll(/(--color-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\b/g)) {
    const rgb = hexToRgb(m[2]);
    if (rgb) colorMap.set(m[1], rgb);
  }

  // 2. 解包顶层 @layer
  let next = unwrapTopLevelLayers(css);

  // 3. 拆分选择器列表中的 ,::backdrop（旧 WebView 遇到未知伪元素会丢弃整条规则）
  next = next.replace(/,::backdrop(?=\{)/g, "");

  // 4. 将已知颜色变量的 color-mix(..., var(--color-X) P%, transparent) 展开为精确 rgba()
  next = next.replace(
    /color-mix\(\s*in\s+(?:oklab|srgb)\s*,\s*var\((--color-[a-z0-9-]+)\)\s*([\d.]+)%\s*,\s*transparent\s*\)/g,
    (full, varName, pctStr) => {
      const rgb = colorMap.get(varName);
      if (!rgb) return full;
      const alpha = Number((parseFloat(pctStr) / 100).toFixed(4));
      return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`;
    },
  );

  // 5. 解包已全部展开为 rgba() 的 @supports (color:color-mix(in lab, red, red))
  next = unwrapResolvedColorMixSupports(next);

  // 5b. 去掉渐变方向里的 " in oklab"（Chromium < 111 / Safari < 16.2 遇到 in oklab 会丢弃整条渐变）
  next = next.replace(/(--tw-gradient-position:[^;{}]+?)\s+in\s+oklab\b/g, "$1");

  // 6. 解除 .space-y-* / .divide-* 外层 :where(...)，兼容 Chromium < 88
  next = next.replace(/:where\((\.(?:space|divide)-[^{)]+\))\)/g, "$1");

  // 7. 补齐 dvh 和逻辑属性的兼容兜底声明
  next = addDeclarationFallbacks(next);

  // 8. 追加独立 translate/scale/rotate 的 @supports not (translate:0) 兜底
  next = `/* tc-css-compat */${next}${TRANSFORM_FALLBACK}`;
  return next;
}

let count = 0;
for (const file of cssFiles(OUT)) {
  const before = readFileSync(file, "utf8");
  const after = transformCss(before);
  if (after !== before) {
    writeFileSync(file, after, "utf8");
    count++;
    console.log(
      `✓ CSS 移动端兼容降级完成: ${file.split("/").pop()} (${before.length} → ${after.length} bytes)`,
    );
  }
}
if (count === 0) {
  console.log("ℹ 无需处理的 CSS 文件（或已处理）");
}
