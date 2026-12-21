import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// Cheapest one-way direct fare per (origin, destination, direction, date,
// airline group) for the LCCs (Peach MM, Scoot TR, Thai Lion SL, AirAsia
// group AK from TPE; Tigerair Taiwan IT from RMQ), fetched from Kiwi.com.
// origin: TPE 桃園 / TSA 松山 / RMQ 台中. direction: "out" = origin -> dest,
// "in" = dest -> origin. hand_bags / checked_bags come from Kiwi bagsInfo
// (pieces included in the quoted price); null = row fetched before baggage
// tracking, -1 = Kiwi did not report bagsInfo for that itinerary.
export const onewayFares = sqliteTable(
  "oneway_fares",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    origin: text("origin").notNull().default("TPE"),
    dest: text("dest").notNull(),
    direction: text("direction", { enum: ["out", "in"] }).notNull(),
    date: text("date").notNull(),
    carrier: text("carrier").notNull(),
    price: integer("price").notNull(),
    flightCode: text("flight_code").notNull(),
    depTime: text("dep_time").notNull(),
    arrTime: text("arr_time").notNull(),
    handBags: integer("hand_bags"),
    checkedBags: integer("checked_bags"),
    fetchedAt: integer("fetched_at").notNull(),
  },
  (t) => [
    uniqueIndex("oneway_fares_key").on(t.origin, t.dest, t.direction, t.date, t.carrier),
  ],
);

// Full-service round-trip fares from Kiwi.com return search (EVA BR from
// TPE/TSA, China Airlines CI from TSA/RMQ, ANA NH from TSA, Starlux JX from
// RMQ); their one-way pricing is not comparable, so they are stored as whole
// round trips per carrier.
export const returnFares = sqliteTable(
  "return_fares",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    origin: text("origin").notNull().default("TPE"),
    dest: text("dest").notNull(),
    carrier: text("carrier").notNull().default("BR"),
    outDate: text("out_date").notNull(),
    inDate: text("in_date").notNull(),
    price: integer("price").notNull(),
    outFlight: text("out_flight").notNull(),
    inFlight: text("in_flight").notNull(),
    outDep: text("out_dep").notNull(),
    outArr: text("out_arr").notNull(),
    inDep: text("in_dep").notNull(),
    inArr: text("in_arr").notNull(),
    handBags: integer("hand_bags"),
    checkedBags: integer("checked_bags"),
    fetchedAt: integer("fetched_at").notNull(),
  },
  (t) => [
    uniqueIndex("return_fares_key").on(t.origin, t.dest, t.carrier, t.outDate, t.inDate),
  ],
);

// One row per fetch window (LCC half-month one-way window or full-service
// month return window, per origin) so refreshes can resume and skip fresh
// windows.
export const refreshWindows = sqliteTable("refresh_windows", {
  key: text("key").primaryKey(),
  fetchedAt: integer("fetched_at"),
  lastError: text("last_error"),
  updatedAt: integer("updated_at").notNull(),
});
