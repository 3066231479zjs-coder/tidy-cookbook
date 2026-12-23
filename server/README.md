# 自托管后端

`app.py`：Python 3 标准库单文件，零依赖。实现前端全部 `/api/*` 接口与 WebSocket 同步协议
（与 `worker/` 的 Cloudflare 版协议一致），双人状态经 `GET/PUT /api/duo` 整包同步并广播。

环境变量：`KITCHEN_PASSCODE`（必填，两人共用口令）、`PORT`（默认 8787）、
`DATA_DIR`（默认 `./data`，SQLite 落盘）。只监听 127.0.0.1，前面放 Caddy/Nginx 反代 `/api/*`。

`dishes.json`：菜品 id → 名称/食材名，改过 `src/data/raw.ts` 后用 Node 重新生成。
