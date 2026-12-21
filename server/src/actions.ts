// 日本機票比價 actions.
//
// Fare source: Kiwi.com GraphQL (api.skypicker.com), TWD tax-inclusive prices,
// 1 adult economy, direct flights only. Three origins, each with the airlines
// that actually fly direct to Japan from it (verified against Kiwi
// 2026-12-15):
// - TPE 桃園國際機場: MM/BR/TR/AK/SL/CI/JX/IT/GK/VZ to 30 Japanese
//   destinations, incl. Hokuriku KMQ 小松 (BR+IT), KIJ 新潟 (IT), TOY 富山
//   (CI); NTQ 能登 has no Taiwan direct flights. Tigerair Taiwan IT serves
//   21 of the 30 (incl. IT-only OKJ/KCZ/YGJ/HNA/FKS/AXT/KMI/OIT/HSG/ISG).
//   Jetstar Japan GK serves NRT/KIX and VietJet Thailand VZ serves
//   KIX/OKA/CTS (verified 2026-12-15; no JQ/3K/VJ Taiwan-Japan flights, and
//   neither GK nor VZ serves TSA/RMQ). Cathay Pacific CX flies TPE-NRT/KIX/NGO
//   (round-trip search, checked bag 1). Japan Airlines JL (TPE-NRT/NGO,
//   TSA-HND) is not sold on Kiwi at all (verified 2026-12-15: return and
//   one-way searches return zero itineraries in every month probed); it is
//   still queried daily so fares appear automatically if Kiwi starts
//   selling JL, and the UI says so honestly meanwhile. NH has no own-metal TPE-Japan
//   flights; Kiwi only sells BR-operated NH codeshares at ~NT$58k, so NH is
//   TSA-only.
// - TSA 台北松山: BR/CI/NH/JL to Tokyo Haneda only (JL not sold on Kiwi, IT
//   does not serve TSA).
// - RMQ 台中: Starlux JX (NRT/NGO/OKA/CTS/KMJ/TAK/SHI), Tigerair Taiwan IT
//   (NGO/OKA), China Airlines CI (OKA).
// LCCs (MM/TR/SL/AK/IT/GK/VZ): one-way searches in half-month windows, both
// directions; combos are the sum of outbound + inbound one-way fares (mixing
// airlines allowed). Full-service carriers (BR/CI/NH/JX/JL/CX): round-trip
// searches per month, because their one-way fares on Kiwi are far above half
// the round-trip fare and would misrepresent them.
// Baggage: each itinerary's bagsInfo (includedHandBags / includedCheckedBags)
// is stored with the fare so the UI can label whether checked baggage is
// included. Verified 2026-12-15: LCC cheapest fares = hand 1 / checked 0;
// BR/CI/JX round trips = hand 1 / checked 1; NH cheapest = hand 1 / checked 0.
// Refresh runs daily via cron, on demand from the page, and once after submit.
// Each fetch window is recorded in refresh_windows so a refresh can resume
// and skip windows fetched within the last 20 hours.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, eq, gte, isNull, lte, lt } from "drizzle-orm";
import * as schema from "./schema";

const DEST_NAMES: Record<string, string> = {
  NRT: "東京成田",
  HND: "東京羽田",
  KIX: "大阪關西",
  UKB: "神戶",
  NGO: "名古屋",
  FUK: "福岡",
  OKA: "沖繩那霸",
  CTS: "札幌新千歲",
  SDJ: "仙台",
  AOJ: "青森",
  MYJ: "松山",
  KMQ: "小松",
  KIJ: "新潟",
  TOY: "富山",
  KMJ: "熊本",
  TAK: "高松",
  HIJ: "廣島",
  KOJ: "鹿兒島",
  SHI: "下地島",
  HKD: "函館",
  OKJ: "岡山",
  KCZ: "高知",
  YGJ: "米子",
  HNA: "花卷",
  FKS: "福島",
  AXT: "秋田",
  KMI: "宮崎",
  OIT: "大分",
  HSG: "佐賀",
  ISG: "石垣",
};
const ALL_DEST_CODES = Object.keys(DEST_NAMES) as [string, ...string[]];

const TPE_DESTS = [
  "NRT", "HND", "KIX", "UKB", "NGO", "FUK", "OKA", "CTS", "SDJ", "AOJ", "MYJ",
  "KMQ", "KIJ", "TOY", "KMJ", "TAK", "HIJ", "KOJ", "SHI", "HKD",
  "OKJ", "KCZ", "YGJ", "HNA", "FKS", "AXT", "KMI", "OIT", "HSG", "ISG",
];
// Full-service round-trip destinations from TPE (verified 2026-12-15 return
// search; UKB 神戶 BR+JX and TOY 富山 CI found in the Hokuriku/IT sweep).
const TPE_BR_DESTS = ["NRT", "HND", "KIX", "UKB", "NGO", "FUK", "OKA", "CTS", "SDJ", "AOJ", "MYJ", "KMQ"];
const TPE_CI_DESTS = ["NRT", "KIX", "NGO", "FUK", "OKA", "CTS", "TOY", "KMJ", "TAK", "HIJ", "KOJ"];
const TPE_JX_DESTS = ["NRT", "KIX", "UKB", "NGO", "FUK", "OKA", "CTS", "SDJ", "KMJ", "SHI", "HKD"];
// Destinations with at least one LCC (MM/TR/SL/AK/IT/GK/VZ) direct from TPE;
// Tigerair Taiwan IT alone adds SDJ/KMQ/HKD/KIJ plus the ten IT-only dests.
// GK (NRT/KIX) and VZ (KIX/OKA/CTS) add no new destinations.
const TPE_LCC_DESTS = [
  "NRT", "HND", "KIX", "NGO", "FUK", "OKA", "CTS", "SDJ", "KMQ", "HKD", "KIJ",
  "OKJ", "KCZ", "YGJ", "HNA", "FKS", "AXT", "KMI", "OIT", "HSG", "ISG",
];
const RMQ_DESTS = ["NRT", "NGO", "OKA", "CTS", "KMJ", "TAK", "SHI"];

interface OriginConfig {
  code: string;
  dests: string[];
  // LCC one-way search: Kiwi carrier codes to request, the groups kept after
  // folding AirAsia subsidiaries into AK, and destinations served.
  oneway: { carriers: string[]; groups: string[]; dests: string[] } | null;
  // Full-service round-trip search per carrier.
  returns: { carrier: string; dests: string[] }[];
  airlines: string[]; // pill order in the UI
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
const ORIGIN_CODES = ORIGINS.map((o) => o.code) as [string, ...string[]];
function originConfig(code: string): OriginConfig {
  return ORIGINS.find((o) => o.code === code) ?? (ORIGINS[0] as OriginConfig);
}

const AIRASIA_CODES = new Set(["AK", "FD", "D7", "XJ", "QZ"]);

const HORIZON_MONTHS = 9;
const FRESH_MS = 20 * 60 * 60 * 1000;
const REFRESH_BUDGET_MS = 100_000;
const CONCURRENCY = 10;

function carrierGroup(code: string): string {
  return AIRASIA_CODES.has(code) ? "AK" : code;
}

// ---------- date helpers (yyyy-mm-dd strings, UTC math) ----------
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
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return parts; // en-CA gives yyyy-mm-dd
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
  const start = fmtDate(new Date(Date.UTC(year, month - 1, 1)));
  const end = fmtDate(new Date(Date.UTC(year, month, 0)));
  return { start, end };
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
  // Pieces included in the quoted price; -1 when Kiwi omits bagsInfo.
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
    return [
      {
        code: asString(seg["code"]),
        carrierCode: asString(carrier?.["code"]),
        src: asString(asRecord(source?.["station"])?.["code"]),
        dst: asString(asRecord(destination?.["station"])?.["code"]),
        depLocal: asString(source?.["localTime"]),
        arrLocal: asString(destination?.["localTime"]),
      },
    ];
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
      return [
        { price, outbound: parseSegments(it["sector"]), inbound: null, handBags, checkedBags },
      ];
    }
    if (it["__typename"] === "ItineraryReturn") {
      return [
        {
          price,
          outbound: parseSegments(it["outbound"]),
          inbound: parseSegments(it["inbound"]),
          handBags,
          checkedBags,
        },
      ];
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
      kind: "ow";
      key: string;
      origin: string;
      dest: string;
      direction: "out" | "in";
      start: string;
      end: string;
      carriers: string[];
      groups: string[];
    }
  | {
      kind: "rt";
      key: string;
      origin: string;
      dest: string;
      carrier: string;
      monthStart: string;
      monthEnd: string;
    };

function buildWindows(today: string, originCode?: string): Window[] {
  const windows: Window[] = [];
  for (const origin of ORIGINS) {
    if (originCode && origin.code !== originCode) continue;
    for (const { year, month } of horizonMonths(today)) {
      const { start, end } = monthRange(year, month);
      const mid = `${start.slice(0, 8)}14`;
      const halves: [string, string][] = [
        [start, mid],
        [addDays(mid, 1), end],
      ];
      if (origin.oneway) {
        for (const dest of origin.oneway.dests) {
          for (const direction of ["out", "in"] as const) {
            for (const [hStart, hEnd] of halves) {
              if (hEnd < today) continue;
              windows.push({
                kind: "ow",
                // Carrier groups in the key: changing an origin's LCC set
                // (e.g. adding IT) invalidates its old windows so the new
                // airline's fares are fetched on the next refresh.
                key: `ow:${origin.code}:${dest}:${direction}:${hStart}:${origin.oneway.groups.join("")}`,
                origin: origin.code,
                dest,
                direction,
                start: hStart < today ? today : hStart,
                end: hEnd,
                carriers: origin.oneway.carriers,
                groups: origin.oneway.groups,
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
            origin: origin.code,
            dest,
            carrier,
            monthStart: start < today ? today : start,
            monthEnd: end,
          });
        }
      }
    }
  }
  return windows;
}

async function runWindow(ctx: Ctx, win: Window, today: string): Promise<void> {
  const db = ctx.db<typeof schema>();
  const now = Date.now();
  if (win.kind === "ow") {
    const src = win.direction === "out" ? win.origin : win.dest;
    const dst = win.direction === "out" ? win.dest : win.origin;
    const itineraries = await kiwiSearch(
      "SearchOnewayItinerariesQuery",
      Q_ONEWAY,
      paxSearch({
        source: { ids: [`Airport:${src}`] },
        destination: { ids: [`Airport:${dst}`] },
        outboundDepartureDate: {
          start: `${win.start}T00:00:00`,
          end: `${win.end}T23:59:59`,
        },
      }),
      win.carriers,
    );
    const best = new Map<string, typeof schema.onewayFares.$inferInsert>();
    for (const it of itineraries) {
      const seg = it.outbound[0];
      if (!seg || it.outbound.length !== 1) continue;
      if (seg.src !== src || seg.dst !== dst) continue;
      const group = carrierGroup(seg.carrierCode);
      if (!win.groups.includes(group)) continue;
      const date = seg.depLocal.slice(0, 10);
      if (date < win.start || date > win.end || date < today) continue;
      const key = `${date}|${group}`;
      const row = {
        origin: win.origin,
        dest: win.dest,
        direction: win.direction,
        date,
        carrier: group,
        price: Math.round(it.price),
        flightCode: `${seg.carrierCode}${seg.code}`,
        depTime: seg.depLocal.slice(11, 16),
        arrTime: seg.arrLocal.slice(11, 16),
        handBags: it.handBags,
        checkedBags: it.checkedBags,
        fetchedAt: now,
      };
      const prev = best.get(key);
      if (!prev || row.price < prev.price) best.set(key, row);
    }
    const rows = [...best.values()];
    const del = db
      .delete(schema.onewayFares)
      .where(
        and(
          eq(schema.onewayFares.origin, win.origin),
          eq(schema.onewayFares.dest, win.dest),
          eq(schema.onewayFares.direction, win.direction),
          gte(schema.onewayFares.date, win.start),
          lte(schema.onewayFares.date, win.end),
        ),
      );
    if (rows.length > 0) {
      await db.batch([del, db.insert(schema.onewayFares).values(rows)]);
    } else {
      await del;
    }
  } else {
    const itineraries = await kiwiSearch(
      "SearchReturnItinerariesQuery",
      Q_RETURN,
      paxSearch({
        source: { ids: [`Airport:${win.origin}`] },
        destination: { ids: [`Airport:${win.dest}`] },
        outboundDepartureDate: {
          start: `${win.monthStart}T00:00:00`,
          end: `${win.monthEnd}T23:59:59`,
        },
        inboundDepartureDate: {
          start: `${addDays(win.monthStart, 3)}T00:00:00`,
          end: `${addDays(win.monthEnd, 9)}T23:59:59`,
        },
      }),
      [win.carrier],
    );
    const best = new Map<string, typeof schema.returnFares.$inferInsert>();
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
      const length =
        Math.round((parseDate(inDate).getTime() - parseDate(outDate).getTime()) / 86_400_000) + 1;
      if (length < 4 || length > 10) continue;
      const key = `${outDate}|${inDate}`;
      const row = {
        origin: win.origin,
        dest: win.dest,
        carrier: win.carrier,
        outDate,
        inDate,
        price: Math.round(it.price),
        outFlight: `${out.carrierCode}${out.code}`,
        inFlight: `${inbound.carrierCode}${inbound.code}`,
        outDep: out.depLocal.slice(11, 16),
        outArr: out.arrLocal.slice(11, 16),
        inDep: inbound.depLocal.slice(11, 16),
        inArr: inbound.arrLocal.slice(11, 16),
        handBags: it.handBags,
        checkedBags: it.checkedBags,
        fetchedAt: now,
      };
      const prev = best.get(key);
      if (!prev || row.price < prev.price) best.set(key, row);
    }
    const rows = [...best.values()];
    const del = db
      .delete(schema.returnFares)
      .where(
        and(
          eq(schema.returnFares.origin, win.origin),
          eq(schema.returnFares.dest, win.dest),
          eq(schema.returnFares.carrier, win.carrier),
          gte(schema.returnFares.outDate, win.monthStart),
          lte(schema.returnFares.outDate, win.monthEnd),
        ),
      );
    if (rows.length > 0) {
      await db.batch([del, db.insert(schema.returnFares).values(rows)]);
    } else {
      await del;
    }
  }
  await db
    .insert(schema.refreshWindows)
    .values({ key: win.key, fetchedAt: now, lastError: null, updatedAt: now })
    .onConflictDoUpdate({
      target: schema.refreshWindows.key,
      set: { fetchedAt: now, lastError: null, updatedAt: now },
    });
}

async function refresh(ctx: Ctx, force: boolean) {
  const db = ctx.db<typeof schema>();
  const today = taipeiToday();
  const windows = buildWindows(today);
  const states = await db.select().from(schema.refreshWindows);
  const stateByKey = new Map(states.map((s) => [s.key, s]));
  // Rows fetched before baggage tracking have null checked_bags; their
  // windows count as stale so a normal refresh backfills the labels.
  const [nullOneway, nullReturn] = await Promise.all([
    db
      .select({
        origin: schema.onewayFares.origin,
        dest: schema.onewayFares.dest,
        direction: schema.onewayFares.direction,
      })
      .from(schema.onewayFares)
      .where(isNull(schema.onewayFares.checkedBags)),
    db
      .select({
        origin: schema.returnFares.origin,
        dest: schema.returnFares.dest,
        carrier: schema.returnFares.carrier,
      })
      .from(schema.returnFares)
      .where(isNull(schema.returnFares.checkedBags)),
  ]);
  const baggageMissingOw = new Set(
    nullOneway.map((r) => `${r.origin}|${r.dest}|${r.direction}`),
  );
  const baggageMissingRt = new Set(
    nullReturn.map((r) => `${r.origin}|${r.dest}|${r.carrier}`),
  );
  const now = Date.now();
  const pending = windows.filter((w) => {
    if (force) return true;
    if (w.kind === "ow" && baggageMissingOw.has(`${w.origin}|${w.dest}|${w.direction}`))
      return true;
    if (w.kind === "rt" && baggageMissingRt.has(`${w.origin}|${w.dest}|${w.carrier}`))
      return true;
    const fetchedAt = stateByKey.get(w.key)?.fetchedAt;
    return !fetchedAt || now - fetchedAt > FRESH_MS;
  });

  let processed = 0;
  let failed = 0;
  let cursor = 0;
  const deadline = now + REFRESH_BUDGET_MS;
  async function worker() {
    while (cursor < pending.length && Date.now() < deadline) {
      const win = pending[cursor++];
      if (!win) break;
      try {
        await runWindow(ctx, win, today);
        processed++;
      } catch (e) {
        failed++;
        const message = e instanceof Error ? e.message : String(e);
        await db
          .insert(schema.refreshWindows)
          .values({ key: win.key, fetchedAt: null, lastError: message, updatedAt: Date.now() })
          .onConflictDoUpdate({
            target: schema.refreshWindows.key,
            set: { lastError: message, updatedAt: Date.now() },
          })
          .catch(() => undefined);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  // Drop fares whose departure date has passed.
  await db.delete(schema.onewayFares).where(lt(schema.onewayFares.date, today));
  await db.delete(schema.returnFares).where(lt(schema.returnFares.outDate, today));

  const after = await db.select().from(schema.refreshWindows);
  const fetchedAts = after
    .map((s) => s.fetchedAt)
    .filter((v): v is number => typeof v === "number");
  return {
    processed,
    failed,
    remaining: pending.length - processed - failed,
    total: windows.length,
    fetchedAt: fetchedAts.length > 0 ? Math.max(...fetchedAts) : null,
  };
}

// Cheapest overall combo per destination for one origin (all its airlines,
// 4-10 days), for the destination selector summary. With onlyCheckedBaggage,
// only fares whose price includes checked baggage count, so the summary
// matches the client's "包含來回托運" filter.
function cheapestOverall(
  oneway: (typeof schema.onewayFares.$inferSelect)[],
  returns: (typeof schema.returnFares.$inferSelect)[],
  onlyCheckedBaggage = false,
): Map<string, number> {
  const outBest = new Map<string, number>(); // dest|date -> price
  const inBest = new Map<string, number>();
  for (const f of oneway) {
    if (onlyCheckedBaggage && !(f.checkedBags !== null && f.checkedBags > 0)) continue;
    const map = f.direction === "out" ? outBest : inBest;
    const key = `${f.dest}|${f.date}`;
    const prev = map.get(key);
    if (prev === undefined || f.price < prev) map.set(key, f.price);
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
  for (const r of returns) {
    if (onlyCheckedBaggage && !(r.checkedBags !== null && r.checkedBags > 0)) continue;
    consider(r.dest, r.price);
  }
  return best;
}

const fareSchema = z.object({
  date: z.string(),
  carrier: z.string(),
  price: z.number(),
  flight: z.string(),
  dep: z.string(),
  arr: z.string(),
  handBags: z.number().nullable(),
  checkedBags: z.number().nullable(),
});
const returnFareSchema = z.object({
  carrier: z.string(),
  outDate: z.string(),
  inDate: z.string(),
  price: z.number(),
  outFlight: z.string(),
  inFlight: z.string(),
  outDep: z.string(),
  outArr: z.string(),
  inDep: z.string(),
  inArr: z.string(),
  handBags: z.number().nullable(),
  checkedBags: z.number().nullable(),
});

export const Actions = {
  getBoard: defineAction({
    description:
      "Returns stored Kiwi fares for one origin (TPE 桃園 / TSA 松山 / RMQ 台中) and one Japanese destination (LCC one-way fares both directions plus full-service round trips, each with included hand/checked baggage pieces), cheapest-combo summaries for that origin's destinations, its airline list, and refresh status.",
    request: z.object({
      origin: z.enum(ORIGIN_CODES).default("TPE"),
      dest: z.enum(ALL_DEST_CODES).optional(),
    }),
    response: z.object({
      origin: z.string(),
      dest: z.string(),
      airlines: z.array(z.string()),
      destinations: z.array(
        z.object({
          code: z.string(),
          name: z.string(),
          cheapest: z.number().nullable(),
          // Cheapest combo whose price includes checked baggage both ways.
          cheapestWithCheckedBaggage: z.number().nullable(),
        }),
      ),
      outFares: z.array(fareSchema),
      inFares: z.array(fareSchema),
      returnFares: z.array(returnFareSchema),
      fetchedAt: z.number().nullable(),
      windowsDone: z.number(),
      windowsTotal: z.number(),
      lastError: z.string().nullable(),
      // False while some stored fares predate baggage tracking; the client
      // then triggers a refresh to backfill the labels.
      baggageReady: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const today = taipeiToday();
      const config = originConfig(args.origin);
      const dest =
        args.dest && config.dests.includes(args.dest)
          ? args.dest
          : (config.dests[0] as string);
      const [onewayAll, returnsAll, states] = await Promise.all([
        db.select().from(schema.onewayFares).where(gte(schema.onewayFares.date, today)),
        db.select().from(schema.returnFares).where(gte(schema.returnFares.outDate, today)),
        db.select().from(schema.refreshWindows),
      ]);
      const oneway = onewayAll.filter((f) => f.origin === config.code);
      const returns = returnsAll.filter((r) => r.origin === config.code);
      const cheapest = cheapestOverall(oneway, returns);
      const cheapestWithCheckedBaggage = cheapestOverall(oneway, returns, true);
      const windows = buildWindows(today, config.code);
      const stateByKey = new Map(states.map((s) => [s.key, s]));
      const now = Date.now();
      const windowsDone = windows.filter((w) => {
        const fetchedAt = stateByKey.get(w.key)?.fetchedAt;
        return fetchedAt !== null && fetchedAt !== undefined && now - fetchedAt <= FRESH_MS;
      }).length;
      const fetchedAts = windows
        .map((w) => stateByKey.get(w.key)?.fetchedAt)
        .filter((v): v is number => typeof v === "number");
      const errors = windows
        .map((w) => stateByKey.get(w.key))
        .filter((s) => s?.lastError)
        .sort((a, b) => (b?.updatedAt ?? 0) - (a?.updatedAt ?? 0));
      const toFare = (f: typeof schema.onewayFares.$inferSelect) => ({
        date: f.date,
        carrier: f.carrier,
        price: f.price,
        flight: f.flightCode,
        dep: f.depTime,
        arr: f.arrTime,
        handBags: f.handBags,
        checkedBags: f.checkedBags,
      });
      return {
        origin: config.code,
        dest,
        airlines: config.airlines,
        destinations: config.dests.map((code) => ({
          code,
          name: DEST_NAMES[code] ?? code,
          cheapest: cheapest.get(code) ?? null,
          cheapestWithCheckedBaggage: cheapestWithCheckedBaggage.get(code) ?? null,
        })),
        outFares: oneway
          .filter((f) => f.dest === dest && f.direction === "out")
          .map(toFare),
        inFares: oneway
          .filter((f) => f.dest === dest && f.direction === "in")
          .map(toFare),
        returnFares: returns
          .filter((r) => r.dest === dest)
          .map((r) => ({
            carrier: r.carrier,
            outDate: r.outDate,
            inDate: r.inDate,
            price: r.price,
            outFlight: r.outFlight,
            inFlight: r.inFlight,
            outDep: r.outDep,
            outArr: r.outArr,
            inDep: r.inDep,
            inArr: r.inArr,
            handBags: r.handBags,
            checkedBags: r.checkedBags,
          })),
        fetchedAt: fetchedAts.length > 0 ? Math.max(...fetchedAts) : null,
        windowsDone,
        windowsTotal: windows.length,
        lastError: errors[0]?.lastError ?? null,
        baggageReady:
          oneway.every((f) => f.checkedBags !== null) &&
          returns.every((r) => r.checkedBags !== null),
      };
    },
  }),

  refreshFares: defineAction({
    description:
      "Fetches fresh fares from Kiwi.com for stale windows across all three origins (TPE/TSA/RMQ: LCC one-way half-month windows and full-service monthly round trips); force refetches everything. Safe to call repeatedly until remaining is 0.",
    request: z.object({ force: z.boolean().default(false) }),
    response: z.object({
      processed: z.number(),
      failed: z.number(),
      remaining: z.number(),
      total: z.number(),
      fetchedAt: z.number().nullable(),
    }),
    async handler(ctx, args) {
      const result = await refresh(ctx, args.force);
      ctx.invalidateQueries();
      return result;
    },
  }),
} satisfies ActionsModule;
