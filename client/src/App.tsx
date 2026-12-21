import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse } from "./api";

type Board = ApiResponse<typeof api, "getBoard">;
type Fare = Board["outFares"][number];

const AIRLINE_LABEL: Record<string, string> = {
  MM: "樂桃",
  BR: "長榮",
  TR: "酷航",
  AK: "亞航",
  SL: "獅航",
  CI: "華航",
  NH: "全日空",
  JX: "星宇",
  IT: "虎航",
  GK: "捷星",
  VZ: "越捷",
  JL: "日航",
  CX: "國泰",
};

// Official booking homepages (verified via web search 2026-12-15).
const BOOKING_URL: Record<string, string> = {
  MM: "https://booking.flypeach.com/tw",
  BR: "https://www.evaair.com/zh-tw/index.html",
  TR: "https://www.flyscoot.com/zhtw",
  AK: "https://www.airasia.com/",
  SL: "https://www.lionairthai.com/en/",
  CI: "https://www.china-airlines.com/",
  NH: "https://www.ana.co.jp/zh/tw/",
  JX: "https://www.starlux-airlines.com/",
  IT: "https://www.tigerairtw.com/zh-tw/",
  GK: "https://www.jetstar.com/tw/zh/home",
  VZ: "https://www.vietjetair.com/zh-TW/",
  JL: "https://www.jal.co.jp/tw/zhtw/",
  CX: "https://www.cathaypacific.com/cx/zh_TW.html?cm_sp=Change+Language-_-TW-_-zh",
};

// Origins: TPE is Taoyuan International, TSA is Taipei Songshan — different
// airports, priced separately. Each origin lists only the airlines that fly
// direct to Japan from it (verified against Kiwi 2026-12-15): twelve airlines
// serve TPE's 30 destinations (incl. Hokuriku KMQ/KIJ/TOY, Tigerair Taiwan
// IT, Jetstar Japan GK to NRT/KIX, VietJet Thailand VZ to KIX/OKA/CTS,
// Cathay Pacific CX to NRT/KIX/NGO, Japan Airlines JL to NRT/NGO — JL is
// not sold on Kiwi, so it shows an honest note plus official-site link), NH
// only serves TSA-HND, and RMQ is served by JX/IT/CI. dests mirrors the
// server config for instant select rendering.
interface OriginInfo {
  code: string;
  name: string; // full airport name shown in the route header
  short: string; // city name used in leg lines
  selectLabel: string;
  airlines: string[];
  allLabel: string;
  header: string;
  baggageNote: string;
  dests: { code: string; name: string }[];
}
const ORIGINS: OriginInfo[] = [
  {
    code: "TPE",
    name: "桃園國際機場",
    short: "桃園",
    selectLabel: "桃園國際機場 TPE",
    airlines: ["MM", "BR", "TR", "AK", "SL", "CI", "JX", "IT", "GK", "VZ", "JL", "CX"],
    allLabel: "全部十二家",
    header: "樂桃・長榮・酷航・亞航・獅航・華航・星宇・虎航・捷星・越捷・日航・國泰",
    baggageNote:
      "目前最低價：長榮・華航・星宇・國泰含托運行李 1 件；樂桃・酷航・亞航・獅航・虎航・捷星・越捷不含托運、僅含手提 1 件。日航票價來源目前不販售，僅附官網連結。每組票價都有標註。",
    dests: [
      { code: "NRT", name: "東京成田" },
      { code: "HND", name: "東京羽田" },
      { code: "KIX", name: "大阪關西" },
      { code: "UKB", name: "神戶" },
      { code: "NGO", name: "名古屋" },
      { code: "FUK", name: "福岡" },
      { code: "OKA", name: "沖繩那霸" },
      { code: "CTS", name: "札幌新千歲" },
      { code: "SDJ", name: "仙台" },
      { code: "AOJ", name: "青森" },
      { code: "MYJ", name: "松山" },
      { code: "KMQ", name: "小松" },
      { code: "KIJ", name: "新潟" },
      { code: "TOY", name: "富山" },
      { code: "KMJ", name: "熊本" },
      { code: "TAK", name: "高松" },
      { code: "HIJ", name: "廣島" },
      { code: "KOJ", name: "鹿兒島" },
      { code: "SHI", name: "下地島" },
      { code: "HKD", name: "函館" },
      { code: "OKJ", name: "岡山" },
      { code: "KCZ", name: "高知" },
      { code: "YGJ", name: "米子" },
      { code: "HNA", name: "花卷" },
      { code: "FKS", name: "福島" },
      { code: "AXT", name: "秋田" },
      { code: "KMI", name: "宮崎" },
      { code: "OIT", name: "大分" },
      { code: "HSG", name: "佐賀" },
      { code: "ISG", name: "石垣" },
    ],
  },
  {
    code: "TSA",
    name: "台北松山",
    short: "松山",
    selectLabel: "台北松山 TSA",
    airlines: ["BR", "CI", "NH", "JL"],
    allLabel: "全部四家",
    header: "長榮・華航・全日空・日航（松山直飛東京羽田）",
    baggageNote:
      "目前最低價：長榮・華航含托運行李 1 件；全日空最低價不含托運、僅含手提 1 件。日航票價來源目前不販售，僅附官網連結。每組票價都有標註。",
    dests: [{ code: "HND", name: "東京羽田" }],
  },
  {
    code: "RMQ",
    name: "台中",
    short: "台中",
    selectLabel: "台中 RMQ",
    airlines: ["JX", "IT", "CI"],
    allLabel: "全部三家",
    header: "星宇・虎航・華航（台中直飛日本）",
    baggageNote:
      "目前最低價：星宇・華航含托運行李 1 件；虎航不含托運、僅含手提 1 件。每組票價都有標註。",
    dests: [
      { code: "NRT", name: "東京成田" },
      { code: "NGO", name: "名古屋" },
      { code: "OKA", name: "沖繩那霸" },
      { code: "CTS", name: "札幌新千歲" },
      { code: "KMJ", name: "熊本" },
      { code: "TAK", name: "高松" },
      { code: "SHI", name: "下地島" },
    ],
  },
];

// Taiwan holidays (行政院人事行政總處 2027 辦公日曆表，經新聞整理查證）.
const TW_PERIODS: { name: string; start: string; end: string }[] = [
  { name: "行憲紀念日連假", start: "2026-12-25", end: "2026-12-27" },
  { name: "元旦連假", start: "2027-01-01", end: "2027-01-03" },
  { name: "春節連假", start: "2027-02-04", end: "2027-02-10" },
  { name: "和平紀念日連假", start: "2027-02-27", end: "2027-03-01" },
  { name: "兒童節清明節連假", start: "2027-04-03", end: "2027-04-06" },
  { name: "勞動節連假", start: "2027-04-30", end: "2027-05-02" },
  { name: "端午節", start: "2027-06-09", end: "2027-06-09" },
];
// Japan long weekends to optionally avoid （內閣府祝日 + 年末年始/盂蘭盆）.
const JP_PERIODS: { name: string; start: string; end: string }[] = [
  { name: "日本年末年始", start: "2026-12-29", end: "2027-01-03" },
  { name: "日本成人之日連假", start: "2027-01-09", end: "2027-01-11" },
  { name: "日本春分連假", start: "2027-03-20", end: "2027-03-22" },
  { name: "日本黃金週", start: "2027-04-29", end: "2027-05-05" },
  { name: "日本海之日連假", start: "2027-07-17", end: "2027-07-19" },
  { name: "日本盂蘭盆週", start: "2027-08-11", end: "2027-08-16" },
  { name: "日本敬老之日連假", start: "2027-09-18", end: "2027-09-20" },
];

interface Combo {
  kind: "oneway" | "return";
  outDate: string;
  inDate: string;
  length: number;
  price: number;
  outCarrier: string;
  inCarrier: string;
  outFlight: string;
  inFlight: string;
  outDep: string;
  outArr: string;
  inDep: string;
  inArr: string;
  outPrice: number | null;
  inPrice: number | null;
  // Baggage pieces included in the price (Kiwi bagsInfo).
  // null = not fetched yet, -1 = Kiwi did not report it.
  outHandBags: number | null;
  outCheckedBags: number | null;
  inHandBags: number | null;
  inCheckedBags: number | null;
}

function parseDay(s: string): Date {
  const [y = 2026, m = 1, d = 1] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function addDays(s: string, n: number): string {
  const d = parseDay(s);
  d.setDate(d.getDate() + n);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}
function money(n: number): string {
  return `NT$ ${n.toLocaleString("en-US")}`;
}
const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
function dateLabel(s: string): string {
  const d = parseDay(s);
  return `${d.getMonth() + 1}/${d.getDate()}（週${WEEKDAYS[d.getDay()] ?? ""}）`;
}
function shortDate(s: string): string {
  const d = parseDay(s);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
function overlaps(period: { start: string; end: string }, out: string, inn: string): boolean {
  return out <= period.end && inn >= period.start;
}
const TW_HOLIDAY_DATES = new Set<string>();
for (const p of TW_PERIODS) {
  for (let d = p.start; d <= p.end; d = addDays(d, 1)) TW_HOLIDAY_DATES.add(d);
}
function leaveDays(out: string, inn: string): number {
  let count = 0;
  for (let d = out; d <= inn; d = addDays(d, 1)) {
    const dow = parseDay(d).getDay();
    if (dow !== 0 && dow !== 6 && !TW_HOLIDAY_DATES.has(d)) count++;
  }
  return count;
}

function buildCombos(board: Board, airline: string, onlyCheckedBaggage: boolean): Combo[] {
  const combos: Combo[] = [];
  // LCC one-way fares summed outbound + inbound (mixing airlines allowed
  // under "ALL"; a single-airline filter keeps that airline both ways, and
  // simply matches nothing for full-service carriers).
  // onlyCheckedBaggage （包含來回托運）: filter fares before picking the
  // cheapest per date, so a slightly pricier same-day fare that includes
  // checked baggage still counts; fares with unreported baggage (null/-1)
  // are excluded because inclusion cannot be confirmed.
  const allowed = airline === "ALL" ? null : airline;
  const cheapestByDate = (fares: Fare[]) => {
    const map = new Map<string, Fare>();
    for (const f of fares) {
      if (allowed && f.carrier !== allowed) continue;
      if (onlyCheckedBaggage && !(f.checkedBags !== null && f.checkedBags > 0)) continue;
      const prev = map.get(f.date);
      if (!prev || f.price < prev.price) map.set(f.date, f);
    }
    return map;
  };
  const outByDate = cheapestByDate(board.outFares);
  const inByDate = cheapestByDate(board.inFares);
  for (const [outDate, out] of outByDate) {
    for (let length = 4; length <= 10; length++) {
      const inDate = addDays(outDate, length - 1);
      const inn = inByDate.get(inDate);
      if (!inn) continue;
      combos.push({
        kind: "oneway",
        outDate,
        inDate,
        length,
        price: out.price + inn.price,
        outCarrier: out.carrier,
        inCarrier: inn.carrier,
        outFlight: out.flight,
        inFlight: inn.flight,
        outDep: out.dep,
        outArr: out.arr,
        inDep: inn.dep,
        inArr: inn.arr,
        outPrice: out.price,
        inPrice: inn.price,
        outHandBags: out.handBags,
        outCheckedBags: out.checkedBags,
        inHandBags: inn.handBags,
        inCheckedBags: inn.checkedBags,
      });
    }
  }
  // Full-service round-trip fares, per carrier.
  for (const r of board.returnFares) {
    if (allowed && r.carrier !== allowed) continue;
    if (onlyCheckedBaggage && !(r.checkedBags !== null && r.checkedBags > 0)) continue;
    const length =
      Math.round((parseDay(r.inDate).getTime() - parseDay(r.outDate).getTime()) / 86_400_000) + 1;
    combos.push({
      kind: "return",
      outDate: r.outDate,
      inDate: r.inDate,
      length,
      price: r.price,
      outCarrier: r.carrier,
      inCarrier: r.carrier,
      outFlight: r.outFlight,
      inFlight: r.inFlight,
      outDep: r.outDep,
      outArr: r.outArr,
      inDep: r.inDep,
      inArr: r.inArr,
      outPrice: null,
      inPrice: null,
      outHandBags: r.handBags,
      outCheckedBags: r.checkedBags,
      inHandBags: r.handBags,
      inCheckedBags: r.checkedBags,
    });
  }
  combos.sort((a, b) => a.price - b.price || a.outDate.localeCompare(b.outDate));
  return combos;
}

function heatColor(t: number): string {
  const stops: [number, [number, number, number]][] = [
    [0, [23, 168, 101]],
    [0.35, [121, 185, 60]],
    [0.6, [201, 162, 39]],
    [0.8, [217, 108, 39]],
    [1, [198, 61, 33]],
  ];
  const clamped = Math.min(1, Math.max(0, t));
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i] ?? [1, [198, 61, 33]];
    const [t0, c0] = stops[i - 1] ?? [0, [23, 168, 101]];
    if (clamped <= t1) {
      const f = t1 === t0 ? 0 : (clamped - t0) / (t1 - t0);
      const rgb = c0.map((v, j) => Math.round(v + ((c1[j] ?? v) - v) * f));
      return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
    }
  }
  return "rgb(198, 61, 33)";
}

function PlaneIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      width="1em"
      height="1em"
    >
      <path d="M21.5 15.5v-2l-8.5-5V3.2a1.2 1.2 0 0 0-2.4 0v5.3l-8.5 5v2l8.5-2.6v5l-2.3 1.7v1.5l3.5-1 3.5 1v-1.5L13 17.9v-5l8.5 2.6z" />
    </svg>
  );
}

function SuitcaseIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      width="1em"
      height="1em"
    >
      <path d="M6 20a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6z" />
      <path d="M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
      <path d="M9 21v-8M15 21v-8" />
    </svg>
  );
}

// Baggage summary for a combo: checked-baggage inclusion is the headline,
// hand baggage appended when both legs report it.
function baggageLabel(combo: Combo): { text: string; tone: "included" | "excluded" | "mixed" | "unknown" } {
  const out = combo.outCheckedBags;
  const inn = combo.inCheckedBags;
  if (out === null || inn === null) return { text: "行李資訊更新中", tone: "unknown" };
  if (out < 0 || inn < 0) return { text: "行李未標示", tone: "unknown" };
  const hand =
    combo.outHandBags !== null &&
    combo.inHandBags !== null &&
    combo.outHandBags > 0 &&
    combo.inHandBags > 0
      ? `・手提 ${Math.min(combo.outHandBags, combo.inHandBags)} 件`
      : "";
  if (out > 0 && inn > 0) {
    const pieces =
      out === inn ? `含托運行李 ${out} 件` : `含托運行李（去 ${out} 件・回 ${inn} 件）`;
    return { text: `${pieces}${hand}`, tone: "included" };
  }
  if (out === 0 && inn === 0) return { text: `不含托運行李${hand}`, tone: "excluded" };
  return {
    text: out > 0 ? `去程含托運・回程不含${hand}` : `去程不含托運・回程含${hand}`,
    tone: "mixed",
  };
}

function baggageShort(combo: Combo): string {
  const { tone } = baggageLabel(combo);
  if (tone === "included") return "含托運";
  if (tone === "excluded") return "不含托運";
  if (tone === "mixed") return "單程含托運";
  return "行李待確認";
}

function BaggageTag({ combo }: { combo: Combo }) {
  const { text, tone } = baggageLabel(combo);
  const cls =
    tone === "included"
      ? "bg-[#14532d] text-[#86efac]"
      : tone === "excluded"
        ? "bg-[#4a2c14] text-[#fdba74]"
        : tone === "mixed"
          ? "bg-[#713f12] text-[#fde68a]"
          : "border border-[var(--border)] text-[var(--dim)]";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${cls}`}
    >
      <SuitcaseIcon />
      {text}
    </span>
  );
}

function Tags({ combo }: { combo: Combo }) {
  const tw = TW_PERIODS.filter((p) => overlaps(p, combo.outDate, combo.inDate));
  const jp = JP_PERIODS.filter((p) => overlaps(p, combo.outDate, combo.inDate));
  const leave = leaveDays(combo.outDate, combo.inDate);
  const palette = ["#14532d", "#4c1d95", "#7f1d3a", "#134e4a", "#713f12"];
  return (
    <div className="flex flex-wrap gap-1.5">
      <BaggageTag combo={combo} />
      {tw.map((p, i) => (
        <span
          key={p.name}
          className="rounded-full px-2.5 py-0.5 text-xs font-semibold text-white"
          style={{ background: palette[i % palette.length] }}
        >
          {p.name}
        </span>
      ))}
      {jp.map((p) => (
        <span
          key={p.name}
          className="rounded-full bg-[#5b2333] px-2.5 py-0.5 text-xs font-semibold text-[#ffb3c2]"
        >
          {p.name}
        </span>
      ))}
      <span className="rounded-full border border-[var(--border)] px-2.5 py-0.5 text-xs text-[var(--dim)]">
        {leave === 0 ? "不用請假" : `需請假 ${leave} 天`}
      </span>
    </div>
  );
}

function comboAirlineLabel(combo: Combo): string {
  const out = AIRLINE_LABEL[combo.outCarrier] ?? combo.outCarrier;
  const inn = AIRLINE_LABEL[combo.inCarrier] ?? combo.inCarrier;
  return out === inn ? out : `${out}＋${inn}`;
}

function BookingButtons({ combo, big }: { combo: Combo; big?: boolean }) {
  const same = combo.outCarrier === combo.inCarrier;
  const cls = big
    ? "flex-1 rounded-2xl bg-[var(--accent)] px-4 py-3.5 text-center text-base font-bold text-white shadow-[0_8px_24px_rgba(255,122,26,0.35)]"
    : "rounded-full bg-[var(--accent)] px-3 py-1.5 text-xs font-bold text-white";
  if (same) {
    return (
      <a className={cls} href={BOOKING_URL[combo.outCarrier]} target="_blank" rel="noreferrer">
        在{AIRLINE_LABEL[combo.outCarrier]}官網訂這組
      </a>
    );
  }
  return (
    <>
      <a className={cls} href={BOOKING_URL[combo.outCarrier]} target="_blank" rel="noreferrer">
        去程在{AIRLINE_LABEL[combo.outCarrier]}官網訂
      </a>
      <a className={cls} href={BOOKING_URL[combo.inCarrier]} target="_blank" rel="noreferrer">
        回程在{AIRLINE_LABEL[combo.inCarrier]}官網訂
      </a>
    </>
  );
}

function legBaggage(checked: number | null): string {
  if (checked === null) return "・行李更新中";
  if (checked < 0) return "・行李未標示";
  return checked > 0 ? `・含托運 ${checked} 件` : "・不含托運";
}

function LegLines({
  combo,
  destName,
  originShort,
}: {
  combo: Combo;
  destName: string;
  originShort: string;
}) {
  return (
    <div className="space-y-1 text-sm text-[var(--dim)]">
      <p>
        去程 {dateLabel(combo.outDate)}{" "}
        <span className="text-[var(--text)]">
          {AIRLINE_LABEL[combo.outCarrier]} {combo.outFlight}
        </span>{" "}
        {combo.outDep} {originShort} → {combo.outArr}
        {combo.outArr < combo.outDep ? "（隔日）" : ""} {destName}
        {combo.outPrice !== null && <>・{money(combo.outPrice)}</>}
        {legBaggage(combo.outCheckedBags)}
      </p>
      <p>
        回程 {dateLabel(combo.inDate)}{" "}
        <span className="text-[var(--text)]">
          {AIRLINE_LABEL[combo.inCarrier]} {combo.inFlight}
        </span>{" "}
        {combo.inDep} {destName} → {combo.inArr}
        {combo.inArr < combo.inDep ? "（隔日）" : ""} {originShort}
        {combo.inPrice !== null && <>・{money(combo.inPrice)}</>}
        {combo.kind === "return" && (
          <>・{AIRLINE_LABEL[combo.outCarrier]}來回票</>
        )}
        {legBaggage(combo.inCheckedBags)}
      </p>
    </div>
  );
}

export function App() {
  const queryClient = useQueryClient();
  const [origin, setOrigin] = useState<string>("TPE");
  const [dest, setDest] = useState<string>("NRT");
  const [airline, setAirline] = useState<string>("ALL");
  const [month, setMonth] = useState<string>("ALL");
  const [days, setDays] = useState<number | "ALL">("ALL");
  const [onlyCheckedBaggage, setOnlyCheckedBaggage] = useState(false);
  const [onlyHoliday, setOnlyHoliday] = useState(false);
  const [avoidJp, setAvoidJp] = useState(false);
  const [expandedLength, setExpandedLength] = useState<number | null>(null);
  const [refreshNote, setRefreshNote] = useState<string | null>(null);
  const autoRefreshTried = useRef<Set<string>>(new Set());

  const originInfo = ORIGINS.find((o) => o.code === origin) ?? (ORIGINS[0] as OriginInfo);

  const board = useQuery({
    queryKey: ["board", origin, dest],
    queryFn: () => api.getBoard({ origin: origin as never, dest: dest as never }),
  });

  const refreshMutation = useMutation({
    mutationFn: async (force: boolean) => {
      let remaining = -1;
      for (let i = 0; i < 6; i++) {
        const res = await api.refreshFares({ force: force && i === 0 });
        remaining = res.remaining;
        setRefreshNote(
          res.remaining > 0
            ? `抓價中…還剩 ${res.remaining} 個區間`
            : res.failed > 0
              ? `抓價完成，${res.failed} 個區間失敗（保留舊價）`
              : "抓價完成",
        );
        if (res.remaining <= 0 || res.processed === 0) break;
      }
      return remaining;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["board"] });
    },
    onError: (e) => {
      setRefreshNote(`抓價失敗：${e instanceof Error ? e.message : String(e)}`);
    },
  });

  const data = board.data;
  useEffect(() => {
    if (!data || data.origin !== origin) return;
    if (autoRefreshTried.current.has(origin)) return;
    // One refresh loop at a time; when it finishes it invalidates the board
    // query, which re-runs this effect for the newly selected origin.
    if (refreshMutation.isPending) return;
    const stale =
      data.fetchedAt === null || Date.now() - data.fetchedAt > 26 * 60 * 60 * 1000;
    const incomplete = data.windowsDone < data.windowsTotal;
    if (stale || incomplete || !data.baggageReady) {
      autoRefreshTried.current.add(origin);
      setRefreshNote(
        stale || incomplete ? "正在抓取最新票價…" : "正在補齊行李標註…",
      );
      refreshMutation.mutate(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, origin]);

  const destName =
    originInfo.dests.find((d) => d.code === dest)?.name ?? dest;
  const cheapestByDest = new Map(
    (data?.origin === origin ? data.destinations : []).map((d) => [
      d.code,
      onlyCheckedBaggage ? d.cheapestWithCheckedBaggage : d.cheapest,
    ]),
  );

  const combosAll = useMemo(
    () => (data ? buildCombos(data, airline, onlyCheckedBaggage) : []),
    [data, airline, onlyCheckedBaggage],
  );
  const combosHoliday = useMemo(
    () =>
      combosAll.filter((c) => {
        if (onlyHoliday && !TW_PERIODS.some((p) => overlaps(p, c.outDate, c.inDate)))
          return false;
        if (avoidJp && JP_PERIODS.some((p) => overlaps(p, c.outDate, c.inDate)))
          return false;
        return true;
      }),
    [combosAll, onlyHoliday, avoidJp],
  );

  const months = useMemo(() => {
    const now = new Date();
    const list: { key: string; label: string }[] = [];
    for (let i = 0; i < 9; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      list.push({ key, label: `${d.getMonth() + 1} 月` });
    }
    return list;
  }, []);

  const monthlyBest = useMemo(() => {
    const pool = combosHoliday.filter((c) => days === "ALL" || c.length === days);
    const map = new Map<string, Combo>();
    for (const c of pool) {
      const key = c.outDate.slice(0, 7);
      const prev = map.get(key);
      if (!prev || c.price < prev.price) map.set(key, c);
    }
    return map;
  }, [combosHoliday, days]);

  const perLength = useMemo(() => {
    const pool = combosHoliday.filter(
      (c) => month === "ALL" || c.outDate.slice(0, 7) === month,
    );
    return [4, 5, 6, 7, 8, 9, 10].map((length) => {
      const list = pool.filter((c) => c.length === length);
      return { length, list, best: list[0] ?? null };
    });
  }, [combosHoliday, month]);

  const hero = combosAll[0] ?? null;
  const monthlyPrices = months
    .map((m) => monthlyBest.get(m.key)?.price)
    .filter((p): p is number => p !== undefined);
  const minMonthly = monthlyPrices.length ? Math.min(...monthlyPrices) : 0;
  const maxMonthly = monthlyPrices.length ? Math.max(...monthlyPrices) : 0;

  const fetchedLabel = data?.fetchedAt
    ? new Intl.DateTimeFormat("zh-TW", {
        timeZone: "Asia/Taipei",
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(new Date(data.fetchedAt))
    : null;

  const pillBase =
    "rounded-full border px-4 py-2 text-sm font-semibold transition-colors";
  const pillOn =
    "border-transparent bg-[var(--accent)] text-white shadow-[0_4px_16px_rgba(255,122,26,0.4)]";
  const pillOff = "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]";

  return (
    <main className="mx-auto w-full max-w-3xl px-4 pb-12 pt-4">
      <p className="text-sm text-[var(--dim)]">
        {originInfo.header} ・ 1 位成人 ・ 來回含稅價
      </p>

      <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-end gap-2">
        <div>
          <label htmlFor="origin" className="mb-1 block text-xs text-[var(--dim)]">
            出發地
          </label>
          <select
            id="origin"
            aria-label="出發地"
            className="h-12 w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 font-semibold text-[var(--text)]"
            value={origin}
            onChange={(e) => {
              const next =
                ORIGINS.find((o) => o.code === e.target.value) ??
                (ORIGINS[0] as OriginInfo);
              setOrigin(next.code);
              setDest(next.dests[0]?.code ?? "NRT");
              setAirline("ALL");
              setExpandedLength(null);
              setRefreshNote(null);
            }}
          >
            {ORIGINS.map((o) => (
              <option key={o.code} value={o.code}>
                {o.selectLabel}
              </option>
            ))}
          </select>
        </div>
        <PlaneIcon className="mb-3 text-xl text-[var(--accent)]" />
        <div>
          <label htmlFor="dest" className="mb-1 block text-xs text-[var(--dim)]">
            目的地
          </label>
          <select
            id="dest"
            aria-label="目的地"
            className="h-12 w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 font-semibold text-[var(--text)]"
            value={dest}
            onChange={(e) => {
              setDest(e.target.value);
              setExpandedLength(null);
            }}
          >
            {originInfo.dests.map((d) => {
              const cheapest = cheapestByDest.get(d.code);
              return (
                <option key={d.code} value={d.code}>
                  {d.name} {d.code}
                  {cheapest != null ? `・${money(cheapest)} 起` : ""}
                </option>
              );
            })}
          </select>
        </div>
      </div>
      <p className="mt-1.5 text-xs text-[var(--dim)]">
        TPE＝桃園國際機場、TSA＝台北松山機場、RMQ＝台中國際機場，三個出發地分開比價。
      </p>

      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="航空公司">
        {[{ code: "ALL", label: originInfo.allLabel }].concat(
          originInfo.airlines.map((code) => ({
            code,
            label: AIRLINE_LABEL[code] ?? code,
          })),
        ).map((a) => (
          <button
            key={a.code}
            type="button"
            aria-pressed={airline === a.code}
            className={`${pillBase} ${airline === a.code ? pillOn : pillOff}`}
            onClick={() => {
              setAirline(a.code);
              setExpandedLength(null);
            }}
          >
            {a.label}
          </button>
        ))}
      </div>

      <p className="mt-2.5 flex items-center gap-1.5 text-sm text-[var(--dim)]">
        <SuitcaseIcon className="shrink-0 text-base" />
        {originInfo.baggageNote}
      </p>

      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="托運行李篩選">
        <button
          type="button"
          aria-pressed={!onlyCheckedBaggage}
          className={`${pillBase} ${!onlyCheckedBaggage ? pillOn : pillOff}`}
          onClick={() => {
            setOnlyCheckedBaggage(false);
            setExpandedLength(null);
          }}
        >
          全部票價
        </button>
        <button
          type="button"
          aria-pressed={onlyCheckedBaggage}
          className={`${pillBase} inline-flex items-center gap-1.5 ${
            onlyCheckedBaggage
              ? "border-transparent bg-[#17a865] text-white shadow-[0_4px_16px_rgba(23,168,101,0.4)]"
              : pillOff
          }`}
          onClick={() => {
            setOnlyCheckedBaggage(true);
            setExpandedLength(null);
          }}
        >
          <SuitcaseIcon />
          包含來回托運
        </button>
        {onlyCheckedBaggage && (
          <span className="self-center text-sm text-[var(--dim)]">
            只看去程與回程都含托運行李的組合
          </span>
        )}
      </div>

      <div className="mt-6 flex items-center">
        <div>
          <div className="text-5xl font-extrabold tracking-tight">{origin}</div>
          <div className="mt-1 text-sm text-[var(--dim)]">{originInfo.name}</div>
        </div>
        <div className="relative mx-4 flex-1 border-t-2 border-dashed border-[var(--border)]">
          <PlaneIcon className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-2xl text-[#8a6a3b]" />
        </div>
        <div className="text-right">
          <div className="text-5xl font-extrabold tracking-tight">{dest}</div>
          <div className="mt-1 text-sm text-[var(--dim)]">{destName}</div>
        </div>
      </div>

      <section className="mt-5 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
        {board.isPending ? (
          <p className="py-8 text-center text-[var(--dim)]">載入票價中…</p>
        ) : board.isError ? (
          <div className="py-6 text-center">
            <p className="text-[var(--dim)]">票價載入失敗</p>
            <button
              type="button"
              className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2 font-bold text-white"
              onClick={() => void board.refetch()}
            >
              重試
            </button>
          </div>
        ) : hero ? (
          <>
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-[var(--dim)]">
                全期間最便宜{onlyCheckedBaggage ? "（含來回托運）" : ""}・
                {comboAirlineLabel(hero)}
              </h2>
              <span className="rounded-full bg-[var(--accent)] px-3 py-1 text-sm font-bold text-white">
                {hero.length} 天 {hero.length - 1} 夜
              </span>
            </div>
            <p className="mt-3 text-sm text-[var(--dim)]">含稅價</p>
            <p className="bg-gradient-to-r from-[#ffc46b] to-[var(--accent)] bg-clip-text text-5xl font-extrabold tabular-nums text-transparent">
              {money(hero.price)}
            </p>
            <div className="mt-3">
              <LegLines combo={hero} destName={destName} originShort={originInfo.short} />
            </div>
            <div className="mt-3">
              <Tags combo={hero} />
            </div>
            <div className="mt-4 flex gap-2">
              <BookingButtons combo={hero} big />
            </div>
          </>
        ) : (
          <div className="py-6 text-center">
            {airline === "JL" && !refreshMutation.isPending ? (
              <>
                <p className="text-[var(--dim)]">
                  日航目前不在票價來源 Kiwi.com
                  的販售清單內，抓不到即時票價；每日抓價仍會查詢，來源一開始販售就會自動出現。現在想看日航價格，請直接到官網查詢。
                </p>
                <a
                  className="mt-4 inline-block rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-white"
                  href={BOOKING_URL["JL"]}
                  target="_blank"
                  rel="noreferrer"
                >
                  在日航官網查價訂票
                </a>
              </>
            ) : (
              <>
                <p className="text-[var(--dim)]">
                  {refreshMutation.isPending
                    ? "正在抓取票價，稍等一下…"
                    : onlyCheckedBaggage
                      ? "目前抓到的票價裡，沒有去程與回程都含托運的組合（廉航最低價多半不含托運，需在官網另加購）"
                      : "這個航點目前沒有抓到符合的票價"}
                </p>
                {!refreshMutation.isPending && onlyCheckedBaggage && (
                  <button
                    type="button"
                    className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2 font-bold text-white"
                    onClick={() => setOnlyCheckedBaggage(false)}
                  >
                    看全部票價
                  </button>
                )}
                {!refreshMutation.isPending && !onlyCheckedBaggage && (
                  <button
                    type="button"
                    className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2 font-bold text-white"
                    onClick={() => refreshMutation.mutate(true)}
                  >
                    重新抓價
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </section>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm text-[var(--dim)]">
          <span
            className={`h-2 w-2 rounded-full ${fetchedLabel ? "bg-emerald-400" : "bg-zinc-500"}`}
          />
          {fetchedLabel ? `查價時間 ${fetchedLabel}（台北時間）` : "尚未查價"}
        </span>
        <button
          type="button"
          disabled={refreshMutation.isPending}
          className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-1.5 text-sm font-semibold disabled:opacity-50"
          onClick={() => refreshMutation.mutate(true)}
        >
          {refreshMutation.isPending ? "抓價中…" : "↻ 重新抓價"}
        </button>
        {refreshNote && <span className="text-sm text-[var(--dim)]">{refreshNote}</span>}
        {data && data.windowsDone < data.windowsTotal && !refreshMutation.isPending && (
          <span className="text-sm text-[var(--dim)]">
            資料完整度 {data.windowsDone}/{data.windowsTotal}
          </span>
        )}
      </div>

      <div className="mt-6 space-y-2.5">
        <div className="flex flex-wrap gap-2" role="group" aria-label="月份">
          <button
            type="button"
            aria-pressed={month === "ALL"}
            className={`${pillBase} ${month === "ALL" ? pillOn : pillOff}`}
            onClick={() => setMonth("ALL")}
          >
            總覽
          </button>
          {months.map((m) => (
            <button
              key={m.key}
              type="button"
              aria-pressed={month === m.key}
              className={`${pillBase} ${month === m.key ? pillOn : pillOff}`}
              onClick={() => setMonth(m.key)}
            >
              {m.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="天數">
          <button
            type="button"
            aria-pressed={days === "ALL"}
            className={`${pillBase} ${days === "ALL" ? pillOn : pillOff}`}
            onClick={() => setDays("ALL")}
          >
            全部天數
          </button>
          {[4, 5, 6, 7, 8, 9, 10].map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={days === d}
              className={`${pillBase} ${days === d ? pillOn : pillOff}`}
              onClick={() => setDays(d)}
            >
              {d} 天
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="假期篩選">
          <button
            type="button"
            aria-pressed={!onlyHoliday && !avoidJp}
            className={`${pillBase} ${!onlyHoliday && !avoidJp ? pillOn : pillOff}`}
            onClick={() => {
              setOnlyHoliday(false);
              setAvoidJp(false);
            }}
          >
            全部日期
          </button>
          <button
            type="button"
            aria-pressed={onlyHoliday}
            className={`${pillBase} ${
              onlyHoliday
                ? "border-transparent bg-[#f5b921] text-[#231a00] shadow-[0_4px_16px_rgba(245,185,33,0.4)]"
                : pillOff
            }`}
            onClick={() => setOnlyHoliday((v) => !v)}
          >
            只看碰到假期
          </button>
          <button
            type="button"
            aria-pressed={avoidJp}
            className={`${pillBase} ${
              avoidJp
                ? "border-transparent bg-[#17a865] text-white shadow-[0_4px_16px_rgba(23,168,101,0.4)]"
                : pillOff
            }`}
            onClick={() => setAvoidJp((v) => !v)}
          >
            避開日本連假
          </button>
        </div>
      </div>

      <section className="mt-8">
        <div className="flex items-end justify-between gap-3">
          <h2 className="text-xl font-bold">每月最低一覽（含稅）</h2>
          <div className="flex items-center gap-1.5 text-xs text-[var(--dim)]">
            便宜
            <span className="h-2 w-16 rounded-full bg-gradient-to-r from-[#17a865] via-[#c9a227] to-[#c63d21]" />
            貴
          </div>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2.5">
          {months.map((m) => {
            const best = monthlyBest.get(m.key);
            const isCheapest = best !== undefined && best.price === minMonthly;
            const t =
              best && maxMonthly > minMonthly
                ? (best.price - minMonthly) / (maxMonthly - minMonthly)
                : 0;
            return (
              <button
                key={m.key}
                type="button"
                aria-pressed={month === m.key}
                onClick={() => setMonth(month === m.key ? "ALL" : m.key)}
                className={`relative rounded-2xl p-3 text-left ${
                  month === m.key
                    ? "ring-2 ring-white ring-offset-2 ring-offset-[var(--bg)]"
                    : ""
                } ${isCheapest && month !== m.key ? "ring-2 ring-[#f5b921]" : ""}`}
                style={{
                  background: best ? heatColor(t) : "var(--surface)",
                  color: best ? "#fff" : "var(--dim)",
                }}
              >
                {isCheapest && (
                  <span className="absolute -top-2 right-2 rounded-full bg-[#f5b921] px-2 py-0.5 text-[11px] font-bold text-[#231a00]">
                    最便宜
                  </span>
                )}
                <div className="font-bold">{m.label}</div>
                {best ? (
                  <>
                    <div className="mt-1 text-lg font-extrabold leading-tight tabular-nums sm:text-xl">
                      {money(best.price)}
                    </div>
                    <div className="mt-1 text-xs leading-snug opacity-90">
                      {best.length} 天・{shortDate(best.outDate)} → {shortDate(best.inDate)}
                      <br />
                      {comboAirlineLabel(best)}・{baggageShort(best)}
                    </div>
                  </>
                ) : (
                  <div className="mt-1 text-sm">尚無資料</div>
                )}
              </button>
            );
          })}
        </div>
      </section>

      <section className="mt-8">
        <h2 className="text-xl font-bold">
          {month === "ALL"
            ? "全期間各天數最低（含稅）"
            : `${months.find((m) => m.key === month)?.label ?? ""}各天數最低（含稅）`}
        </h2>
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          {perLength.map(({ length, list, best }) => (
            <article
              key={length}
              className={`rounded-3xl border bg-[var(--surface)] p-4 ${
                days === length ? "border-[var(--accent)]" : "border-[var(--border)]"
              }`}
            >
              <h3 className="text-lg font-bold">
                {length} 天 {length - 1} 夜
              </h3>
              {best ? (
                <>
                  <p className="mt-1 text-xs text-[var(--dim)]">
                    含稅價・{comboAirlineLabel(best)}
                  </p>
                  <p className="text-2xl font-extrabold tabular-nums text-[var(--accent)]">
                    {money(best.price)}
                  </p>
                  <p className="mt-1 text-sm text-[var(--dim)]">
                    {dateLabel(best.outDate)} → {dateLabel(best.inDate)}
                  </p>
                  <div className="mt-2">
                    <Tags combo={best} />
                  </div>
                  <button
                    type="button"
                    aria-expanded={expandedLength === length}
                    className="mt-3 w-full rounded-full border border-[var(--border)] py-2 text-sm font-semibold text-[var(--dim)]"
                    onClick={() =>
                      setExpandedLength(expandedLength === length ? null : length)
                    }
                  >
                    {expandedLength === length ? "收起" : `看更多（共 ${list.length} 組）`}
                  </button>
                </>
              ) : (
                <p className="mt-2 text-sm text-[var(--dim)]">目前篩選下尚無組合</p>
              )}
            </article>
          ))}
        </div>

        {expandedLength !== null &&
          (() => {
            const entry = perLength.find((p) => p.length === expandedLength);
            if (!entry || entry.list.length === 0) return null;
            return (
              <div className="mt-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
                <h3 className="font-bold">
                  {expandedLength} 天 {expandedLength - 1} 夜・最便宜{" "}
                  {Math.min(12, entry.list.length)} 組
                </h3>
                <ul className="mt-2 divide-y divide-[var(--border)]">
                  {entry.list.slice(0, 12).map((c, i) => (
                    <li
                      key={`${c.outDate}-${c.inDate}-${c.outCarrier}-${c.inCarrier}-${i}`}
                      className="py-3"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-lg font-extrabold tabular-nums text-[var(--accent)]">
                          {money(c.price)}
                        </span>
                        <span className="text-sm text-[var(--dim)]">
                          {dateLabel(c.outDate)} → {dateLabel(c.inDate)}
                        </span>
                      </div>
                      <div className="mt-1">
                        <LegLines combo={c} destName={destName} originShort={originInfo.short} />
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Tags combo={c} />
                        <span className="ml-auto flex gap-1.5">
                          <BookingButtons combo={c} />
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })()}
      </section>

      <footer className="mt-10 space-y-1.5 text-xs leading-relaxed text-[var(--dim)]">
        <p>
          出發地三選一：TPE
          桃園國際機場（樂桃・長榮・酷航・亞航・獅航・華航・星宇・虎航・捷星・越捷・日航・國泰，30
          個日本航點，含北陸小松・新潟・富山；捷星飛成田・關西，越捷飛關西・沖繩・札幌，國泰飛成田・關西・名古屋，日航飛成田・名古屋）、TSA
          台北松山機場（長榮・華航・全日空・日航直飛東京羽田）、RMQ 台中國際機場（星宇・虎航・華航）。每個出發地只比有直飛日本的航空公司；能登機場目前無台灣直飛。
        </p>
        <p>
          價格來源：Kiwi.com，每日自動抓取，1 位成人經濟艙直飛含稅價。廉航（樂桃、酷航、亞航、獅航、虎航、捷星、越捷）為去程＋回程單程加總（可跨航空公司混搭，分開訂兩張單程）；傳統航空（長榮、華航、星宇、全日空、國泰）為來回票價。日航目前不在
          Kiwi.com 販售清單內、抓不到票價，每日仍會查詢並附官網連結，來源一販售即自動納入比價。
        </p>
        <p>
          行李標註依 Kiwi 票價內含件數：目前廉航最低價只含手提行李 1 件、不含托運，托運需在官網另加購；長榮、華航、星宇、國泰來回票含托運 1 件＋手提 1 件，全日空松山線最低價不含托運。選「包含來回托運」時，只顯示去程與回程都含托運的組合（目的地起價也一起套用），行李未標示的票價不列入。每件重量上限依各航空公司規定，訂票時以官網顯示為準。
        </p>
        <p>
          每個區間只取最便宜的 50 班彙整，旺日高價班次可能未列入；實際價格與座位以航空公司官網訂票頁為準，廉航選位、餐食需另加購。
        </p>
        <p>
          台灣假期依行政院人事行政總處辦公日曆表、日本連假依內閣府祝日整理；需請假天數以週一至週五非國定假日計算。
        </p>
      </footer>
    </main>
  );
}
