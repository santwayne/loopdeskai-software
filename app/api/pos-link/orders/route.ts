import { NextRequest, NextResponse } from "next/server";
import { locationByPosKey, ordersForPos, tableOrderingAllowed } from "@/lib/table-order/service";

export const dynamic = "force-dynamic";

/**
 * GET /api/pos-link/orders (Bearer lpos_…) → orders and requests for the POS to take,
 * plus ids closed in Loopdesk (cancelled / done) that the POS should drop. Polled every few seconds.
 */
export async function GET(req: NextRequest) {
  const link = await locationByPosKey(req.headers.get("authorization"));
  if (!link) return NextResponse.json({ error: "POS link key rejected" }, { status: 401 });
  if (!tableOrderingAllowed(link.business)) return NextResponse.json({ orders: [], closed: [], active: false });
  return NextResponse.json({ ...(await ordersForPos(link.location)), active: true, ordering: link.business.tableOrderEnabled }, { headers: { "cache-control": "no-store" } });
}
