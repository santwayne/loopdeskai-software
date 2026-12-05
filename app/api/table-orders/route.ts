import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { tableStaff } from "@/lib/table-order/http";
import { staffView } from "@/lib/table-order/service";

export const dynamic = "force-dynamic";

/**
 * GET /api/table-orders?locationId= → live board: open orders and requests,
 * and what was finished in the last 6 hours. Owner and managers. Polled every few seconds.
 */
export async function GET(req: NextRequest) {
  const s = await tableStaff();
  if ("error" in s) return s.error;
  const b = s.member.business;
  const locations = await prisma.location.findMany({
    where: { businessId: b.id, status: "ACTIVE" }, orderBy: { createdAt: "asc" },
    select: { id: true, name: true, posLinkKeyPrefix: true, posLinkSeenAt: true },
  });
  const locationId = req.nextUrl.searchParams.get("locationId");
  const where = { businessId: b.id, ...(locationId ? { locationId } : {}) };
  const since = new Date(Date.now() - 6 * 60 * 60_000);
  const orders = await prisma.tableOrder.findMany({
    where: { ...where, OR: [{ status: { in: ["NEW", "ACCEPTED"] } }, { updatedAt: { gt: since } }] },
    include: { table: { select: { name: true } } },
    orderBy: { createdAt: "desc" }, take: 200,
  });
  const names = new Map(locations.map((l) => [l.id, l.name]));
  return NextResponse.json({
    enabled: b.tableOrderEnabled,
    locations: locations.map((l) => ({ id: l.id, name: l.name, posLinked: !!l.posLinkKeyPrefix, posSeenAt: l.posLinkSeenAt })),
    orders: orders.map((o) => staffView(o, names.get(o.locationId))),
  }, { headers: { "cache-control": "no-store" } });
}
