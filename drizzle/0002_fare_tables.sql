DROP TABLE entries;
--> statement-breakpoint
DROP TABLE entry_details;
--> statement-breakpoint
CREATE TABLE oneway_fares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dest TEXT NOT NULL,
  direction TEXT NOT NULL,
  date TEXT NOT NULL,
  carrier TEXT NOT NULL,
  price INTEGER NOT NULL,
  flight_code TEXT NOT NULL,
  dep_time TEXT NOT NULL,
  arr_time TEXT NOT NULL,
  fetched_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX oneway_fares_key ON oneway_fares (dest, direction, date, carrier);
--> statement-breakpoint
CREATE TABLE return_fares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dest TEXT NOT NULL,
  out_date TEXT NOT NULL,
  in_date TEXT NOT NULL,
  price INTEGER NOT NULL,
  out_flight TEXT NOT NULL,
  in_flight TEXT NOT NULL,
  out_dep TEXT NOT NULL,
  out_arr TEXT NOT NULL,
  in_dep TEXT NOT NULL,
  in_arr TEXT NOT NULL,
  fetched_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX return_fares_key ON return_fares (dest, out_date, in_date);
--> statement-breakpoint
CREATE TABLE refresh_windows (
  key TEXT PRIMARY KEY,
  fetched_at INTEGER,
  last_error TEXT,
  updated_at INTEGER NOT NULL
);
