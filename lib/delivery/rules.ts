/**
 * Loopdesk Delivery: the rules, with no database or network access
 * (unit-tested in test/delivery.test.ts). lib/delivery/service.ts does the
 * reads, writes and partner calls.
 *
 * The two rules the restaurant asked for (2 Dec 2026):
 *  1. The restaurant sets a minimum order value; smaller orders aren't delivered.
 *  2. Prepaid only, never cash on delivery: a rider is booked only after the
 *     customer has paid.
 */

export const DELIVERY_STATUSES = [
  "AWAITING_PAYMENT", "PAID", "SEARCHING_RIDER", "RIDER_ASSIGNED", "PICKED_UP", "DELIVERED", "CANCELLED", "FAILED",
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const PROVIDERS = ["MOCK", "PORTER", "SHIPROCKET"] as const;
export type ProviderId = (typeof PROVIDERS)[number];
export const PROVIDER_LABEL: Record<ProviderId, string> = { MOCK: "Test partner (no real rider)", PORTER: "Porter", SHIPROCKET: "Shiprocket Quick" };

export const STATUS_LABEL: Record<DeliveryStatus, string> = {
  AWAITING_PAYMENT: "Waiting for payment",
  PAID: "Paid — book a rider",
  SEARCHING_RIDER: "Finding a rider",
  RIDER_ASSIGNED: "Rider on the way to pick up",
  PICKED_UP: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
  FAILED: "Rider booking failed",
};

/** Which status may follow which. Partner webhooks can skip steps (assigned → delivered), never go back. */
const NEXT: Record<DeliveryStatus, DeliveryStatus[]> = {
  AWAITING_PAYMENT: ["PAID", "CANCELLED"],
  PAID: ["SEARCHING_RIDER", "RIDER_ASSIGNED", "CANCELLED", "FAILED"],
  SEARCHING_RIDER: ["RIDER_ASSIGNED", "PICKED_UP", "DELIVERED", "CANCELLED", "FAILED"],
  RIDER_ASSIGNED: ["SEARCHING_RIDER", "PICKED_UP", "DELIVERED", "CANCELLED", "FAILED"],
  PICKED_UP: ["DELIVERED", "FAILED"],
  DELIVERED: [],
  CANCELLED: [],
  // A failed booking can be tried again (PAID → book again) or given up.
  FAILED: ["PAID", "SEARCHING_RIDER", "CANCELLED"],
};

export function canMove(from: string, to: string): boolean {
  return (NEXT[from as DeliveryStatus] ?? []).includes(to as DeliveryStatus);
}

export const isFinal = (s: string) => s === "DELIVERED" || s === "CANCELLED";

/** Rule 2: a rider is booked only for a paid order (or to retry a failed one, which was paid). */
export function canBookRider(o: { status: string; paidAt: Date | null }): { ok: true } | { ok: false; error: string } {
  if (!o.paidAt) return { ok: false, error: "Payment not received yet. Delivery is for prepaid orders only — no cash on delivery." };
  if (o.status !== "PAID" && o.status !== "FAILED") return { ok: false, error: `A rider can't be booked now (order is "${STATUS_LABEL[o.status as DeliveryStatus] ?? o.status}").` };
  return { ok: true };
}

/** A paid order can be cancelled only before pickup; the restaurant refunds it. */
export function canCancel(status: string) {
  return canMove(status, "CANCELLED");
}

// ── Fees ────────────────────────────────────────────────────────────────
export type FeeSettings = {
  deliveryMinOrder: number;
  deliveryFreeAbove: number | null;
  deliveryFeeMode: string;
  deliveryFlatFee: number;
};

export type Pricing =
  | { ok: true; itemsPaise: number; feePaise: number; totalPaise: number; free: boolean }
  | { ok: false; error: string; code: "BELOW_MINIMUM" | "NO_QUOTE" | "BAD_AMOUNT" };

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/**
 * What the customer pays. Rule 1: items below the minimum can't be delivered.
 * Free above the owner's limit; otherwise the partner's quote (rounded up to
 * the rupee) or the owner's flat fee.
 */
export function priceOrder(s: FeeSettings, itemsPaise: number, quotePaise: number | null): Pricing {
  if (!Number.isFinite(itemsPaise) || itemsPaise <= 0) return { ok: false, code: "BAD_AMOUNT", error: "Enter the order amount." };
  const min = Math.max(0, s.deliveryMinOrder) * 100;
  if (itemsPaise < min) return { ok: false, code: "BELOW_MINIMUM", error: `Delivery is for orders of ${rupees(min)} and above. This order is ${rupees(itemsPaise)}.` };
  const free = s.deliveryFreeAbove != null && s.deliveryFreeAbove > 0 && itemsPaise >= s.deliveryFreeAbove * 100;
  let feePaise = 0;
  if (!free) {
    if (s.deliveryFeeMode === "FLAT") feePaise = Math.max(0, s.deliveryFlatFee) * 100;
    else {
      if (quotePaise == null) return { ok: false, code: "NO_QUOTE", error: "No delivery price from the partner for this address." };
      feePaise = Math.ceil(quotePaise / 100) * 100;
    }
  }
  return { ok: true, itemsPaise, feePaise, totalPaise: itemsPaise + feePaise, free };
}

export function belowMinimumText(minOrder: number, lang: "en" | "hinglish") {
  return lang === "en"
    ? `Delivery is available on orders of ₹${minOrder} and above.`
    : `Delivery ₹${minOrder} ya usse upar ke order pe hi milti hai.`;
}

// ── Places ──────────────────────────────────────────────────────────────
export type LatLng = { lat: number; lng: number };

const inIndia = (p: LatLng) => p.lat >= 6 && p.lat <= 37.5 && p.lng >= 68 && p.lng <= 97.5;
const valid = (p: LatLng) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;

/**
 * A map pin from what staff paste: "30.9010, 75.8573", a Google Maps link
 * (…/@30.9010,75.8573,17z, ?q=30.9,75.8, !3d30.9!4d75.8) or a WhatsApp
 * location. Short links (maps.app.goo.gl) can't be read without opening them.
 */
export function parseLatLng(raw: string | null | undefined): LatLng | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  const pats = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|query|ll|destination|center)=(-?\d+(?:\.\d+)?)\s*(?:,|%2C)\s*(-?\d+(?:\.\d+)?)/i,
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /^(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)$/,
  ];
  for (const p of pats) {
    const m = s.match(p);
    if (m) {
      const pt = { lat: Number(m[1]), lng: Number(m[2]) };
      if (valid(pt)) return pt;
    }
  }
  return null;
}

export function isInIndia(p: LatLng) {
  return inIndia(p);
}

/** Straight-line distance in km. */
export function distanceKm(a: LatLng, b: LatLng) {
  const R = 6371, rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Partners deliver within one city; 2-wheeler food delivery beyond this isn't offered. */
export const MAX_DELIVERY_KM = 20;

// ── Words for the customer ──────────────────────────────────────────────
export type Lang = "en" | "hinglish";

/** The one-line update sent to the customer when the order moves. Null = nothing to send. */
export function customerUpdateLine(
  status: string,
  o: { riderName?: string | null; riderPhone?: string | null; trackingUrl?: string | null; etaMinutes?: number | null },
  lang: Lang,
): string | null {
  const rider = o.riderName ? `${o.riderName}${o.riderPhone ? ` (+${o.riderPhone.replace(/\D/g, "")})` : ""}` : null;
  const track = o.trackingUrl ? (lang === "en" ? ` Track: ${o.trackingUrl}` : ` Track karein: ${o.trackingUrl}`) : "";
  const en = lang === "en";
  switch (status) {
    case "PAID": return en ? "Payment received, thank you! Your order is being prepared." : "Payment mil gayi, shukriya! Aapka order ban raha hai.";
    case "RIDER_ASSIGNED": {
      const who = rider ? `Rider ${rider}` : "Rider";
      return (en ? `${who} is coming to pick up your order.` : `${who} aapka order lene aa raha hai.`) + track;
    }
    case "PICKED_UP": return (en ? `Your order is on the way${rider ? ` with ${rider}` : ""}.` : `Aapka order raste mein hai${rider ? `, rider ${rider}` : ""}.`) + track;
    case "DELIVERED": return en ? "Your order has been delivered. Enjoy your meal!" : "Aapka order deliver ho gaya. Khaane ka maza lijiye!";
    case "CANCELLED": return en ? "Your order has been cancelled. If you paid, the restaurant will refund you." : "Aapka order cancel ho gaya hai. Agar payment ki thi, toh restaurant refund kar dega.";
    default: return null;
  }
}

export const paise = (rupeesValue: number) => Math.round(rupeesValue * 100);
export const fmtRupees = rupees;
