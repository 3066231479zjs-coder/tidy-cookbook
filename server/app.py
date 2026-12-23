#!/usr/bin/env python3
"""慧厨时光自托管后端：Python 标准库单文件（http + sqlite3 + WebSocket）。

替代 Cloudflare Worker + Durable Objects + D1，协议与 worker/ 一致：
  POST /api/login | /api/register   口令登录（KITCHEN_PASSCODE 环境变量）
  POST /api/logout                  GET /api/me
  WS   /api/sync?v=2                快照广播 + 点菜单/订单操作（见 src/lib/protocol.ts）
  GET  /api/history, /api/history/heatmap
  GET|POST|DELETE /api/reviews      GET /api/dish-ratings
  GET|PUT /api/duo                  双人状态（库存/通知/备注/出餐/分工/自定义菜）整包同步
环境变量：PORT（默认 8787）、DATA_DIR（默认 ./data）、KITCHEN_PASSCODE（必填）。
"""
import base64, hashlib, hmac, json, os, re, secrets, sqlite3, struct, threading, time, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

PORT = int(os.environ.get("PORT", "8787"))
DATA_DIR = os.environ.get("DATA_DIR", os.path.join(os.path.dirname(__file__), "data"))
PASSCODE = os.environ.get("KITCHEN_PASSCODE", "")
os.makedirs(DATA_DIR, exist_ok=True)
DB_PATH = os.path.join(DATA_DIR, "kitchen.db")
HERE = os.path.dirname(os.path.abspath(__file__))
try:
    DISHES = json.load(open(os.path.join(HERE, "dishes.json"), encoding="utf-8"))
except Exception:
    DISHES = {}
SESSION_MS = 90 * 86400_000
LOCK = threading.RLock()
WS_CLIENTS = set()

SCHEMA = """
CREATE TABLE IF NOT EXISTS user (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'owner', kitchen_id TEXT NOT NULL DEFAULT 'main',
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS session (token TEXT PRIMARY KEY, user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS cart_item (kitchen_id TEXT NOT NULL, dish_id TEXT NOT NULL, qty INTEGER NOT NULL,
  added_by TEXT NOT NULL, added_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY (kitchen_id, dish_id));
CREATE TABLE IF NOT EXISTS meal (id TEXT PRIMARY KEY, kitchen_id TEXT NOT NULL, ordered_by TEXT NOT NULL,
  ordered_at INTEGER NOT NULL, meal_date TEXT NOT NULL, slot INTEGER NOT NULL,
  rev INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS meal_item (meal_id TEXT NOT NULL, dish_id TEXT NOT NULL, qty INTEGER NOT NULL,
  added_by TEXT, PRIMARY KEY (meal_id, dish_id));
CREATE TABLE IF NOT EXISTS dish_stat (kitchen_id TEXT NOT NULL, dish_id TEXT NOT NULL,
  order_count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (kitchen_id, dish_id));
CREATE TABLE IF NOT EXISTS shopping_done (kitchen_id TEXT NOT NULL, meal_id TEXT NOT NULL, name TEXT NOT NULL,
  updated_at INTEGER NOT NULL, PRIMARY KEY (meal_id, name));
CREATE TABLE IF NOT EXISTS op_seen (op_id TEXT PRIMARY KEY, kitchen_id TEXT NOT NULL, meal_id TEXT, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS meal_review (meal_id TEXT PRIMARY KEY, kitchen_id TEXT NOT NULL, rating INTEGER NOT NULL,
  rating_text TEXT NOT NULL, tags TEXT, dish_ratings TEXT, comment TEXT, reviewed_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS duo_state (kitchen_id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS login_fail (key TEXT PRIMARY KEY, fails INTEGER NOT NULL, first_at INTEGER NOT NULL);
"""

def db():
    c = sqlite3.connect(DB_PATH, timeout=10)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA journal_mode=WAL")
    return c

with LOCK:
    _c = db(); _c.executescript(SCHEMA)
    for _sql in (
        "ALTER TABLE cart_item ADD COLUMN added_by_name TEXT",
        "ALTER TABLE meal ADD COLUMN ordered_by_name TEXT",
        "ALTER TABLE meal_item ADD COLUMN added_by_name TEXT",
    ):
        try: _c.execute(_sql)
        except sqlite3.OperationalError: pass
    _c.commit(); _c.close()

def now_ms(): return int(time.time() * 1000)
def meal_day(ts=None):
    ts = now_ms() if ts is None else ts
    return time.strftime("%Y-%m-%d", time.gmtime((ts + 8*3600_000 - 4*3600_000)/1000))
def is_date(s):
    if not isinstance(s, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", s): return False
    try: time.strptime(s, "%Y-%m-%d"); return True
    except ValueError: return False
def add_days(date, n):
    t = time.mktime(time.strptime(date, "%Y-%m-%d")) + n*86400
    return time.strftime("%Y-%m-%d", time.gmtime(t))

# ---------- 数据组装 ----------
def assemble(c, meal_rows, with_reviews=False):
    if not meal_rows: return []
    ids = [r["id"] for r in meal_rows]; marks = ",".join("?"*len(ids))
    items = {}
    for r in c.execute(f"""SELECT i.meal_id, i.dish_id, i.qty, i.added_by, COALESCE(i.added_by_name, u.display_name)
        FROM meal_item i LEFT JOIN user u ON u.id=i.added_by WHERE i.meal_id IN ({marks}) ORDER BY i.rowid""", ids):
        items.setdefault(r[0], []).append({"dishId": r[1], "qty": r[2], "addedById": r[3], "addedBy": r[4]})
    reviews = {}
    if with_reviews:
        for r in c.execute(f"SELECT * FROM meal_review WHERE meal_id IN ({marks})", ids):
            reviews[r["meal_id"]] = review_obj(r)
    out = []
    for r in meal_rows:
        out.append({"id": r["id"], "mealDate": r["meal_date"], "slot": r["slot"], "rev": r["rev"],
            "orderedAt": r["ordered_at"], "orderedBy": r["ordered_by_name"],
            "updatedAt": r["updated_at"] or r["ordered_at"], "items": items.get(r["id"], []),
            "review": reviews.get(r["id"])})
    return out

MEAL_Q = """SELECT m.*, COALESCE(m.ordered_by_name, u.display_name) AS ordered_by_name FROM meal m
            LEFT JOIN user u ON u.id=m.ordered_by"""

def review_obj(r):
    try: tags = json.loads(r["tags"] or "[]")
    except Exception: tags = []
    try: dr = json.loads(r["dish_ratings"] or "{}")
    except Exception: dr = {}
    return {"mealId": r["meal_id"], "rating": r["rating"], "ratingText": r["rating_text"],
            "tags": tags if isinstance(tags, list) else [], "dishRatings": dr if isinstance(dr, dict) else {},
            "comment": r["comment"] or "", "reviewedBy": r["reviewed_by"] or "家人", "updatedAt": r["updated_at"]}

def snapshot(c):
    today = meal_day()
    items = [{"dishId": r[0], "qty": r[1], "addedAt": r[2], "addedById": r[3], "addedBy": r[4]}
             for r in c.execute("""SELECT c.dish_id,c.qty,c.added_at,c.added_by,COALESCE(c.added_by_name,u.display_name)
                 FROM cart_item c LEFT JOIN user u ON u.id=c.added_by WHERE c.kitchen_id='main' ORDER BY c.added_at""")]
    meals = assemble(c, c.execute(MEAL_Q + " WHERE m.kitchen_id='main' AND m.meal_date>=? ORDER BY m.meal_date,m.slot,m.ordered_at,m.id", (today,)).fetchall())
    bought = [{"mealId": r[0], "name": r[1]} for r in c.execute(
        """SELECT s.meal_id,s.name FROM shopping_done s JOIN meal m ON m.id=s.meal_id
           WHERE m.kitchen_id='main' AND m.meal_date>=? ORDER BY s.updated_at""", (today,))]
    stats = {r[0]: r[1] for r in c.execute("SELECT dish_id,order_count FROM dish_stat WHERE kitchen_id='main'")}
    return {"today": today, "items": items, "meals": meals, "bought": bought, "stats": stats}

def broadcast(msg):
    data = msg if isinstance(msg, str) else json.dumps(msg, ensure_ascii=False)
    for ws in list(WS_CLIENTS):
        try: ws.send_text(data)
        except Exception: WS_CLIENTS.discard(ws)

def broadcast_snapshot():
    with LOCK:
        c = db(); snap = snapshot(c); c.close()
    broadcast({"type": "snapshot", **snap})

# ---------- WebSocket 帧 ----------
class WSConn:
    def __init__(self, sock):
        self.sock = sock; self.lock = threading.Lock(); self.user = None
    def send_text(self, text):
        payload = text.encode("utf-8"); n = len(payload)
        if n < 126: head = struct.pack("!BB", 0x81, n)
        elif n < 65536: head = struct.pack("!BBH", 0x81, 126, n)
        else: head = struct.pack("!BBQ", 0x81, 127, n)
        with self.lock: self.sock.sendall(head + payload)
    def send_pong(self, payload=b""):
        with self.lock: self.sock.sendall(struct.pack("!BB", 0x8A, len(payload)) + payload)
    def recv(self):
        """返回 (opcode, payload bytes)；连接断开返回 None"""
        def read(n):
            buf = b""
            while len(buf) < n:
                chunk = self.sock.recv(n - len(buf))
                if not chunk: raise ConnectionError
                buf += chunk
            return buf
        try:
            b1, b2 = read(2)
        except Exception:
            return None
        opcode = b1 & 0x0F; masked = b2 & 0x80; ln = b2 & 0x7F
        try:
            if ln == 126: ln = struct.unpack("!H", read(2))[0]
            elif ln == 127: ln = struct.unpack("!Q", read(8))[0]
            mask = read(4) if masked else b"\0\0\0\0"
            payload = bytearray(read(ln)) if ln else bytearray()
        except Exception:
            return None
        if masked:
            for i in range(len(payload)): payload[i] ^= mask[i % 4]
        return opcode, bytes(payload)

# ---------- 订单操作 ----------
def norm_items(raw):
    if not isinstance(raw, list): return None
    m = {}
    for it in raw:
        if not isinstance(it, dict): return None
        dish, qty = it.get("dishId"), it.get("qty")
        if not isinstance(dish, str) or not dish or len(dish) > 64: return None
        if not isinstance(qty, int) or isinstance(qty, bool) or qty <= 0 or qty > 999: return None
        m[dish] = m.get(dish, 0) + qty
    return [{"dishId": k, "qty": v} for k, v in m.items()]

def stat(c, dish, delta):
    c.execute("""INSERT INTO dish_stat VALUES ('main',?,MAX(0,?))
        ON CONFLICT(kitchen_id,dish_id) DO UPDATE SET order_count=MAX(0,order_count+?)""", (dish, delta, delta))

def ingredients_of(dish_ids):
    s = set()
    for d in dish_ids: s.update(DISHES.get(d, {}).get("ingredients", []))
    return s

def read_meal(c, mid):
    row = c.execute("SELECT * FROM meal WHERE id=? AND kitchen_id='main'", (mid,)).fetchone()
    if not row: return None
    items = [{"dishId": r[0], "qty": r[1], "addedById": r[2], "addedByName": r[3]} for r in
             c.execute("SELECT dish_id,qty,added_by,added_by_name FROM meal_item WHERE meal_id=? ORDER BY rowid", (mid,))]
    return row, items

def find_slot(c, date, slot, exclude=""):
    r = c.execute("""SELECT id FROM meal WHERE kitchen_id='main' AND meal_date=? AND slot=? AND id!=?
                     ORDER BY ordered_at,id LIMIT 1""", (date, slot, exclude)).fetchone()
    return r[0] if r else None

def op_seen(c, req_id, meal_id):
    c.execute("INSERT INTO op_seen VALUES (?,'main',?,?)", (req_id, meal_id, now_ms()))

def remove_meal(c, req_id, row, items):
    for it in items: stat(c, it["dishId"], -it["qty"])
    c.execute("DELETE FROM meal_item WHERE meal_id=?", (row["id"],))
    c.execute("DELETE FROM shopping_done WHERE meal_id=?", (row["id"],))
    c.execute("DELETE FROM meal WHERE id=?", (row["id"],))
    op_seen(c, req_id, None)
    return {"ok": True}

def handle_request(c, op, user):
    req_id = op["reqId"]
    seen = c.execute("SELECT meal_id FROM op_seen WHERE op_id=?", (req_id,)).fetchone()
    if seen:
        return {"ok": True, **({"mealId": seen[0]} if seen[0] else {})}
    today = meal_day(); now = now_ms(); uid = user["id"]; t = op["type"]

    if t == "placeOrder":
        items = norm_items(op.get("items"))
        if not items: return {"ok": False, "code": "invalid", "reason": "没有可下单的菜"}
        if op.get("slot") not in (1, 2, 3, 4) or not is_date(op.get("date")):
            return {"ok": False, "code": "invalid", "reason": "用餐时间不正确"}
        ordered_by_name = str(op.get("orderedByName") or "").strip()[:32] or None
        target = find_slot(c, op["date"], op["slot"])
        meal_id = target or str(uuid.uuid4())
        if target:
            c.execute("UPDATE meal SET rev=rev+1, updated_at=? WHERE id=?", (now, meal_id))
        else:
            c.execute("INSERT INTO meal (id,kitchen_id,ordered_by,ordered_at,meal_date,slot,rev,updated_at,ordered_by_name) VALUES (?,'main',?,?,?,?,1,?,?)",
                      (meal_id, uid, now, op["date"], op["slot"], now, ordered_by_name))
        for it in items:
            crow = c.execute("SELECT added_by, added_by_name FROM cart_item WHERE kitchen_id='main' AND dish_id=?", (it["dishId"],)).fetchone()
            item_uid = (crow["added_by"] if crow else None) or uid
            item_name = (crow["added_by_name"] if crow else None) or ordered_by_name
            c.execute("""INSERT INTO meal_item (meal_id,dish_id,qty,added_by,added_by_name) VALUES (?,?,?,?,?)
                ON CONFLICT(meal_id,dish_id) DO UPDATE SET qty=qty+excluded.qty""",
                (meal_id, it["dishId"], it["qty"], item_uid, item_name))
            c.execute("UPDATE cart_item SET qty=qty-?,updated_at=? WHERE kitchen_id='main' AND dish_id=?",
                      (it["qty"], now, it["dishId"]))
            c.execute("DELETE FROM cart_item WHERE kitchen_id='main' AND dish_id=? AND qty<=0", (it["dishId"],))
            stat(c, it["dishId"], it["qty"])
        op_seen(c, req_id, meal_id)
        return {"ok": True, "mealId": meal_id}

    if t == "saveMeal":
        got = read_meal(c, op.get("mealId") or "")
        if not got: return {"ok": False, "code": "not_found", "reason": "订单不存在"}
        row, orig_items = got
        if row["rev"] != op.get("rev"):
            return {"ok": False, "code": "conflict", "reason": "订单已被修改，已刷新"}
        items = norm_items(op.get("items"))
        if items is None: return {"ok": False, "code": "invalid", "reason": "菜品数据有误"}
        if not items: return remove_meal(c, req_id, row, orig_items)
        if op.get("slot") not in (1, 2, 3, 4) or not is_date(op.get("date")):
            return {"ok": False, "code": "invalid", "reason": "用餐时间不正确"}
        orig_adder = {i["dishId"]: i["addedById"] for i in orig_items}
        orig_adder_name = {i["dishId"]: i.get("addedByName") for i in orig_items}
        old_qty = {i["dishId"]: i["qty"] for i in orig_items}
        new_qty = {i["dishId"]: i["qty"] for i in items}
        moved = op["date"] != row["meal_date"] or op["slot"] != row["slot"]
        target = find_slot(c, op["date"], op["slot"], row["id"]) if moved else None
        final_id = target or row["id"]
        if target:
            for it in items:
                c.execute("""INSERT INTO meal_item (meal_id,dish_id,qty,added_by,added_by_name) VALUES (?,?,?,?,?)
                    ON CONFLICT(meal_id,dish_id) DO UPDATE SET qty=qty+excluded.qty""",
                    (target, it["dishId"], it["qty"], orig_adder.get(it["dishId"]) or uid, orig_adder_name.get(it["dishId"])))
            c.execute("UPDATE meal SET rev=rev+1,updated_at=? WHERE id=?", (now, target))
            c.execute("""INSERT OR IGNORE INTO shopping_done SELECT kitchen_id,?,name,updated_at
                         FROM shopping_done WHERE meal_id=?""", (target, row["id"]))
            c.execute("DELETE FROM shopping_done WHERE meal_id=?", (row["id"],))
            c.execute("DELETE FROM meal_item WHERE meal_id=?", (row["id"],))
            c.execute("DELETE FROM meal WHERE id=?", (row["id"],))
            target_dishes = [r[0] for r in c.execute("SELECT dish_id FROM meal_item WHERE meal_id=?", (target,))]
            if all(d in DISHES for d in target_dishes):
                valid = ingredients_of(target_dishes)
                if valid:
                    for (name,) in c.execute("SELECT name FROM shopping_done WHERE meal_id=?", (target,)).fetchall():
                        if name not in valid:
                            c.execute("DELETE FROM shopping_done WHERE meal_id=? AND name=?", (target, name))
        else:
            c.execute("DELETE FROM meal_item WHERE meal_id=?", (row["id"],))
            for it in items:
                c.execute("INSERT INTO meal_item (meal_id,dish_id,qty,added_by,added_by_name) VALUES (?,?,?,?,?)",
                          (row["id"], it["dishId"], it["qty"], orig_adder.get(it["dishId"]) or uid, orig_adder_name.get(it["dishId"])))
            c.execute("UPDATE meal SET meal_date=?,slot=?,rev=rev+1,updated_at=? WHERE id=?",
                      (op["date"], op["slot"], now, row["id"]))
            if all(d in DISHES for d in new_qty.keys()):
                valid = ingredients_of(new_qty.keys())
                if valid:
                    for (name,) in c.execute("SELECT name FROM shopping_done WHERE meal_id=?", (row["id"],)).fetchall():
                        if name not in valid:
                            c.execute("DELETE FROM shopping_done WHERE meal_id=? AND name=?", (row["id"], name))
        for dish in set(old_qty) | set(new_qty):
            delta = new_qty.get(dish, 0) - old_qty.get(dish, 0)
            if delta: stat(c, dish, delta)
        op_seen(c, req_id, final_id)
        return {"ok": True, "mealId": final_id}

    if t == "deleteMeal":
        got = read_meal(c, op.get("mealId") or "")
        if not got: return {"ok": False, "code": "not_found", "reason": "订单不存在"}
        return remove_meal(c, req_id, got[0], got[1])

    if t == "buy":
        ids = list(dict.fromkeys([x for x in op.get("mealIds", []) if isinstance(x, str)])) \
            if isinstance(op.get("mealIds"), list) else []
        name, done = op.get("name"), op.get("done")
        if not ids or len(ids) > 80 or not isinstance(name, str) or not name or not isinstance(done, bool):
            return {"ok": False, "code": "invalid", "reason": "参数错误"}
        marks = ",".join("?"*len(ids))
        pending = [r[0] for r in c.execute(
            f"SELECT id FROM meal WHERE kitchen_id='main' AND meal_date>=? AND id IN ({marks})",
            [today] + ids)]
        if len(pending) != len(ids):
            return {"ok": False, "code": "not_found", "reason": "订单已变更，已刷新"}
        using = set()
        for meal_id, dish_id in c.execute(
                f"SELECT meal_id,dish_id FROM meal_item WHERE meal_id IN ({marks})", ids):
            # 自定义菜服务端没有食材表：该餐含未知菜时放行勾选
            if name in DISHES.get(dish_id, {}).get("ingredients", []) or dish_id not in DISHES:
                using.add(meal_id)
        if not using:
            return {"ok": False, "code": "invalid", "reason": "清单中没有该食材，已刷新"}
        if done:
            for m in using:
                c.execute("INSERT OR IGNORE INTO shopping_done VALUES ('main',?,?,?)", (m, name, now))
        else:
            for m in ids:
                c.execute("DELETE FROM shopping_done WHERE meal_id=? AND name=?", (m, name))
        op_seen(c, req_id, None)
        return {"ok": True}

    return {"ok": False, "code": "invalid", "reason": "不认识的操作"}

def apply_cart(c, op, user):
    now = now_ms(); t = op["type"]
    if t == "set":
        dish = op.get("dishId"); qty = op.get("qty")
        if not isinstance(dish, str) or not dish or not isinstance(qty, (int, float)):
            return False
        qty = int(qty)
        if qty <= 0:
            c.execute("DELETE FROM cart_item WHERE kitchen_id='main' AND dish_id=?", (dish,))
        else:
            added_by_name = str(op.get("addedByName") or "").strip()[:32] or None
            row = c.execute("SELECT added_at, added_by, added_by_name FROM cart_item WHERE kitchen_id='main' AND dish_id=?", (dish,)).fetchone()
            c.execute("""INSERT INTO cart_item (kitchen_id,dish_id,qty,added_by,added_at,updated_at,added_by_name) VALUES ('main',?,?,?,?,?,?)
                ON CONFLICT(kitchen_id,dish_id) DO UPDATE SET qty=excluded.qty, updated_at=excluded.updated_at""",
                (dish, qty, row[1] if row else user["id"], row[0] if row else now, now, (row[2] if row and row[2] else added_by_name)))
        return True
    if t == "removeMany":
        ids = [x for x in op.get("dishIds", []) if isinstance(x, str)] if isinstance(op.get("dishIds"), list) else []
        for dish in ids:
            c.execute("DELETE FROM cart_item WHERE kitchen_id='main' AND dish_id=?", (dish,))
        return bool(ids)
    if t == "clear":
        c.execute("DELETE FROM cart_item WHERE kitchen_id='main'")
        return True
    return False

# ---------- HTTP ----------
def user_obj(r):
    return {"id": r["id"], "username": r["username"], "displayName": r["display_name"],
            "role": r["role"], "kitchenId": r["kitchen_id"]}

class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, fmt, *args): pass

    def send_json(self, data, status=200, cookie=None):
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        if cookie: self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(body)

    def body_json(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
            v = json.loads(self.rfile.read(n) or b"{}")
            return v if isinstance(v, dict) else {}
        except Exception:
            return {}

    def token(self):
        cookie = self.headers.get("Cookie") or ""
        for part in cookie.split(";"):
            k, _, v = part.strip().partition("=")
            if k == "sid" and re.fullmatch(r"[0-9a-f]{64}", v): return v
        auth = self.headers.get("Authorization") or ""
        if auth.startswith("Bearer ") and re.fullmatch(r"[0-9a-f]{64}", auth[7:].strip()):
            return auth[7:].strip()
        proto = self.headers.get("Sec-WebSocket-Protocol") or ""
        for part in proto.split(","):
            v = part.strip()
            if v.startswith("auth.") and re.fullmatch(r"[0-9a-f]{64}", v[5:]): return v[5:]
        return None

    def session_user(self, c):
        tok = self.token()
        if not tok: return None
        r = c.execute("""SELECT u.*, s.expires_at FROM session s JOIN user u ON u.id=s.user_id
                         WHERE s.token=?""", (tok,)).fetchone()
        if not r: return None
        if r["expires_at"] < now_ms():
            c.execute("DELETE FROM session WHERE token=?", (tok,)); c.commit(); return None
        return r

    def do_GET(self): self.route()
    def do_POST(self): self.route()
    def do_PUT(self): self.route()
    def do_DELETE(self): self.route()

    def route(self):
        url = urlparse(self.path); path = url.path
        qs = parse_qs(url.query)
        origin = self.headers.get("Origin")
        if origin and urlparse(origin).netloc != self.headers.get("Host"):
            return self.send_json({"error": "不允许跨站请求"}, 403)
        try:
            if path == "/api/sync":
                # WebSocket 长连接不能占着全局锁，消息处理时再逐条加锁
                self.dispatch(path, qs)
            else:
                with LOCK:
                    self.dispatch(path, qs)
        except BrokenPipeError:
            pass
        except Exception as e:
            print("api failed", path, repr(e), flush=True)
            try: self.send_json({"error": "服务器出错了，请重试"}, 500)
            except Exception: pass

    def dispatch(self, path, qs):
        c = db()
        try:
            if path in ("/api/login", "/api/register") and self.command == "POST":
                return self.login(c)
            if path == "/api/logout" and self.command == "POST":
                tok = self.token()
                if tok: c.execute("DELETE FROM session WHERE token=?", (tok,)); c.commit()
                return self.send_json({"ok": True},
                    cookie="sid=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0")
            user = self.session_user(c)
            if not user:
                return self.send_json({"error": "未登录"}, 401)
            if path == "/api/me":
                tok = self.token(); now = now_ms()
                c.execute("UPDATE session SET expires_at=? WHERE token=? AND expires_at<?",
                          (now + SESSION_MS, tok, now + (SESSION_MS - 86400_000))); c.commit()
                return self.send_json({"user": user_obj(user), "token": tok},
                    cookie=f"sid={tok}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age={90*86400}")
            if path == "/api/sync":
                return self.websocket(c, user)
            if path == "/api/duo" and self.command == "GET":
                r = c.execute("SELECT payload,updated_at FROM duo_state WHERE kitchen_id='main'").fetchone()
                return self.send_json({"state": json.loads(r[0]) if r else None,
                                       "updatedAt": r[1] if r else 0})
            if path == "/api/duo" and self.command == "PUT":
                body = self.body_json(); state = body.get("state")
                if not isinstance(state, dict):
                    return self.send_json({"error": "state 不对"}, 400)
                now = now_ms()
                c.execute("""INSERT INTO duo_state VALUES ('main',?,?)
                    ON CONFLICT(kitchen_id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at""",
                    (json.dumps(state, ensure_ascii=False), now)); c.commit()
                broadcast({"type": "duo", "state": state, "updatedAt": now,
                           "from": str(body.get("clientId") or "")})
                return self.send_json({"ok": True, "updatedAt": now})
            if path == "/api/history" and self.command == "GET":
                return self.history(c, qs)
            if path == "/api/history/heatmap" and self.command == "GET":
                return self.heatmap(c, qs)
            if path == "/api/reviews" and self.command == "GET":
                ids = [x for x in (qs.get("ids", [""])[0]).split(",") if x][:20]
                if not ids: return self.send_json({"reviews": []})
                marks = ",".join("?"*len(ids))
                rows = c.execute(f"SELECT * FROM meal_review WHERE kitchen_id='main' AND meal_id IN ({marks})", ids).fetchall()
                return self.send_json({"reviews": [review_obj(r) for r in rows]})
            if path == "/api/dish-ratings" and self.command == "GET":
                acc = {}
                for (d,) in c.execute("SELECT dish_ratings FROM meal_review WHERE kitchen_id='main' AND dish_ratings IS NOT NULL AND dish_ratings!='{}'"):
                    try: obj = json.loads(d)
                    except Exception: continue
                    if not isinstance(obj, dict): continue
                    for dish, v in obj.items():
                        if isinstance(v, int) and 1 <= v <= 5:
                            a = acc.setdefault(dish, [0, 0]); a[0] += v; a[1] += 1
                return self.send_json({"ratings": {k: {"avg": round(s/n*10)/10, "n": n}
                                                   for k, (s, n) in acc.items()}})
            if path == "/api/reviews" and self.command == "POST":
                return self.save_review(c, user)
            if path == "/api/reviews" and self.command == "DELETE":
                meal_id = str(self.body_json().get("mealId") or "").strip()
                if not meal_id: return self.send_json({"error": "缺少 mealId"}, 400)
                c.execute("DELETE FROM meal_review WHERE meal_id=? AND kitchen_id='main'", (meal_id,))
                c.commit()
                return self.send_json({"ok": True, "mealId": meal_id})
            return self.send_json({"error": "没有这个接口"}, 404)
        finally:
            c.close()

    def login(self, c):
        body = self.body_json()
        username = str(body.get("username") or "").strip()
        password = str(body.get("password") or "")
        display = str(body.get("displayName") or "").strip()
        if not username or not password:
            return self.send_json({"error": "请填名字和口令"}, 400)
        ip = self.headers.get("X-Forwarded-For", self.client_address[0]).split(",")[0].strip()
        now = now_ms(); window = 15 * 60_000
        for key, max_fails in ((f"u:{username}", 10), (f"ip:{ip}", 20)):
            r = c.execute("SELECT fails,first_at FROM login_fail WHERE key=? AND first_at>?", (key, now-window)).fetchone()
            if r and r[0] >= max_fails:
                wait = r[1] + window - now
                return self.send_json({"error": f"尝试次数太多，请 {max(1, wait//60000)} 分钟后再试"}, 429)
        if not PASSCODE or not hmac.compare_digest(password, PASSCODE):
            for key in (f"u:{username}", f"ip:{ip}"):
                c.execute("""INSERT INTO login_fail VALUES (?,?,?)
                    ON CONFLICT(key) DO UPDATE SET
                      fails=CASE WHEN first_at<=? THEN 1 ELSE fails+1 END,
                      first_at=CASE WHEN first_at<=? THEN excluded.first_at ELSE first_at END""",
                    (key, 1, now, now-window, now-window))
            c.commit()
            return self.send_json({"error": "口令不对"}, 401)
        c.execute("DELETE FROM login_fail WHERE key=?", (f"u:{username}",))
        row = c.execute("SELECT * FROM user WHERE username=?", (username,)).fetchone()
        if not row:
            uid = secrets.token_hex(8)
            c.execute("INSERT INTO user VALUES (?,?,?,'owner','main',?)",
                      (uid, username, display or username, now))
            row = c.execute("SELECT * FROM user WHERE id=?", (uid,)).fetchone()
        elif display and display != row["display_name"]:
            c.execute("UPDATE user SET display_name=? WHERE id=?", (display, row["id"]))
            row = c.execute("SELECT * FROM user WHERE id=?", (row["id"],)).fetchone()
        token = secrets.token_hex(32)
        c.execute("INSERT INTO session VALUES (?,?,?,?)", (token, row["id"], now + SESSION_MS, now))
        c.commit()
        return self.send_json({"user": user_obj(row), "token": token},
            cookie=f"sid={token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age={90*86400}")

    def history(self, c, qs):
        try: limit = min(50, max(1, int(qs.get("limit", ["15"])[0])))
        except ValueError: limit = 15
        since = qs.get("since", [None])[0]
        if since and not is_date(since):
            return self.send_json({"error": "since 要是 YYYY-MM-DD"}, 400)
        before = None
        raw = qs.get("before", [None])[0]
        if raw:
            parts = raw.split("|")
            if len(parts) < 3 or not is_date(parts[0]) or parts[1] not in "1234":
                return self.send_json({"error": "before 格式不对"}, 400)
            before = (parts[0], int(parts[1]), "|".join(parts[2:]))
        q = MEAL_Q + " WHERE m.kitchen_id='main' AND m.meal_date<?"
        binds = [meal_day()]
        if since: q += " AND m.meal_date>=?"; binds.append(since)
        if before:
            q += " AND (m.meal_date<? OR (m.meal_date=? AND (m.slot<? OR (m.slot=? AND m.id<?))))"
            binds += [before[0], before[0], before[1], before[1], before[2]]
        q += " ORDER BY m.meal_date DESC,m.slot DESC,m.id DESC LIMIT ?"
        binds.append(limit + 1)
        rows = c.execute(q, binds).fetchall()
        has_more = len(rows) > limit
        rows = rows[:limit]
        meals = assemble(c, rows, with_reviews=True)
        last = rows[-1] if rows else None
        cursor = f"{last['meal_date']}|{last['slot']}|{last['id']}" if has_more and last else None
        return self.send_json({"meals": meals, "nextCursor": cursor, "hasMore": has_more})

    def heatmap(self, c, qs):
        frm, to = qs.get("from", [None])[0], qs.get("to", [None])[0]
        if not frm or not to:
            try: days = min(366, max(7, int(qs.get("days", ["90"])[0])))
            except ValueError: days = 90
            to = qs.get("since", [meal_day()])[0]
            frm = add_days(to, -days) if is_date(to) else None
        if not frm or not to or not is_date(frm) or not is_date(to) or frm > to:
            return self.send_json({"error": "from / to 要是 YYYY-MM-DD"}, 400)
        out = {}
        for r in c.execute("""SELECT m.meal_date, COUNT(*),
                SUM((SELECT COUNT(*) FROM meal_item i WHERE i.meal_id=m.id)),
                COUNT(r.meal_id), AVG(r.rating)
            FROM meal m LEFT JOIN meal_review r ON r.meal_id=m.id
            WHERE m.kitchen_id='main' AND m.meal_date>=? AND m.meal_date<=?
            GROUP BY m.meal_date""", (frm, to)):
            out[r[0]] = {"mealCount": r[1], "dishCount": r[2] or 0, "hasReview": r[3] > 0,
                         "avgRating": round(r[4]*10)/10 if r[4] is not None else None}
        return self.send_json({"heatmap": out})

    def save_review(self, c, user):
        body = self.body_json()
        meal_id = str(body.get("mealId") or "").strip()
        rating = body.get("rating")
        comment = str(body.get("comment") or "").strip()[:200]
        tags = []
        for t in body.get("tags") or []:
            if isinstance(t, str) and t.strip() and len(t.strip()) <= 8 and t.strip() not in tags:
                tags.append(t.strip())
        tags = tags[:16]
        dish_ratings = {}
        raw = body.get("dishRatings") if isinstance(body.get("dishRatings"), dict) else {}
        for k, v in list(raw.items())[:40]:
            if isinstance(v, int) and 1 <= v <= 5: dish_ratings[k] = v
        if not meal_id or not isinstance(rating, int) or not 1 <= rating <= 5:
            return self.send_json({"error": "点评信息不完整或格式有误"}, 400)
        if not c.execute("SELECT id FROM meal WHERE id=? AND kitchen_id='main'", (meal_id,)).fetchone():
            return self.send_json({"error": "未找到该订单"}, 404)
        rating_text = ["", "拉完了", "NPC", "人上人", "顶级", "夯爆了"][rating]
        reviewed_by = str(body.get("reviewedBy") or "").strip()[:32] or user["display_name"]
        now = now_ms()
        c.execute("""INSERT INTO meal_review VALUES (?,'main',?,?,?,?,?,?,?)
            ON CONFLICT(meal_id) DO UPDATE SET rating=excluded.rating, rating_text=excluded.rating_text,
              tags=excluded.tags, dish_ratings=excluded.dish_ratings, comment=excluded.comment,
              reviewed_by=excluded.reviewed_by, updated_at=excluded.updated_at""",
            (meal_id, rating, rating_text, json.dumps(tags, ensure_ascii=False),
             json.dumps(dish_ratings), comment, reviewed_by, now))
        c.commit()
        return self.send_json({"ok": True, "review": {
            "mealId": meal_id, "rating": rating, "ratingText": rating_text, "tags": tags,
            "dishRatings": dish_ratings, "comment": comment,
            "reviewedBy": reviewed_by, "updatedAt": now}})

    def websocket(self, c, user):
        if (self.headers.get("Upgrade") or "").lower() != "websocket":
            return self.send_json({"error": "这个接口要 WebSocket"}, 426)
        key = self.headers.get("Sec-WebSocket-Key") or ""
        accept = base64.b64encode(hashlib.sha1(
            (key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
        proto = None
        for part in (self.headers.get("Sec-WebSocket-Protocol") or "").split(","):
            if part.strip().startswith("auth."): proto = part.strip()
        self.send_response(101)
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", accept)
        if proto: self.send_header("Sec-WebSocket-Protocol", proto)
        self.end_headers()
        self.close_connection = True
        ws = WSConn(self.connection); ws.user = user
        WS_CLIENTS.add(ws)
        try:
            ws.send_text(json.dumps({"type": "snapshot", **snapshot(c)}, ensure_ascii=False))
            duo_row = c.execute("SELECT payload,updated_at FROM duo_state WHERE kitchen_id='main'").fetchone()
            if duo_row:
                try:
                    ws.send_text(json.dumps({
                        "type": "duo",
                        "state": json.loads(duo_row[0]),
                        "updatedAt": duo_row[1],
                        "from": "server",
                    }, ensure_ascii=False))
                except Exception:
                    pass
            frag = b""
            while True:
                frame = ws.recv()
                if frame is None: break
                opcode, payload = frame
                if opcode == 0x8: break
                if opcode == 0x9: ws.send_pong(payload); continue
                if opcode == 0xA: continue
                if opcode in (0x1, 0x0):
                    frag += payload
                    # 本协议消息都不分片；收到完整文本帧即处理
                    text, frag = frag.decode("utf-8", "replace"), b""
                    if text == "ping":
                        ws.send_text("pong"); continue
                    self.ws_message(ws, user, text)
        except Exception:
            pass
        finally:
            WS_CLIENTS.discard(ws)

    def ws_message(self, ws, user, text):
        try: op = json.loads(text)
        except Exception: return
        if not isinstance(op, dict) or not isinstance(op.get("type"), str): return
        t = op["type"]
        with LOCK:
            c = db()
            try:
                if t == "pull":
                    ws.send_text(json.dumps({"type": "snapshot", **snapshot(c)}, ensure_ascii=False))
                    return
                if t in ("set", "removeMany", "clear"):
                    changed = apply_cart(c, op, user); c.commit()
                    if changed: broadcast({"type": "snapshot", **snapshot(c)})
                    return
                if t in ("placeOrder", "saveMeal", "deleteMeal", "buy"):
                    req_id = op.get("reqId")
                    if not isinstance(req_id, str) or not req_id:
                        ws.send_text(json.dumps({"type": "denied", "reason": "参数错误"}, ensure_ascii=False))
                        return
                    try:
                        r = handle_request(c, op, user); c.commit()
                    except Exception as e:
                        c.rollback(); print("request failed", t, repr(e), flush=True)
                        r = {"ok": False, "reason": "服务器出错了，请重试"}
                    if r.get("ok"):
                        broadcast({"type": "snapshot", **snapshot(c)})
                    ws.send_text(json.dumps({"type": "ack", "reqId": req_id, **r}, ensure_ascii=False))
                    return
            finally:
                c.close()

class KitchenServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

if __name__ == "__main__":
    if not PASSCODE:
        raise SystemExit("必须设置 KITCHEN_PASSCODE 环境变量")
    print(f"wow-kitchen listening on 127.0.0.1:{PORT}, data={DATA_DIR}", flush=True)
    KitchenServer(("127.0.0.1", PORT), Handler).serve_forever()
