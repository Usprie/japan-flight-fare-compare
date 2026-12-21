// Fetch client for the Worker API (same origin, no CORS needed).

export interface Fare {
  date: string;
  carrier: string;
  price: number;
  flight: string;
  dep: string;
  arr: string;
  handBags: number | null;
  checkedBags: number | null;
}

export interface ReturnFare {
  carrier: string;
  outDate: string;
  inDate: string;
  price: number;
  outFlight: string;
  inFlight: string;
  outDep: string;
  outArr: string;
  inDep: string;
  inArr: string;
  handBags: number | null;
  checkedBags: number | null;
}

export interface Board {
  origin: string;
  dest: string;
  airlines: string[];
  destinations: {
    code: string;
    name: string;
    cheapest: number | null;
    cheapestWithCheckedBaggage: number | null;
  }[];
  outFares: Fare[];
  inFares: Fare[];
  returnFares: ReturnFare[];
  fetchedAt: number | null;
  windowsDone: number;
  windowsTotal: number;
  lastError: string | null;
  baggageReady: boolean;
}

export interface RefreshResult {
  processed: number;
  failed: number;
  remaining: number;
  total: number;
  fetchedAt: number | null;
}

export class ApiError extends Error {
  status: number;
  retryAfterSeconds: number | null;
  constructor(message: string, status: number, retryAfterSeconds: number | null) {
    super(message);
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function readJson<T>(res: Response): Promise<T> {
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const body =
      typeof data === "object" && data !== null
        ? (data as { error?: unknown; retryAfterSeconds?: unknown })
        : null;
    const message =
      body && "error" in body ? String(body.error) : `HTTP ${res.status}`;
    const retryAfterSeconds =
      body && typeof body.retryAfterSeconds === "number"
        ? body.retryAfterSeconds
        : null;
    throw new ApiError(message, res.status, retryAfterSeconds);
  }
  return data as T;
}

export const api = {
  async getBoard(args: { origin: string; dest: string }): Promise<Board> {
    const qs = new URLSearchParams({ origin: args.origin, dest: args.dest });
    return readJson<Board>(await fetch(`/api/board?${qs.toString()}`));
  },
  // Public manual refresh: server rate-limits to one call per 1.5 seconds
  // site-wide (429 with retryAfterSeconds during cooldown); the UI loops
  // this until all windows are fresh. Daily cron also refreshes fully.
  async refreshFares(args: { force: boolean }): Promise<RefreshResult> {
    return readJson<RefreshResult>(
      await fetch("/api/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: args.force }),
      }),
    );
  },
};
