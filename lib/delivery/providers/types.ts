import type { DeliveryStatus, ProviderId } from "@/lib/delivery/rules";

/**
 * One delivery partner (Porter, Shiprocket Quick, or the test partner).
 * Every partner is reached through this shape, so adding one is one file in
 * lib/delivery/providers/ and one line in providers/index.ts.
 */

/** Pickup (the outlet) or drop (the customer). Phone: digits with country code. */
export type Party = {
  name: string;
  phone: string;
  address: string;
  lat: number;
  lng: number;
  pincode?: string | null;
  city?: string | null;
  state?: string | null;
};

export type QuoteRequest = { pickup: Party; drop: Party };
export type Quote =
  | { ok: true; feePaise: number; etaMinutes: number | null; vehicle?: string }
  | { ok: false; error: string };

export type BookRequest = QuoteRequest & {
  /** Our id for this booking, sent so a retried request isn't booked twice. */
  requestId: string;
  orderNo: number;
  items: string;
  notes?: string | null;
  /** Order value, for the partner's damage cover. */
  valuePaise: number;
};
export type BookResult =
  | { ok: true; providerOrderId: string; trackingUrl?: string | null; feePaise?: number | null }
  /** uncertain: the partner may have booked it (timeout / 5xx) — check before booking again. */
  | { ok: false; error: string; uncertain?: boolean };

export type RiderUpdate = {
  providerOrderId: string;
  /** Null when the partner's status means nothing to us (keep the current one). */
  status: DeliveryStatus | null;
  riderName?: string | null;
  riderPhone?: string | null;
  trackingUrl?: string | null;
  note?: string | null;
};
export type TrackResult = ({ ok: true } & RiderUpdate) | { ok: false; error: string };

export type ProviderConfig = {
  apiKey?: string | null;
  apiUser?: string | null;
  accountPhone?: string | null;
  testMode: boolean;
  /** Tests pass a fake fetch. */
  fetchImpl?: typeof fetch;
};

export interface DeliveryProvider {
  id: ProviderId;
  /** True when the account details needed to call the partner are filled in. */
  configured(): boolean;
  quote(req: QuoteRequest): Promise<Quote>;
  book(req: BookRequest): Promise<BookResult>;
  track(providerOrderId: string): Promise<TrackResult>;
  cancel(providerOrderId: string): Promise<{ ok: true } | { ok: false; error: string }>;
  /** A status webhook from the partner → what changed. Null = not for us / not understood. */
  parseWebhook(body: unknown): RiderUpdate | null;
}

export const TIMEOUT_MS = 15_000;

/** "+91 98765 43210" / "919876543210" → { cc: "+91", number: "9876543210" }. */
export function splitIndianPhone(digits: string): { cc: string; number: string } {
  const d = digits.replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) return { cc: "+91", number: d.slice(2) };
  if (d.length === 10) return { cc: "+91", number: d };
  return { cc: `+${d.slice(0, Math.max(1, d.length - 10))}`, number: d.slice(-10) };
}

export const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
export const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
