import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { makeOrderPost } from "@/lib/table-order/order-route";
import { isTableToken } from "@/lib/table-order/rules";
import { dinerView } from "@/lib/table-order/service";

export const dynamic = "force-dynamic";

/** POST /api/table/:token/orders → place an order (name + mobile required). Logic: lib/table-order/order-route.ts */
export const POST = makeOrderPost();

/** GET /api/table/:token/orders?o=<id>.<key>,<id>.<key> → status of this phone's orders. */
export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ token: string }> }) {
  const params = await paramsPromise;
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
