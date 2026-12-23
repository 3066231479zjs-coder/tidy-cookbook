-- 双人版（慧厨时光·双人版）新增表：身份/分工、库存、出餐状态、通知、备注、自定义菜。
-- 前端当前用 Zustand persist（localStorage）落地，见 src/lib/duo-store.ts；
-- 这份迁移把同一套数据模型落到 D1，后续接 Worker 协议即可跨设备同步。

CREATE TABLE IF NOT EXISTS duo_member (
  kitchen_id TEXT NOT NULL,
  id         TEXT NOT NULL,            -- 'a' | 'b'，名字绑在人身上不随角色变
  name       TEXT NOT NULL,
  color      TEXT NOT NULL,
  is_cook    INTEGER NOT NULL DEFAULT 0, -- 谁做饭，另一个自动点菜
  PRIMARY KEY (kitchen_id, id)
);

CREATE TABLE IF NOT EXISTS inventory_category (
  kitchen_id TEXT NOT NULL,
  id         TEXT NOT NULL,
  name       TEXT NOT NULL,
  PRIMARY KEY (kitchen_id, id)
);

CREATE TABLE IF NOT EXISTS inventory_item (
  kitchen_id  TEXT NOT NULL,
  id          TEXT NOT NULL,
  name        TEXT NOT NULL,
  qty         REAL NOT NULL DEFAULT 0,
  unit        TEXT NOT NULL,
  step        REAL NOT NULL DEFAULT 1,
  category_id TEXT NOT NULL DEFAULT 'other',
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (kitchen_id, id)
);

CREATE TABLE IF NOT EXISTS cook_status (
  meal_id    TEXT NOT NULL,
  dish_id    TEXT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('todo','cooking','served')),
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (meal_id, dish_id)
);

CREATE TABLE IF NOT EXISTS duo_notification (
  id         TEXT PRIMARY KEY,
  kitchen_id TEXT NOT NULL,
  to_member  TEXT NOT NULL,            -- 'a' | 'b'
  from_name  TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  tab        TEXT NOT NULL,
  is_read    INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_duo_notification_to ON duo_notification(kitchen_id, to_member, created_at);

CREATE TABLE IF NOT EXISTS meal_note (
  meal_id TEXT PRIMARY KEY,
  note    TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS meal_item_note (
  meal_id TEXT NOT NULL,
  dish_id TEXT NOT NULL,
  note    TEXT NOT NULL DEFAULT '',    -- 口味备注：少辣、不要香菜…
  PRIMARY KEY (meal_id, dish_id)
);

CREATE TABLE IF NOT EXISTS custom_dish (
  kitchen_id TEXT NOT NULL,
  id         TEXT NOT NULL,            -- 自定义菜 id 或被编辑覆盖的内置菜 id
  payload    TEXT NOT NULL,            -- Dish JSON
  hidden     INTEGER NOT NULL DEFAULT 0,
  deleted    INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (kitchen_id, id)
);

INSERT OR IGNORE INTO inventory_category (kitchen_id, id, name) VALUES
  ('main', 'meat', '肉类'),
  ('main', 'veggie', '蔬菜'),
  ('main', 'seasoning', '调料'),
  ('main', 'fruit', '水果'),
  ('main', 'staple', '主食'),
  ('main', 'other', '其他');
