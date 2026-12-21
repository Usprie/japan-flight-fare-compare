-- 日本機票比價 D1 schema（對應原 drizzle schema 最終狀態）
CREATE TABLE oneway_fares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  origin TEXT NOT NULL DEFAULT 'TPE',
  dest TEXT NOT NULL,
  direction TEXT NOT NULL,
  date TEXT NOT NULL,
  carrier TEXT NOT NULL,
  price INTEGER NOT NULL,
  flight_code TEXT NOT NULL,
  dep_time TEXT NOT NULL,
  arr_time TEXT NOT NULL,
  hand_bags INTEGER,
  checked_bags INTEGER,
  fetched_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX oneway_fares_key
  ON oneway_fares (origin, dest, direction, date, carrier);

CREATE TABLE return_fares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  origin TEXT NOT NULL DEFAULT 'TPE',
  dest TEXT NOT NULL,
  carrier TEXT NOT NULL DEFAULT 'BR',
  out_date TEXT NOT NULL,
  in_date TEXT NOT NULL,
  price INTEGER NOT NULL,
  out_flight TEXT NOT NULL,
  in_flight TEXT NOT NULL,
  out_dep TEXT NOT NULL,
  out_arr TEXT NOT NULL,
  in_dep TEXT NOT NULL,
  in_arr TEXT NOT NULL,
  hand_bags INTEGER,
  checked_bags INTEGER,
  fetched_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX return_fares_key
  ON return_fares (origin, dest, carrier, out_date, in_date);

CREATE TABLE refresh_windows (
  key TEXT PRIMARY KEY,
  fetched_at INTEGER,
  last_error TEXT,
  updated_at INTEGER NOT NULL
);
