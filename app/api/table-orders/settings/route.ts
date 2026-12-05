import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { parseBody, tableStaff } from "@/lib/table-order/http";

/** PATCH /api/table-orders/settings { enabled } — pause / resume ordering from tables (owner and managers: a busy night). */
export async function PATCH(req: NextRequest) {
  const s = await tableStaff();
  if ("error" in s) return s.error;
  const body = await parseBody(req, z.object({ enabled: z.boolean() }));
  if ("error" in body) return body.error;
  const b = await prisma.business.update({ where: { id: s.member.business.id }, data: { tableOrderEnabled: body.data.enabled } });
  return NextResponse.json({ enabled: b.tableOrderEnabled });
}
