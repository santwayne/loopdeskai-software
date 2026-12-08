import type { Business, DiningTable, Location, Prisma, TableOrder } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { upsertCustomer } from "@/lib/front-desk";
import {
  canMove, checkDiner, diffByPosId, hashPosLinkKey, isPosLinkKey, newTableToken, newViewKey, parseItems, priceCart,
  type CartLine, type MenuItemForCart, type OrderKind, type PosMenuSnapshot,
} from "@/lib/table-order/rules";

/**
 * Table QR ordering: menu, tables, orders, and the Offline POS link.
 * Rules are in lib/table-order/rules.ts. Every staff function takes the
 * business, so one restaurant can never touch another's rows.
 */

type Result<T> = ({ ok: true } & T) | { ok: false; error: string; status?: number };

export function tableOrderingAllowed(b: Pick<Business, "tableOrderAddon" | "status">) {
  return b.tableOrderAddon && b.status !== "SUSPENDED";
}

// ── Diner side ───────────────────────────────────────────────────────────

export type TableContext = { table: DiningTable; location: Location; business: Business };

/** The table behind a QR token, if the restaurant has table ordering. */
export async function tableByToken(token: string): Promise<TableContext | null> {
  const table = await prisma.diningTable.findUnique({ where: { token } });
  if (!table || !table.active) return null;
  const [location, business] = await Promise.all([
    prisma.location.findUnique({ where: { id: table.locationId } }),
    prisma.business.findUnique({ where: { id: table.businessId } }),
  ]);
  if (!location || !business || location.status !== "ACTIVE" || !tableOrderingAllowed(business)) return null;
  return { table, location, business };
}

/** The menu a diner sees: visible categories and dishes, in order. */
export async function publicMenu(locationId: string) {
  const [categories, items] = await Promise.all([
    prisma.tableMenuCategory.findMany({ where: { locationId, active: true }, orderBy: [{ sort: "asc" }, { name: "asc" }] }),
    prisma.tableMenuItem.findMany({ where: { locationId, active: true }, orderBy: [{ sort: "asc" }, { name: "asc" }] }),
  ]);
  const cats = categories
    .map((c) => ({ id: c.id, name: c.name, items: items.filter((i) => i.categoryId === c.id) }))
    .filter((c) => c.items.length);
  // Dishes without a category go under "Other"; dishes in a hidden category stay hidden.
  const loose = items.filter((i) => !i.categoryId);
  if (loose.length) cats.push({ id: "other", name: "Other", items: loose });
  return cats.map((c) => ({
    id: c.id,
    name: c.name,
    items: c.items.map((i) => ({ id: i.id, name: i.name, description: i.description, pricePaise: i.pricePaise, diet: i.diet, soldOut: i.soldOut })),
  }));
}

async function nextNo(businessId: string) {
  const last = await prisma.tableOrder.findFirst({ where: { businessId }, orderBy: { no: "desc" }, select: { no: true } });
  return (last?.no ?? 0) + 1;
}

/** Creates the row with the next order number; two at once can take the same number, so retry. */
async function createWithNo(businessId: string, data: Omit<Prisma.TableOrderUncheckedCreateInput, "no" | "businessId">) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.tableOrder.create({ data: { ...data, businessId, no: await nextNo(businessId) } });
    } catch (err) {
      const e = err as { code?: string; meta?: { target?: unknown } };
      if (!(e.code === "P2002" && /\bno\b/.test(String(e.meta?.target ?? ""))) || attempt >= 4) throw err;
    }
  }
}

export type PlaceOrderInput = {
  cart: CartLine[];
  note?: string | null;
  /** Required for an order (trimmed, 60 characters max). */
  name?: string | null;
  /** Required for an order: Indian mobile, saved as "+91XXXXXXXXXX". */
  phone?: string | null;
  /** Diner ticked "send me offers on WhatsApp": they join Regulars with consent. Giving a number alone is not consent. */
  offersOptIn?: boolean;
};

/** The database calls placeOrder makes (tests pass a fake one). */
export type OrderStore = {
  menuItems(locationId: string, ids: string[]): Promise<MenuItemForCart[]>;
  /** Diner asked for offers: add or update them as a Regulars customer with consent. Returns the customer id. */
  optIn(ctx: TableContext, phoneDigits: string, name: string): Promise<string>;
  create(businessId: string, data: Omit<Prisma.TableOrderUncheckedCreateInput, "no" | "businessId">): Promise<TableOrder>;
};

const dbStore: OrderStore = {
  menuItems: (locationId, ids) =>
    prisma.tableMenuItem.findMany({
      where: { locationId, id: { in: ids } },
      select: { id: true, name: true, pricePaise: true, active: true, soldOut: true, posId: true },
    }),
  async optIn({ business, location, table }, phoneDigits, name) {
    const c = await upsertCustomer(business, location, phoneDigits, name);
    if (c.consentStatus !== "GRANTED") {
      await prisma.customer.update({ where: { id: c.id }, data: { consentStatus: "GRANTED", consentSource: "QR", consentAt: new Date(), joinTag: table.name.slice(0, 20) } });
    }
    return c.id;
  },
  create: createWithNo,
};

export async function placeOrder(ctx: TableContext, input: PlaceOrderInput, store: OrderStore = dbStore): Promise<Result<{ order: TableOrder }>> {
  const { business, location, table } = ctx;
  if (!business.tableOrderEnabled) return { ok: false, status: 409, error: "Ordering from the table is paused right now. Please ask the staff." };

  // Name and mobile are required for every order; the phone is saved as +91XXXXXXXXXX.
  const diner = checkDiner(input);
  if (!diner.ok) return { ok: false, status: 400, error: diner.error };
  const { name, phone } = diner;

  const menu = await store.menuItems(location.id, input.cart.map((c) => c.itemId).slice(0, 200));
  const priced = priceCart(menu, input.cart);
  if (!priced.ok) return { ok: false, status: 422, error: priced.error };

  // Only someone who ticked "send me offers" becomes a Regulars customer (consent), tagged with their table.
  // Regulars customers keep the phone as digits ("91XXXXXXXXXX"), like every other source.
  const customerId = input.offersOptIn === true ? await store.optIn(ctx, phone.slice(1), name) : null;

  const order = await store.create(business.id, {
    locationId: location.id, tableId: table.id, kind: "ORDER",
    items: JSON.stringify(priced.lines), totalPaise: priced.totalPaise,
    note: input.note?.trim().slice(0, 200) || null,
    customerName: name, customerPhone: phone, customerId,
    status: "NEW", posState: location.posLinkKeyHash ? "WAITING" : null, viewKey: newViewKey(),
  });
  return { ok: true, order };
}

/** "Call waiter" / "Bring the bill". One open request of each kind per table (repeat taps don't spam). */
export async function placeRequest(ctx: TableContext, kind: Exclude<OrderKind, "ORDER">): Promise<{ order: TableOrder; repeat: boolean }> {
  const open = await prisma.tableOrder.findFirst({
    where: { tableId: ctx.table.id, kind, status: "NEW", createdAt: { gt: new Date(Date.now() - 30 * 60_000) } },
  });
  if (open) return { order: open, repeat: true };
  const order = await createWithNo(ctx.business.id, {
    locationId: ctx.location.id, tableId: ctx.table.id, kind, status: "NEW",
    posState: ctx.location.posLinkKeyHash ? "WAITING" : null, viewKey: newViewKey(),
  });
  return { order, repeat: false };
}

export function dinerView(o: TableOrder) {
  return {
    id: o.id, no: o.no, kind: o.kind, status: o.status, cancelReason: o.cancelReason,
    items: parseItems(o.items).map((l) => ({ name: l.name, qty: l.qty, pricePaise: l.pricePaise, note: l.note })),
    totalPaise: o.totalPaise, note: o.note, createdAt: o.createdAt,
  };
}

// ── Staff side ───────────────────────────────────────────────────────────

export function staffView(o: TableOrder & { table?: { name: string } | null }, locationName?: string) {
  return {
    ...dinerView(o),
    table: o.table?.name ?? "",
    location: locationName ?? null,
    customerName: o.customerName, customerPhone: o.customerPhone,
    posState: o.posState, posOrderId: o.posOrderId,
    acceptedAt: o.acceptedAt, servedAt: o.servedAt, updatedAt: o.updatedAt,
  };
}

/** Accept / serve / cancel an order, or mark a request done. */
export async function moveOrder(b: Business, id: string, to: string, reason?: string | null): Promise<Result<{ order: TableOrder }>> {
  const o = await prisma.tableOrder.findFirst({ where: { id, businessId: b.id } });
  if (!o) return { ok: false, status: 404, error: "Order not found." };
  if (o.status === to) return { ok: true, order: o };
  if (!canMove(o.kind as OrderKind, o.status, to)) return { ok: false, status: 409, error: `Can't change a ${o.status.toLowerCase()} order to ${to.toLowerCase()}.` };
  const now = new Date();
  const order = await prisma.tableOrder.update({
    where: { id: o.id },
    data: {
      status: to,
      ...(to === "ACCEPTED" ? { acceptedAt: now } : {}),
      ...(to === "SERVED" ? { servedAt: now } : {}),
      ...(to === "CANCELLED" ? { cancelReason: reason?.trim().slice(0, 120) || null } : {}),
      // A cancelled order the POS hasn't taken yet: tell the POS to drop it (it stops being WAITING).
      // A request done here: the POS no longer needs to show it.
      ...((to === "CANCELLED" || to === "DONE") && o.posState === "WAITING" ? { posState: null } : {}),
    },
  });
  return { ok: true, order };
}

// ── Menu and tables (staff) ──────────────────────────────────────────────

export async function staffMenu(b: Business, locationId: string) {
  const [categories, items] = await Promise.all([
    prisma.tableMenuCategory.findMany({ where: { businessId: b.id, locationId }, orderBy: [{ sort: "asc" }, { name: "asc" }] }),
    prisma.tableMenuItem.findMany({ where: { businessId: b.id, locationId }, orderBy: [{ sort: "asc" }, { name: "asc" }] }),
  ]);
  return { categories, items };
}

export async function outletFor(b: Business, locationId: string | null | undefined) {
  const where = locationId ? { id: locationId, businessId: b.id } : { businessId: b.id, status: "ACTIVE" };
  return prisma.location.findFirst({ where, orderBy: { createdAt: "asc" } });
}

/** Adds tables by name; names that already exist at the outlet are skipped. */
export async function addTables(b: Business, locationId: string, names: string[]) {
  const existing = new Set((await prisma.diningTable.findMany({ where: { locationId }, select: { name: true } })).map((t) => t.name.toLowerCase()));
  const fresh = names.filter((n) => !existing.has(n.toLowerCase()));
  for (const name of fresh) {
    await prisma.diningTable.create({ data: { businessId: b.id, locationId, name, token: newTableToken() } });
  }
  return { added: fresh.length, skipped: names.length - fresh.length };
}

// ── Offline POS link ─────────────────────────────────────────────────────

/** The outlet behind a POS link key ("Authorization: Bearer lpos_…"). Marks the POS as seen. */
export async function locationByPosKey(authHeader: string | null): Promise<{ location: Location; business: Business } | null> {
  const plain = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!isPosLinkKey(plain)) return null;
  const location = await prisma.location.findUnique({ where: { posLinkKeyHash: hashPosLinkKey(plain) } });
  if (!location) return null;
  const business = await prisma.business.findUnique({ where: { id: location.businessId } });
  if (!business) return null;
  prisma.location.update({ where: { id: location.id }, data: { posLinkSeenAt: new Date() } }).catch(() => {});
  return { location, business };
}

/**
 * The POS sends its whole menu and tables. Matched by the POS's ids; rows the
 * POS no longer sends are hidden. "Sold out" set by staff stays. New tables
 * get a QR token; a Loopdesk table with the same name as a POS table keeps its
 * printed QR. Dishes, categories and tables typed in Loopdesk before the link
 * are switched off (kept for old orders): from now on the POS owns them.
 */
export async function syncMenuFromPos(location: Location, snap: PosMenuSnapshot) {
  const businessId = location.businessId;
  const locationId = location.id;
  const stats = { categories: 0, items: 0, tables: 0, hidden: 0 };

  // The POS owns the menu now: dishes typed in Loopdesk before the link are hidden
  // (the POS couldn't take them in an order). Kept, not deleted, for old orders.
  const handMade = await prisma.tableMenuItem.updateMany({ where: { locationId, posId: null, active: true }, data: { active: false } });
  await prisma.tableMenuCategory.updateMany({ where: { locationId, posId: null, active: true }, data: { active: false } });
  stats.hidden += handMade.count;

  const cats = await prisma.tableMenuCategory.findMany({ where: { locationId } });
  const cd = diffByPosId(cats, snap.categories.map((c) => c.id));
  for (const c of snap.categories) {
    const data = { name: c.name.slice(0, 60), sort: c.sort, active: c.active };
    await prisma.tableMenuCategory.upsert({
      where: { locationId_posId: { locationId, posId: c.id } },
      create: { businessId, locationId, posId: c.id, ...data },
      update: data,
    });
    stats.categories++;
  }
  if (cd.hide.length) {
    await prisma.tableMenuCategory.updateMany({ where: { id: { in: cd.hide.map((c) => c.id) } }, data: { active: false } });
    stats.hidden += cd.hide.length;
  }
  const catId = new Map((await prisma.tableMenuCategory.findMany({ where: { locationId, posId: { not: null } }, select: { id: true, posId: true } })).map((c) => [c.posId as number, c.id]));

  const items = await prisma.tableMenuItem.findMany({ where: { locationId } });
  const idf = diffByPosId(items, snap.products.map((p) => p.id));
  for (const p of snap.products) {
    const data = { name: p.name.slice(0, 80), pricePaise: p.pricePaise, active: p.active, categoryId: p.categoryId !== null ? catId.get(p.categoryId) ?? null : null };
    await prisma.tableMenuItem.upsert({
      where: { locationId_posId: { locationId, posId: p.id } },
      create: { businessId, locationId, posId: p.id, ...data },
      update: data,
    });
    stats.items++;
  }
  if (idf.hide.length) {
    await prisma.tableMenuItem.updateMany({ where: { id: { in: idf.hide.map((i) => i.id) } }, data: { active: false } });
    stats.hidden += idf.hide.length;
  }

  const tables = await prisma.diningTable.findMany({ where: { locationId } });
  const td = diffByPosId(tables, snap.tables.map((t) => t.id));
  for (const t of snap.tables) {
    const name = t.name.slice(0, 30);
    const mine = tables.find((x) => x.posId === t.id);
    if (mine) {
      // Rename only when no other table at the outlet already has that name.
      const clash = tables.some((x) => x.id !== mine.id && x.name.toLowerCase() === name.toLowerCase());
      await prisma.diningTable.update({ where: { id: mine.id }, data: { active: t.active, area: t.area, ...(clash ? {} : { name }) } });
    } else {
      // A table made by hand with the same name becomes the POS's table (keeps its printed QR).
      const byName = tables.find((x) => x.posId === null && x.name.toLowerCase() === name.toLowerCase());
      if (byName) await prisma.diningTable.update({ where: { id: byName.id }, data: { posId: t.id, active: t.active, area: t.area } });
      else await prisma.diningTable.create({ data: { businessId, locationId, posId: t.id, name, area: t.area, active: t.active, token: newTableToken() } });
    }
    stats.tables++;
  }
  if (td.hide.length) await prisma.diningTable.updateMany({ where: { id: { in: td.hide.map((t) => t.id) } }, data: { active: false } });
  // Tables made in Loopdesk that the POS doesn't have (no same name) are switched off: the POS couldn't seat their orders.
  await prisma.diningTable.updateMany({ where: { locationId, posId: null, active: true }, data: { active: false } });
  return stats;
}

/**
 * What the POS should pick up: orders / requests still WAITING, plus ids it may
 * be holding that were cancelled (or done) here so it can drop them.
 */
export async function ordersForPos(location: Location) {
  const since = new Date(Date.now() - 12 * 60 * 60_000);
  const [waiting, closed] = await Promise.all([
    prisma.tableOrder.findMany({
      where: { locationId: location.id, posState: "WAITING", status: { in: ["NEW", "ACCEPTED"] }, createdAt: { gt: since } },
      include: { table: true }, orderBy: { createdAt: "asc" }, take: 50,
    }),
    prisma.tableOrder.findMany({
      where: { locationId: location.id, status: { in: ["CANCELLED", "DONE", "SERVED"] }, posState: null, updatedAt: { gt: new Date(Date.now() - 60 * 60_000) } },
      select: { id: true, status: true }, take: 100,
    }),
  ]);
  return {
    orders: waiting.map((o) => ({
      id: o.id, no: o.no, kind: o.kind, status: o.status,
      table: { posId: o.table.posId, name: o.table.name },
      items: parseItems(o.items).map((l) => ({ posId: l.posId, name: l.name, qty: l.qty, pricePaise: l.pricePaise, note: l.note })),
      totalPaise: o.totalPaise, note: o.note, customerName: o.customerName, customerPhone: o.customerPhone, createdAt: o.createdAt,
    })),
    closed,
  };
}

/**
 * The POS answers for one order:
 *   imported (+ posOrderId): it's in the POS with a KOT → ACCEPTED, IN_POS
 *   rejected (+ reason): cashier said no → CANCELLED
 *   seen: a waiter / bill request was shown at the counter → DONE
 */
export async function ackFromPos(location: Location, id: string, a: { action: "imported" | "rejected" | "seen"; posOrderId?: number | null; reason?: string | null }): Promise<Result<{ order: TableOrder }>> {
  const o = await prisma.tableOrder.findFirst({ where: { id, locationId: location.id } });
  if (!o) return { ok: false, status: 404, error: "Order not found" };
  const now = new Date();
  if (a.action === "seen") {
    if (o.kind === "ORDER") return { ok: false, status: 400, error: "Use imported or rejected for orders" };
    return { ok: true, order: await prisma.tableOrder.update({ where: { id }, data: { posState: "IN_POS", status: o.status === "NEW" ? "DONE" : o.status } }) };
  }
  if (o.kind !== "ORDER") return { ok: false, status: 400, error: "Requests are only 'seen'" };
  if (a.action === "imported") {
    if (o.status === "CANCELLED") return { ok: false, status: 409, error: "Order was cancelled in Loopdesk" };
    return {
      ok: true,
      order: await prisma.tableOrder.update({
        where: { id },
        data: { posState: "IN_POS", posOrderId: a.posOrderId ?? null, status: o.status === "NEW" ? "ACCEPTED" : o.status, acceptedAt: o.acceptedAt ?? now },
      }),
    };
  }
  if (o.status !== "NEW") return { ok: false, status: 409, error: `Order is already ${o.status.toLowerCase()}` };
  return {
    ok: true,
    order: await prisma.tableOrder.update({ where: { id }, data: { posState: null, status: "CANCELLED", cancelReason: a.reason?.trim().slice(0, 120) || "Not accepted at the counter" } }),
  };
}
