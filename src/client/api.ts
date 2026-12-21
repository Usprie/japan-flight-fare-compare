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

async function readJson<T>(res: Response): Promise<T> {
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      typeof data === "object" && data !== null && "error" in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${res.status}`;
    throw new Error(message);
  }
  return data as T;
}

export const api = {
  async getBoard(args: { origin: string; dest: string }): Promise<Board> {
    const qs = new URLSearchParams({ origin: args.origin, dest: args.dest });
    return readJson<Board>(await fetch(`/api/board?${qs.toString()}`));
  },
  // Manual refresh is secret-guarded on the server (daily cron does the
  // real work), so from the public page this normally returns 401 with an
  // explanation. Kept so the UI button reports that honestly.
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
