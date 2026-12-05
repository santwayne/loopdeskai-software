import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { allow, clientIp } from "@/lib/rate-limit";
import { isTableToken, MAX_LINES, MAX_QTY, TABLE_RATE } from "@/lib/table-order/rules";
import { dinerView, placeOrder, tableByToken } from "@/lib/table-order/service";

export const dynamic = "force-dynamic";

const schema = z.object({
  cart: z.array(z.object({ itemId: z.string().min(1).max(40), qty: z.number().int().min(1).max(MAX_QTY), note: z.string().max(100).nullish() })).min(1, "Your cart is empty.").max(MAX_LINES * 2),
  note: z.string().max(200).nullish(),
  name: z.string().max(60).nullish(),
  phone: z.string().max(20).nullish(),
  offersOptIn: z.boolean().optional(),
});

/** POST /api/table/:token/orders → place an order from the table (no login, rate limited). */
export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  if (!isTableToken(params.token)) return NextResponse.json({ error: "Table not found." }, { status: 404 });
  if (!(await allow(`table:${params.token}`, TABLE_RATE.limit, TABLE_RATE.windowMs)) || !(await allow(`table-ip:${clientIp(req)}`, 30, TABLE_RATE.windowMs))) {
    return NextResponse.json({ error: "Too many orders from this table. Please ask the staff." }, { status: 429 });
  }
  const ctx = await tableByToken(params.token);
  if (!ctx) return NextResponse.json({ error: "Table not found." }, { status: 404 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Please check your order." }, { status: 400 });
  const r = await placeOrder(ctx, parsed.data);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
  return NextResponse.json({ order: dinerView(r.order), key: r.order.viewKey }, { status: 201 });
}

/** GET /api/table/:token/orders?o=<id>.<key>,<id>.<key> → status of this phone's orders. */
export async function GET(req: NextRequest, { params }: { params: { token: string } }) {
  if (!isTableToken(params.token)) return NextResponse.json({ orders: [] });
  const pairs = (req.nextUrl.searchParams.get("o") ?? "").split(",").slice(0, 20)
    .map((p) => p.split(".")).filter((p) => p.length === 2 && /^[a-z0-9]{10,40}$/.test(p[0]) && /^[0-9a-f]{24}$/.test(p[1]));
  if (!pairs.length) return NextResponse.json({ orders: [] });
  const table = await prisma.diningTable.findUnique({ where: { token: params.token }, select: { id: true } });
  if (!table) return NextResponse.json({ orders: [] });
  const rows = await prisma.tableOrder.findMany({ where: { id: { in: pairs.map((p) => p[0]) }, tableId: table.id } });
  const keys = new Map(pairs.map(([id, k]) => [id, k]));
  return NextResponse.json(
    { orders: rows.filter((o) => keys.get(o.id) === o.viewKey).map(dinerView) },
    { headers: { "cache-control": "no-store" } },
  );
}
