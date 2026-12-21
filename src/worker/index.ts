// 日本機票比價 — Cloudflare Worker 版（Workers + D1 + static assets）
//
// Fare source: Kiwi.com GraphQL (api.skypicker.com), TWD tax-inclusive
// prices, 1 adult economy, direct flights only. Origins TPE 桃園 / TSA
// 松山 / RMQ 台中，30 Japanese destinations from TPE. LCCs are priced as
// outbound + inbound one-way sums (mixing airlines allowed); full-service
// carriers use round-trip search. Baggage pieces from Kiwi bagsInfo are
// stored per fare for the UI labels and the 包含來回托運 filter.
//
// Free-tier shape: a full refresh is ~1,287 fetch windows, far beyond one
// invocation's limits (10 ms CPU, 50 subrequests on Workers Free), so
// refresh is chunked — each cron run / manual call processes a few stale
// windows and the next run resumes. Cron fires every minute during the
// morning window (starting 07:56 Taipei) until everything is fresh.
// Writes are diffed against existing rows so D1 rows-written stays low.

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  // Set with `wrangler secret put REFRESH_SECRET` (or dashboard). A correct
  // X-Refresh-Secret header bypasses the manual-refresh cooldown below.
  // Never commit the value.
  REFRESH_SECRET?: string;
}

const DEST_NAMES: Record<string, string> = {
  NRT: "東京成田", HND: "東京羽田", KIX: "大阪關西", UKB: "神戶",
  NGO: "名古屋", FUK: "福岡", OKA: "沖繩那霸", CTS: "札幌新千歲",
  SDJ: "仙台", AOJ: "青森", MYJ: "松山", KMQ: "小松", KIJ: "新潟",
  TOY: "富山", KMJ: "熊本", TAK: "高松", HIJ: "廣島", KOJ: "鹿兒島",
  SHI: "下地島", HKD: "函館", OKJ: "岡山", KCZ: "高知", YGJ: "米子",
  HNA: "花卷", FKS: "福島", AXT: "秋田", KMI: "宮崎", OIT: "大分",
  HSG: "佐賀", ISG: "石垣",
};

const TPE_DESTS = [
  "NRT", "HND", "KIX", "UKB", "NGO", "FUK", "OKA", "CTS", "SDJ", "AOJ", "MYJ",
  "KMQ", "KIJ", "TOY", "KMJ", "TAK", "HIJ", "KOJ", "SHI", "HKD",
  "OKJ", "KCZ", "YGJ", "HNA", "FKS", "AXT", "KMI", "OIT", "HSG", "ISG",
];
const TPE_BR_DESTS = ["NRT", "HND", "KIX", "UKB", "NGO", "FUK", "OKA", "CTS", "SDJ", "AOJ", "MYJ", "KMQ"];
const TPE_CI_DESTS = ["NRT", "KIX", "NGO", "FUK", "OKA", "CTS", "TOY", "KMJ", "TAK", "HIJ", "KOJ"];
const TPE_JX_DESTS = ["NRT", "KIX", "UKB", "NGO", "FUK", "OKA", "CTS", "SDJ", "KMJ", "SHI", "HKD"];
const TPE_LCC_DESTS = [
  "NRT", "HND", "KIX", "NGO", "FUK", "OKA", "CTS", "SDJ", "KMQ", "HKD", "KIJ",
  "OKJ", "KCZ", "YGJ", "HNA", "FKS", "AXT", "KMI", "OIT", "HSG", "ISG",
];
const RMQ_DESTS = ["NRT", "NGO", "OKA", "CTS", "KMJ", "TAK", "SHI"];

interface OriginConfig {
  code: string;
  dests: string[];
  oneway: { carriers: string[]; groups: string[]; dests: string[] } | null;
  returns: { carrier: string; dests: string[] }[];
  airlines: string[];
}

const ORIGINS: OriginConfig[] = [
  {
    code: "TPE",
    dests: TPE_DESTS,
    oneway: {
      carriers: ["MM", "TR", "SL", "AK", "FD", "D7", "XJ", "QZ", "IT", "GK", "VZ"],
      groups: ["MM", "TR", "SL", "AK", "IT", "GK", "VZ"],
      dests: TPE_LCC_DESTS,
    },
    returns: [
      { carrier: "BR", dests: TPE_BR_DESTS },
      { carrier: "CI", dests: TPE_CI_DESTS },
      { carrier: "JX", dests: TPE_JX_DESTS },
      // JL is not sold on Kiwi (verified 2026-12-15) but is queried anyway
      // so fares appear automatically if that changes.
      { carrier: "JL", dests: ["NRT", "NGO"] },
      { carrier: "CX", dests: ["NRT", "KIX", "NGO"] },
    ],
    airlines: ["MM", "BR", "TR", "AK", "SL", "CI", "JX", "IT", "GK", "VZ", "JL", "CX"],
  },
  {
    code: "TSA",
    dests: ["HND"],
    oneway: null,
    returns: [
      { carrier: "BR", dests: ["HND"] },
      { carrier: "CI", dests: ["HND"] },
      { carrier: "NH", dests: ["HND"] },
      { carrier: "JL", dests: ["HND"] },
    ],
    airlines: ["BR", "CI", "NH", "JL"],
  },
  {
    code: "RMQ",
    dests: RMQ_DESTS,
    oneway: { carriers: ["IT"], groups: ["IT"], dests: ["NGO", "OKA"] },
    returns: [
      { carrier: "JX", dests: RMQ_DESTS },
      { carrier: "CI", dests: ["OKA"] },
    ],
    airlines: ["JX", "IT", "CI"],
  },
];

const AIRASIA_CODES = new Set(["AK", "FD", "D7", "XJ", "QZ"]);
const HORIZON_MONTHS = 9;
const FRESH_MS = 20 * 60 * 60 * 1000;
// Windows per invocation. Workers Free allows 50 subrequests and 10 ms CPU;
// each window is 1 Kiwi fetch + 1 D1 read + 1 D1 batch. Keep this small.
const DEFAULT_CHUNK = 5;
const MAX_CHUNK = 10;
// Public manual refresh (no secret) is globally rate-limited to one call
// per cooldown; the timestamp lives in refresh_windows under a special key
// (board stats only read ow:/rt: keys, so it never pollutes them).
const MANUAL_REFRESH_KEY = "__manual_refresh__";
const MANUAL_COOLDOWN_MS = 5 * 60 * 1000;

function carrierGroup(code: string): string {
  return AIRASIA_CODES.has(code) ? "AK" : code;
}
function originConfig(code: string): OriginConfig {
  return ORIGINS.find((o) => o.code === code) ?? (ORIGINS[0] as OriginConfig);
}

// ---------- date helpers ----------
function fmtDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}
function parseDate(s: string): Date {
  return new Date(`${s}T00:00:00Z`);
}
function addDays(s: string, n: number): string {
  const d = parseDate(s);
  d.setUTCDate(d.getUTCDate() + n);
  return fmtDate(d);
}
function taipeiToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
function horizonMonths(today: string): { year: number; month: number }[] {
  const [y = 2026, m = 1] = today.split("-").map(Number);
  const out: { year: number; month: number }[] = [];
  for (let i = 0; i < HORIZON_MONTHS; i++) {
    const d = new Date(Date.UTC(y, m - 1 + i, 1));
    out.push({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 });
  }
  return out;
}
function monthRange(year: number, month: number): { start: string; end: string } {
  return {
    start: fmtDate(new Date(Date.UTC(year, month - 1, 1))),
    end: fmtDate(new Date(Date.UTC(year, month, 0))),
  };
}

// ---------- Kiwi GraphQL ----------
const SEG = `sectorSegments { segment { code carrier { code } source { station { code } localTime } destination { station { code } localTime } } }`;
const BAGS = `bagsInfo { includedHandBags includedCheckedBags }`;
const Q_ONEWAY = `query Q($search: SearchOnewayInput, $filter: ItinerariesFilterInput, $options: ItinerariesOptionsInput) {
  onewayItineraries(search: $search, filter: $filter, options: $options) {
    __typename
    ... on Itineraries { itineraries { __typename ... on ItineraryOneWay { price { amount } ${BAGS} sector { ${SEG} } } } }
    ... on AppError { message }
  }
}`;
const Q_RETURN = `query Q($search: SearchReturnInput, $filter: ItinerariesFilterInput, $options: ItinerariesOptionsInput) {
  returnItineraries(search: $search, filter: $filter, options: $options) {
    __typename
    ... on Itineraries { itineraries { __typename ... on ItineraryReturn { price { amount } ${BAGS} outbound { ${SEG} } inbound { ${SEG} } } } }
    ... on AppError { message }
  }
}`;

interface KiwiSegment {
  code: string;
  carrierCode: string;
  src: string;
  dst: string;
  depLocal: string;
  arrLocal: string;
}
interface KiwiItinerary {
  price: number;
  outbound: KiwiSegment[];
  inbound: KiwiSegment[] | null;
  handBags: number;
  checkedBags: number;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null;
}
function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function asString(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function parseSegments(sector: unknown): KiwiSegment[] {
  const s = asRecord(sector);
  if (!s) return [];
  return asArray(s["sectorSegments"]).flatMap((item) => {
    const seg = asRecord(asRecord(item)?.["segment"]);
    if (!seg) return [];
    const carrier = asRecord(seg["carrier"]);
    const source = asRecord(seg["source"]);
    const destination = asRecord(seg["destination"]);
    return [{
      code: asString(seg["code"]),
      carrierCode: asString(carrier?.["code"]),
      src: asString(asRecord(source?.["station"])?.["code"]),
      dst: asString(asRecord(destination?.["station"])?.["code"]),
      depLocal: asString(source?.["localTime"]),
      arrLocal: asString(destination?.["localTime"]),
    }];
  });
}

async function kiwiSearch(
  feature: "SearchOnewayItinerariesQuery" | "SearchReturnItinerariesQuery",
  query: string,
  search: Record<string, unknown>,
  carriers: string[],
): Promise<KiwiItinerary[]> {
  const body = {
    query,
    variables: {
      search,
      filter: {
        allowChangeInboundDestination: false,
        allowChangeInboundSource: false,
        allowDifferentStationConnection: false,
        enableSelfTransfer: false,
        enableThrowAwayTicketing: false,
        enableTrueHiddenCity: false,
        flightsApiLimit: 50,
        limit: 50,
        transportTypes: ["FLIGHT"],
        maxStopsCount: 0,
        carriers,
      },
      options: {
        sortBy: "PRICE",
        currency: "twd",
        locale: "en",
        market: "tw",
        partner: "skypicker",
        partnerMarket: "tw",
        affilID: "skypicker",
        storeSearch: false,
      },
    },
  };
  const res = await fetch(
    `https://api.skypicker.com/umbrella/v2/graphql?featureName=${feature}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0",
        Origin: "https://www.kiwi.com",
        Referer: "https://www.kiwi.com/",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    },
  );
  if (!res.ok) throw new Error(`Kiwi HTTP ${res.status}`);
  const json: unknown = await res.json();
  const root = asRecord(json);
  const errors = asArray(root?.["errors"]);
  if (errors.length > 0) {
    throw new Error(`Kiwi GraphQL error: ${asString(asRecord(errors[0])?.["message"]).slice(0, 160)}`);
  }
  const data = asRecord(root?.["data"]);
  const node = asRecord(data?.["onewayItineraries"] ?? data?.["returnItineraries"]);
  if (!node) throw new Error("Kiwi 回傳格式異常");
  if (node["__typename"] === "AppError") {
    throw new Error(`Kiwi: ${asString(node["message"]).slice(0, 160)}`);
  }
  return asArray(node["itineraries"]).flatMap((item): KiwiItinerary[] => {
    const it = asRecord(item);
    if (!it) return [];
    const price = Number(asString(asRecord(it["price"])?.["amount"]));
    if (!Number.isFinite(price) || price <= 0) return [];
    const bags = asRecord(it["bagsInfo"]);
    const bagCount = (v: unknown): number =>
      typeof v === "number" && Number.isFinite(v) ? v : -1;
    const handBags = bagCount(bags?.["includedHandBags"]);
    const checkedBags = bagCount(bags?.["includedCheckedBags"]);
    if (it["__typename"] === "ItineraryOneWay") {
      return [{ price, outbound: parseSegments(it["sector"]), inbound: null, handBags, checkedBags }];
    }
    if (it["__typename"] === "ItineraryReturn") {
      return [{
        price,
        outbound: parseSegments(it["outbound"]),
        inbound: parseSegments(it["inbound"]),
        handBags,
        checkedBags,
      }];
    }
    return [];
  });
}

function paxSearch(itinerary: Record<string, unknown>): Record<string, unknown> {
  return {
    itinerary,
    passengers: { adults: 1, children: 0, infants: 0 },
    cabinClass: { cabinClass: "ECONOMY", applyMixedClasses: false },
  };
}

// ---------- refresh windows ----------
type Window =
  | {
      kind: "ow"; key: string; origin: string; dest: string;
      direction: "out" | "in"; start: string; end: string;
      carriers: string[]; groups: string[];
    }
  | {
      kind: "rt"; key: string; origin: string; dest: string;
      carrier: string; monthStart: string; monthEnd: string;
    };

function buildWindows(today: string, originCode?: string): Window[] {
  const windows: Window[] = [];
  for (const origin of ORIGINS) {
    if (originCode && origin.code !== originCode) continue;
    for (const { year, month } of horizonMonths(today)) {
      const { start, end } = monthRange(year, month);
      const mid = `${start.slice(0, 8)}14`;
      const halves: [string, string][] = [[start, mid], [addDays(mid, 1), end]];
      if (origin.oneway) {
        for (const dest of origin.oneway.dests) {
          for (const direction of ["out", "in"] as const) {
            for (const [hStart, hEnd] of halves) {
              if (hEnd < today) continue;
              windows.push({
                kind: "ow",
                key: `ow:${origin.code}:${dest}:${direction}:${hStart}:${origin.oneway.groups.join("")}`,
                origin: origin.code, dest, direction,
                start: hStart < today ? today : hStart, end: hEnd,
                carriers: origin.oneway.carriers, groups: origin.oneway.groups,
              });
            }
          }
        }
      }
      for (const { carrier, dests } of origin.returns) {
        for (const dest of dests) {
          if (end < today) continue;
          windows.push({
            kind: "rt",
            key: `rt:${origin.code}:${dest}:${carrier}:${start.slice(0, 7)}`,
            origin: origin.code, dest, carrier,
            monthStart: start < today ? today : start, monthEnd: end,
          });
        }
      }
    }
  }
  return windows;
}

// ---------- D1 diff write ----------
// Rows are plain column maps. Only inserted/changed/deleted rows are
// written, keeping D1 rows-written (100k/day free) in budget after the
// first fill. fetched_at is excluded from change detection.
type Row = Record<string, string | number | null>;

async function diffWrite(
  env: Env,
  table: "oneway_fares" | "return_fares",
  keyCols: string[],
  scopeSql: string,
  scopeBinds: (string | number)[],
  newRows: Map<string, Row>,
  now: number,
): Promise<D1PreparedStatement[]> {
  const cols = Object.keys([...newRows.values()][0] ?? {});
  const existing = await env.DB.prepare(
    `SELECT id, ${[...keyCols, ...cols.filter((c) => !keyCols.includes(c))].join(", ")} FROM ${table} WHERE ${scopeSql}`,
  ).bind(...scopeBinds).all<Row & { id: number }>();

  const statements: D1PreparedStatement[] = [];
  const deleteIds: number[] = [];
  const seen = new Set<string>();
  for (const old of existing.results) {
    const key = keyCols.map((c) => String(old[c])).join("|");
    const next = newRows.get(key);
    if (!next) {
      deleteIds.push(old.id);
      continue;
    }
    seen.add(key);
    const changed = cols.some((c) => !keyCols.includes(c) && old[c] !== next[c]);
    if (!changed) newRows.delete(key);
  }
  void seen;
  for (let i = 0; i < deleteIds.length; i += 90) {
    const chunk = deleteIds.slice(i, i + 90);
    statements.push(
      env.DB.prepare(
        `DELETE FROM ${table} WHERE id IN (${chunk.map(() => "?").join(",")})`,
      ).bind(...chunk),
    );
  }
  const upserts = [...newRows.values()];
  if (upserts.length > 0 && cols.length > 0) {
    const allCols = [...cols, "fetched_at"];
    const updateCols = cols.filter((c) => !keyCols.includes(c));
    // D1 allows max 100 bound parameters per query.
    const perStmt = Math.max(1, Math.floor(90 / allCols.length));
    for (let i = 0; i < upserts.length; i += perStmt) {
      const chunk = upserts.slice(i, i + perStmt);
      const valuesSql = chunk
        .map(() => `(${allCols.map(() => "?").join(",")})`)
        .join(",");
      const binds: (string | number | null)[] = [];
      for (const row of chunk) {
        for (const c of cols) binds.push(row[c] ?? null);
        binds.push(now);
      }
      statements.push(
        env.DB.prepare(
          `INSERT INTO ${table} (${allCols.join(",")}) VALUES ${valuesSql}
           ON CONFLICT(${keyCols.join(",")}) DO UPDATE SET
           ${[...updateCols, "fetched_at"].map((c) => `${c}=excluded.${c}`).join(",")}`,
        ).bind(...binds),
      );
    }
  }
  return statements;
}

async function runWindow(env: Env, win: Window, today: string): Promise<void> {
  const now = Date.now();
  let statements: D1PreparedStatement[];
  if (win.kind === "ow") {
    const src = win.direction === "out" ? win.origin : win.dest;
    const dst = win.direction === "out" ? win.dest : win.origin;
    const itineraries = await kiwiSearch(
      "SearchOnewayItinerariesQuery", Q_ONEWAY,
      paxSearch({
        source: { ids: [`Airport:${src}`] },
        destination: { ids: [`Airport:${dst}`] },
        outboundDepartureDate: { start: `${win.start}T00:00:00`, end: `${win.end}T23:59:59` },
      }),
      win.carriers,
    );
    const best = new Map<string, Row>();
    for (const it of itineraries) {
      const seg = it.outbound[0];
      if (!seg || it.outbound.length !== 1) continue;
      if (seg.src !== src || seg.dst !== dst) continue;
      const group = carrierGroup(seg.carrierCode);
      if (!win.groups.includes(group)) continue;
      const date = seg.depLocal.slice(0, 10);
      if (date < win.start || date > win.end || date < today) continue;
      const row: Row = {
        origin: win.origin, dest: win.dest, direction: win.direction, date,
        carrier: group, price: Math.round(it.price),
        flight_code: `${seg.carrierCode}${seg.code}`,
        dep_time: seg.depLocal.slice(11, 16), arr_time: seg.arrLocal.slice(11, 16),
        hand_bags: it.handBags, checked_bags: it.checkedBags,
      };
      const key = `${win.origin}|${win.dest}|${win.direction}|${date}|${group}`;
      const prev = best.get(key);
      if (!prev || (row["price"] as number) < (prev["price"] as number)) best.set(key, row);
    }
    const hadRows = best.size > 0;
    statements = await diffWrite(
      env, "oneway_fares",
      ["origin", "dest", "direction", "date", "carrier"],
      "origin=? AND dest=? AND direction=? AND date>=? AND date<=?",
      [win.origin, win.dest, win.direction, win.start, win.end],
      best, now,
    );
    // Empty result: diffWrite had no columns to compare; still clear scope.
    if (!hadRows && statements.length === 0) {
      statements = [env.DB.prepare(
        "DELETE FROM oneway_fares WHERE origin=? AND dest=? AND direction=? AND date>=? AND date<=?",
      ).bind(win.origin, win.dest, win.direction, win.start, win.end)];
    }
  } else {
    const itineraries = await kiwiSearch(
      "SearchReturnItinerariesQuery", Q_RETURN,
      paxSearch({
        source: { ids: [`Airport:${win.origin}`] },
        destination: { ids: [`Airport:${win.dest}`] },
        outboundDepartureDate: { start: `${win.monthStart}T00:00:00`, end: `${win.monthEnd}T23:59:59` },
        inboundDepartureDate: {
          start: `${addDays(win.monthStart, 3)}T00:00:00`,
          end: `${addDays(win.monthEnd, 9)}T23:59:59`,
        },
      }),
      [win.carrier],
    );
    const best = new Map<string, Row>();
    for (const it of itineraries) {
      const out = it.outbound[0];
      const inbound = it.inbound?.[0];
      if (!out || !inbound || it.outbound.length !== 1 || it.inbound?.length !== 1) continue;
      if (out.src !== win.origin || out.dst !== win.dest) continue;
      if (inbound.src !== win.dest || inbound.dst !== win.origin) continue;
      if (out.carrierCode !== win.carrier || inbound.carrierCode !== win.carrier) continue;
      const outDate = out.depLocal.slice(0, 10);
      const inDate = inbound.depLocal.slice(0, 10);
      if (outDate < win.monthStart || outDate > win.monthEnd || outDate < today) continue;
      const length = Math.round(
        (parseDate(inDate).getTime() - parseDate(outDate).getTime()) / 86_400_000,
      ) + 1;
      if (length < 4 || length > 10) continue;
      const row: Row = {
        origin: win.origin, dest: win.dest, carrier: win.carrier,
        out_date: outDate, in_date: inDate, price: Math.round(it.price),
        out_flight: `${out.carrierCode}${out.code}`,
        in_flight: `${inbound.carrierCode}${inbound.code}`,
        out_dep: out.depLocal.slice(11, 16), out_arr: out.arrLocal.slice(11, 16),
        in_dep: inbound.depLocal.slice(11, 16), in_arr: inbound.arrLocal.slice(11, 16),
        hand_bags: it.handBags, checked_bags: it.checkedBags,
      };
      const key = `${win.origin}|${win.dest}|${win.carrier}|${outDate}|${inDate}`;
      const prev = best.get(key);
      if (!prev || (row["price"] as number) < (prev["price"] as number)) best.set(key, row);
    }
    const hadRows = best.size > 0;
    statements = await diffWrite(
      env, "return_fares",
      ["origin", "dest", "carrier", "out_date", "in_date"],
      "origin=? AND dest=? AND carrier=? AND out_date>=? AND out_date<=?",
      [win.origin, win.dest, win.carrier, win.monthStart, win.monthEnd],
      best, now,
    );
    if (!hadRows && statements.length === 0) {
      statements = [env.DB.prepare(
        "DELETE FROM return_fares WHERE origin=? AND dest=? AND carrier=? AND out_date>=? AND out_date<=?",
      ).bind(win.origin, win.dest, win.carrier, win.monthStart, win.monthEnd)];
    }
  }
  statements.push(
    env.DB.prepare(
      `INSERT INTO refresh_windows (key, fetched_at, last_error, updated_at)
       VALUES (?, ?, NULL, ?)
       ON CONFLICT(key) DO UPDATE SET fetched_at=excluded.fetched_at,
         last_error=NULL, updated_at=excluded.updated_at`,
    ).bind(win.key, now, now),
  );
  await env.DB.batch(statements);
}

interface RefreshResult {
  processed: number;
  failed: number;
  remaining: number;
  total: number;
  fetchedAt: number | null;
}

async function refreshChunk(
  env: Env,
  opts: { force: boolean; limit: number; offset: number },
): Promise<RefreshResult> {
  const today = taipeiToday();
  const windows = buildWindows(today);
  const now = Date.now();
  let pending: Window[];
  if (opts.force) {
    pending = windows.slice(opts.offset);
  } else {
    const fresh = await env.DB.prepare(
      "SELECT key, fetched_at FROM refresh_windows WHERE fetched_at > ?",
    ).bind(now - FRESH_MS).all<{ key: string; fetched_at: number }>();
    const freshKeys = new Set(fresh.results.map((r) => r.key));
    pending = windows.filter((w) => !freshKeys.has(w.key));
  }
  const chunk = pending.slice(0, opts.limit);
  let processed = 0;
  let failed = 0;
  await Promise.all(chunk.map(async (win) => {
    try {
      await runWindow(env, win, today);
      processed++;
    } catch (e) {
      failed++;
      const message = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      await env.DB.prepare(
        `INSERT INTO refresh_windows (key, fetched_at, last_error, updated_at)
         VALUES (?, NULL, ?, ?)
         ON CONFLICT(key) DO UPDATE SET last_error=excluded.last_error,
           updated_at=excluded.updated_at`,
      ).bind(win.key, message, Date.now()).run().catch(() => undefined);
    }
  }));
  if (pending.length <= opts.limit) {
    // Last chunk of this cycle: drop past fares.
    await env.DB.batch([
      env.DB.prepare("DELETE FROM oneway_fares WHERE date < ?").bind(today),
      env.DB.prepare("DELETE FROM return_fares WHERE out_date < ?").bind(today),
    ]).catch(() => undefined);
  }
  const latest = await env.DB.prepare(
    "SELECT MAX(fetched_at) AS m FROM refresh_windows WHERE key != ?",
  ).bind(MANUAL_REFRESH_KEY).first<{ m: number | null }>();
  return {
    processed,
    failed,
    remaining: Math.max(0, pending.length - processed - failed),
    total: windows.length,
    fetchedAt: latest?.m ?? null,
  };
}

// ---------- board API ----------
interface AggRow { dest: string; direction: string; date: string; p: number; pc: number | null }
interface RetAggRow { dest: string; p: number; pc: number | null }
interface OnewayRow {
  direction: string; date: string; carrier: string; price: number;
  flight_code: string; dep_time: string; arr_time: string;
  hand_bags: number | null; checked_bags: number | null;
}
interface ReturnRow {
  carrier: string; out_date: string; in_date: string; price: number;
  out_flight: string; in_flight: string; out_dep: string; out_arr: string;
  in_dep: string; in_arr: string;
  hand_bags: number | null; checked_bags: number | null;
}
interface StateRow {
  key: string; fetched_at: number | null;
  last_error: string | null; updated_at: number;
}

function cheapestByDest(
  agg: AggRow[], retAgg: RetAggRow[], checkedOnly: boolean,
): Map<string, number> {
  const outBest = new Map<string, number>();
  const inBest = new Map<string, number>();
  for (const r of agg) {
    const price = checkedOnly ? r.pc : r.p;
    if (price === null) continue;
    (r.direction === "out" ? outBest : inBest).set(`${r.dest}|${r.date}`, price);
  }
  const best = new Map<string, number>();
  const consider = (dest: string, price: number) => {
    const prev = best.get(dest);
    if (prev === undefined || price < prev) best.set(dest, price);
  };
  for (const [key, outPrice] of outBest) {
    const [dest = "", date = ""] = key.split("|");
    for (let length = 4; length <= 10; length++) {
      const inPrice = inBest.get(`${dest}|${addDays(date, length - 1)}`);
      if (inPrice !== undefined) consider(dest, outPrice + inPrice);
    }
  }
  for (const r of retAgg) {
    const price = checkedOnly ? r.pc : r.p;
    if (price !== null) consider(r.dest, price);
  }
  return best;
}

async function getBoard(env: Env, originCode: string, destParam: string | null) {
  const config = originConfig(originCode);
  const dest =
    destParam && config.dests.includes(destParam)
      ? destParam
      : (config.dests[0] as string);
  const today = taipeiToday();
  const [agg, retAgg, oneway, returns, states, nullBags] = await env.DB.batch([
    env.DB.prepare(
      `SELECT dest, direction, date, MIN(price) AS p,
         MIN(CASE WHEN checked_bags > 0 THEN price END) AS pc
       FROM oneway_fares WHERE origin = ? AND date >= ?
       GROUP BY dest, direction, date`,
    ).bind(config.code, today),
    env.DB.prepare(
      `SELECT dest, MIN(price) AS p,
         MIN(CASE WHEN checked_bags > 0 THEN price END) AS pc
       FROM return_fares WHERE origin = ? AND out_date >= ? GROUP BY dest`,
    ).bind(config.code, today),
    env.DB.prepare(
      `SELECT direction, date, carrier, price, flight_code, dep_time,
         arr_time, hand_bags, checked_bags
       FROM oneway_fares WHERE origin = ? AND dest = ? AND date >= ?
       ORDER BY date, price`,
    ).bind(config.code, dest, today),
    env.DB.prepare(
      `SELECT carrier, out_date, in_date, price, out_flight, in_flight,
         out_dep, out_arr, in_dep, in_arr, hand_bags, checked_bags
       FROM return_fares WHERE origin = ? AND dest = ? AND out_date >= ?
       ORDER BY out_date, price`,
    ).bind(config.code, dest, today),
    env.DB.prepare(
      `SELECT key, fetched_at, last_error, updated_at FROM refresh_windows
       WHERE key LIKE ? OR key LIKE ?`,
    ).bind(`ow:${config.code}:%`, `rt:${config.code}:%`),
    env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM oneway_fares WHERE origin = ? AND checked_bags IS NULL) +
         (SELECT COUNT(*) FROM return_fares WHERE origin = ? AND checked_bags IS NULL) AS n`,
    ).bind(config.code, config.code),
  ]) as [
    D1Result<AggRow>, D1Result<RetAggRow>, D1Result<OnewayRow>,
    D1Result<ReturnRow>, D1Result<StateRow>, D1Result<{ n: number }>,
  ];

  const cheapest = cheapestByDest(agg.results, retAgg.results, false);
  const cheapestChecked = cheapestByDest(agg.results, retAgg.results, true);
  const windows = buildWindows(today, config.code);
  const stateByKey = new Map(states.results.map((s) => [s.key, s]));
  const now = Date.now();
  const windowsDone = windows.filter((w) => {
    const fetchedAt = stateByKey.get(w.key)?.fetched_at;
    return fetchedAt != null && now - fetchedAt <= FRESH_MS;
  }).length;
  const fetchedAts = windows
    .map((w) => stateByKey.get(w.key)?.fetched_at)
    .filter((v): v is number => typeof v === "number");
  const errors = windows
    .map((w) => stateByKey.get(w.key))
    .filter((s): s is StateRow => !!s?.last_error)
    .sort((a, b) => b.updated_at - a.updated_at);
  const toFare = (f: OnewayRow) => ({
    date: f.date, carrier: f.carrier, price: f.price, flight: f.flight_code,
    dep: f.dep_time, arr: f.arr_time,
    handBags: f.hand_bags, checkedBags: f.checked_bags,
  });
  return {
    origin: config.code,
    dest,
    airlines: config.airlines,
    destinations: config.dests.map((code) => ({
      code,
      name: DEST_NAMES[code] ?? code,
      cheapest: cheapest.get(code) ?? null,
      cheapestWithCheckedBaggage: cheapestChecked.get(code) ?? null,
    })),
    outFares: oneway.results.filter((f) => f.direction === "out").map(toFare),
    inFares: oneway.results.filter((f) => f.direction === "in").map(toFare),
    returnFares: returns.results.map((r) => ({
      carrier: r.carrier, outDate: r.out_date, inDate: r.in_date,
      price: r.price, outFlight: r.out_flight, inFlight: r.in_flight,
      outDep: r.out_dep, outArr: r.out_arr, inDep: r.in_dep, inArr: r.in_arr,
      handBags: r.hand_bags, checkedBags: r.checked_bags,
    })),
    fetchedAt: fetchedAts.length > 0 ? Math.max(...fetchedAts) : null,
    windowsDone,
    windowsTotal: windows.length,
    lastError: errors[0]?.last_error ?? null,
    baggageReady: (nullBags.results[0]?.n ?? 0) === 0,
  };
}

// ---------- HTTP ----------
function json(data: unknown, status = 200, cache = false): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cache ? "public, max-age=300" : "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function secretMatches(env: Env, provided: string | null): Promise<boolean> {
  if (!env.REFRESH_SECRET || !provided) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(env.REFRESH_SECRET)),
    crypto.subtle.digest("SHA-256", enc.encode(provided)),
  ]);
  const av = new Uint8Array(a);
  const bv = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < av.length; i++) diff |= (av[i] as number) ^ (bv[i] as number);
  return diff === 0;
}

// Atomically claim the manual-refresh slot. Returns 0 when claimed, else
// seconds until the cooldown expires. The conditional upsert makes two
// simultaneous calls race-safe: only one updates the row.
async function claimManualRefresh(env: Env): Promise<number> {
  const now = Date.now();
  const res = await env.DB.prepare(
    `INSERT INTO refresh_windows (key, fetched_at, last_error, updated_at)
     VALUES (?, ?, NULL, ?)
     ON CONFLICT(key) DO UPDATE SET fetched_at=excluded.fetched_at,
       updated_at=excluded.updated_at
     WHERE refresh_windows.fetched_at IS NULL
        OR refresh_windows.fetched_at <= ?`,
  ).bind(MANUAL_REFRESH_KEY, now, now, now - MANUAL_COOLDOWN_MS).run();
  if ((res.meta.changes ?? 0) > 0) return 0;
  const row = await env.DB.prepare(
    "SELECT fetched_at FROM refresh_windows WHERE key = ?",
  ).bind(MANUAL_REFRESH_KEY).first<{ fetched_at: number | null }>();
  const last = row?.fetched_at ?? now;
  return Math.max(1, Math.ceil((last + MANUAL_COOLDOWN_MS - now) / 1000));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/board") {
        if (request.method !== "GET") return json({ error: "method not allowed" }, 405);
        const origin = url.searchParams.get("origin") ?? "TPE";
        const dest = url.searchParams.get("dest");
        if (!ORIGINS.some((o) => o.code === origin)) {
          return json({ error: "origin 必須是 TPE、TSA 或 RMQ" }, 400);
        }
        if (dest !== null && !(dest in DEST_NAMES)) {
          return json({ error: "dest 不是支援的日本航點代碼" }, 400);
        }
        return json(await getBoard(env, origin, dest), 200, true);
      }
      if (url.pathname === "/api/refresh") {
        if (request.method !== "POST") return json({ error: "method not allowed" }, 405);
        // Public manual refresh: allowed, but globally rate-limited to one
        // call per 5 minutes and always one non-force chunk (body params
        // ignored, so nobody can force re-fetch fresh windows). A correct
        // REFRESH_SECRET bypasses the cooldown and may pass force/limit/
        // offset. Daily cron is unaffected. For extra protection add a
        // Cloudflare WAF rate-limiting rule on /api/refresh (see README).
        const owner = await secretMatches(
          env,
          request.headers.get("X-Refresh-Secret"),
        );
        if (!owner) {
          const retryAfterSeconds = await claimManualRefresh(env);
          if (retryAfterSeconds > 0) {
            const minutes = Math.ceil(retryAfterSeconds / 60);
            return json(
              {
                error: `剛抓過價了，還要等 ${minutes} 分鐘才能再抓；票價也會由每日排程自動更新`,
                retryAfterSeconds,
              },
              429,
            );
          }
          return json(
            await refreshChunk(env, {
              force: false,
              limit: DEFAULT_CHUNK,
              offset: 0,
            }),
          );
        }
        let force = false;
        let limit = DEFAULT_CHUNK;
        let offset = 0;
        const body: unknown = await request.json().catch(() => null);
        if (typeof body === "object" && body !== null) {
          const b = body as Record<string, unknown>;
          force = b["force"] === true;
          if (typeof b["limit"] === "number" && Number.isFinite(b["limit"])) {
            limit = Math.min(MAX_CHUNK, Math.max(1, Math.floor(b["limit"])));
          }
          if (typeof b["offset"] === "number" && Number.isFinite(b["offset"])) {
            offset = Math.max(0, Math.floor(b["offset"]));
          }
        }
        return json(await refreshChunk(env, { force, limit, offset }));
      }
      if (url.pathname.startsWith("/api/")) return json({ error: "not found" }, 404);
      return env.ASSETS.fetch(request);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      return json({ error: message.slice(0, 300) }, 500);
    }
  },

  // Cron: every minute during the morning refresh window (see
  // wrangler.toml). Each run processes one small chunk of stale windows;
  // when everything is fresh this is a cheap no-op check.
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      refreshChunk(env, { force: false, limit: DEFAULT_CHUNK, offset: 0 })
        .then((r) => console.log("refresh chunk", JSON.stringify(r)))
        .catch((e) => console.error("refresh failed", String(e))),
    );
  },
} satisfies ExportedHandler<Env>;
