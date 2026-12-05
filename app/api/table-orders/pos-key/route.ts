import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { newPosLinkKey } from "@/lib/table-order/rules";
import { fail, parseBody, tableStaff } from "@/lib/table-order/http";
import { outletFor } from "@/lib/table-order/service";

/**
 * POST /api/table-orders/pos-key { locationId, action: create | revoke } (owner only)
 * create: a new key for the outlet's Offline POS, shown once (an old key stops working).
 * revoke: unlink the POS; orders then stay on the Loopdesk screen.
 */
export async function POST(req: NextRequest) {
  const s = await tableStaff({ ownerOnly: true });
  if ("error" in s) return s.error;
  const body = await parseBody(req, z.object({ locationId: z.string(), action: z.enum(["create", "revoke"]) }));
  if ("error" in body) return body.error;
  const outlet = await outletFor(s.member.business, body.data.locationId);
  if (!outlet) return fail("Outlet not found.", 404);
  if (body.data.action === "revoke") {
    await prisma.location.update({ where: { id: outlet.id }, data: { posLinkKeyHash: null, posLinkKeyPrefix: null, posLinkSeenAt: null } });
    // Orders waiting for the POS go to the Loopdesk screen instead.
    await prisma.tableOrder.updateMany({ where: { locationId: outlet.id, posState: "WAITING" }, data: { posState: null } });
    return NextResponse.json({ ok: true });
  }
  const k = newPosLinkKey();
  await prisma.location.update({ where: { id: outlet.id }, data: { posLinkKeyHash: k.hash, posLinkKeyPrefix: k.prefix, posLinkSeenAt: null } });
  return NextResponse.json({ key: k.plain, prefix: k.prefix });
}
