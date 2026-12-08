import { createHash, randomBytes } from "crypto";

/**
 * Table QR ordering: the rules, with no database. lib/table-order/service.ts
 * does the work; docs/TABLE-ORDERING.md explains it in Hinglish.
 *
 * Diner scans the table's QR (/t/<token>) → menu → cart → order (NEW).
 * Staff accept it on Dashboard → Table orders (ACCEPTED → SERVED), or, at an
 * outlet with our Offline POS linked, the counter app accepts it and prints
 * the KOT. Payment is at the counter, never online.
 */

export type OrderKind = "ORDER" | "WAITER" | "BILL";
export type OrderStatus = "NEW" | "ACCEPTED" | "SERVED" | "CANCELLED" | "DONE";
export type Diet = "VEG" | "NON_VEG" | "EGG";
export const DIETS: Diet[] = ["VEG", "NON_VEG", "EGG"];

/** Most different dishes and most of one dish in a single order (stops junk orders). */
export const MAX_LINES = 40;
export const MAX_QTY = 20;
/** A table can't send more than this many orders + requests in 10 minutes. */
export const TABLE_RATE = { limit: 12, windowMs: 10 * 60_000 };

// ── Tokens and keys ─────────────────────────────────────────────────────

/** Table QR token: 10 chars, no look-alikes (0/O, 1/l), can't be guessed. */
export function newTableToken(random: (n: number) => Buffer = randomBytes) {
  const abc = "23456789abcdefghijkmnpqrstuvwxyz";
  return Array.from(random(10), (b) => abc[b % abc.length]).join("");
}

export const isTableToken = (s: unknown): s is string => typeof s === "string" && /^[a-z0-9]{8,16}$/.test(s);

export const newViewKey = () => randomBytes(12).toString("hex");

const POS_PREFIX = "lpos_";

/** Key the Offline POS uses to pull orders for one outlet. Only the hash is stored. */
export function newPosLinkKey() {
  const plain = POS_PREFIX + randomBytes(24).toString("hex");
  return { plain, hash: hashPosLinkKey(plain), prefix: plain.slice(0, POS_PREFIX.length + 6) };
}

export const hashPosLinkKey = (plain: string) => createHash("sha256").update(plain).digest("hex");
export const isPosLinkKey = (s: string) => /^lpos_[0-9a-f]{48}$/.test(s);

// ── Tables ──────────────────────────────────────────────────────────────

/**
 * "1-12" → T1…T12, "G1-G4" → G1…G4, "Patio, Window 2" → those names.
 * A bare number gets the "T" prefix. At most 200 tables at once.
 */
export function parseTableNames(input: string): string[] | { error: string } {
  const out: string[] = [];
  for (const raw of input.split(/[,\n]/).map((s) => s.trim()).filter(Boolean)) {
    const range = /^([A-Za-z ]*?)\s*(\d{1,3})\s*-\s*\1?\s*(\d{1,3})$/.exec(raw);
    if (range) {
      const prefix = range[1].trim() || "T";
      const a = Number(range[2]);
      const b = Number(range[3]);
      if (b < a) return { error: `"${raw}": the second number must be bigger.` };
      if (b - a > 199) return { error: `"${raw}" is too many tables at once (200 max).` };
      for (let n = a; n <= b; n++) out.push(`${prefix}${n}`);
    } else if (/^\d{1,3}$/.test(raw)) {
      out.push(`T${raw}`);
    } else {
      if (raw.length > 30) return { error: `"${raw.slice(0, 30)}…" is too long for a table name.` };
      out.push(raw);
    }
  }
  const unique = [...new Set(out)];
  if (unique.length === 0) return { error: "Write table numbers, e.g. 1-12." };
  if (unique.length > 200) return { error: "200 tables at most at once." };
  return unique;
}

// ── Cart ────────────────────────────────────────────────────────────────

export type MenuItemForCart = { id: string; name: string; pricePaise: number; active: boolean; soldOut: boolean; posId: number | null };
export type CartLine = { itemId: string; qty: number; note?: string | null };
export type PricedLine = { itemId: string; posId: number | null; name: string; qty: number; pricePaise: number; note: string | null };

/**
 * Prices the diner's cart from the menu as it is now (never trusts prices from
 * the phone). Same dish twice → one line. Sold-out or hidden dishes stop the
 * order with their names so the diner can remove them.
 */
export function priceCart(menu: MenuItemForCart[], cart: CartLine[]):
  | { ok: true; lines: PricedLine[]; totalPaise: number }
  | { ok: false; error: string; code: "EMPTY" | "TOO_BIG" | "UNAVAILABLE" | "BAD_QTY" } {
  if (!cart.length) return { ok: false, code: "EMPTY", error: "Your cart is empty." };
  const byId = new Map(menu.map((m) => [m.id, m]));
  const merged = new Map<string, PricedLine>();
  const gone: string[] = [];
  for (const c of cart) {
    if (!Number.isInteger(c.qty) || c.qty < 1 || c.qty > MAX_QTY) return { ok: false, code: "BAD_QTY", error: `You can order 1 to ${MAX_QTY} of a dish.` };
    const m = byId.get(c.itemId);
    if (!m || !m.active || m.soldOut) {
      gone.push(m?.name ?? "A dish");
      continue;
    }
    const note = c.note?.trim().slice(0, 100) || null;
    const key = `${m.id}|${note ?? ""}`;
    const prev = merged.get(key);
    if (prev) prev.qty = Math.min(MAX_QTY, prev.qty + c.qty);
    else merged.set(key, { itemId: m.id, posId: m.posId, name: m.name, qty: c.qty, pricePaise: m.pricePaise, note });
  }
  if (gone.length) return { ok: false, code: "UNAVAILABLE", error: `Sorry, not available right now: ${[...new Set(gone)].join(", ")}. Please remove it from your cart.` };
  const lines = [...merged.values()];
  if (lines.length > MAX_LINES) return { ok: false, code: "TOO_BIG", error: `Please order at most ${MAX_LINES} different dishes at once.` };
  return { ok: true, lines, totalPaise: lines.reduce((s, l) => s + l.qty * l.pricePaise, 0) };
}

export function parseItems(json: string): PricedLine[] {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? (v as PricedLine[]) : [];
  } catch {
    return [];
  }
}

/** "2 × Paneer Tikka, 1 × Dal Makhani (less spicy)" */
export function itemsLine(lines: PricedLine[]) {
  return lines.map((l) => `${l.qty} × ${l.name}${l.note ? ` (${l.note})` : ""}`).join(", ");
}

// Diner name and mobile: lib/table-order/diner.ts (no Node imports, so the diner page can use it too).
export * from "./diner";

// ── Status ──────────────────────────────────────────────────────────────

/** What staff can do to an order or request in each state. */
export function canMove(kind: OrderKind, from: string, to: string) {
  if (kind !== "ORDER") return from === "NEW" && to === "DONE";
  const next: Record<string, string[]> = { NEW: ["ACCEPTED", "CANCELLED"], ACCEPTED: ["SERVED", "CANCELLED"] };
  return (next[from] ?? []).includes(to);
}

/** What the diner sees on their status page. */
export function dinerStatusText(o: { kind: string; status: string; cancelReason?: string | null }) {
  if (o.kind === "WAITER") return o.status === "DONE" ? "A waiter is on the way." : "We've told the staff. A waiter will come to your table.";
  if (o.kind === "BILL") return o.status === "DONE" ? "Your bill is on the way." : "We've asked for your bill. Please pay at the counter or to the waiter.";
  switch (o.status) {
    case "NEW": return "Order sent. Waiting for the restaurant to confirm.";
    case "ACCEPTED": return "Confirmed! Your food is being prepared.";
    case "SERVED": return "Served. Enjoy your meal!";
    case "CANCELLED": return `Sorry, this order was cancelled${o.cancelReason ? `: ${o.cancelReason}` : ""}. Please ask the staff.`;
    default: return "";
  }
}

export const KIND_LABEL: Record<OrderKind, string> = { ORDER: "Order", WAITER: "Call waiter", BILL: "Bill please" };

// ── Offline POS menu snapshot ────────────────────────────────────────────

export type PosMenuSnapshot = {
  categories: { id: number; name: string; sort: number; active: boolean }[];
  products: { id: number; name: string; categoryId: number | null; pricePaise: number; active: boolean }[];
  tables: { id: number; name: string; area: string | null; active: boolean }[];
};

/**
 * What changes when the POS sends its menu: rows are matched by the POS's ids;
 * anything we had from the POS that it no longer sends is hidden (never deleted,
 * old orders still point at it). Dishes added by hand in Loopdesk are left alone.
 */
export function diffByPosId<T extends { posId: number | null }>(existing: T[], incomingIds: number[]) {
  const incoming = new Set(incomingIds);
  const known = new Set(existing.filter((e) => e.posId !== null).map((e) => e.posId as number));
  return {
    create: incomingIds.filter((id) => !known.has(id)),
    update: incomingIds.filter((id) => known.has(id)),
    hide: existing.filter((e) => e.posId !== null && !incoming.has(e.posId as number)),
  };
}

export const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
