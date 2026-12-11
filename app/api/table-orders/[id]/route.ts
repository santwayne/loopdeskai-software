import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { fail, parseBody, tableStaff } from "@/lib/table-order/http";
import { moveOrder, staffView } from "@/lib/table-order/service";

/** PATCH /api/table-orders/:id { to: ACCEPTED | SERVED | CANCELLED | DONE, reason? } */
export async function PATCH(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const s = await tableStaff();
  if ("error" in s) return s.error;
  const body = await parseBody(req, z.object({ to: z.enum(["ACCEPTED", "SERVED", "CANCELLED", "DONE"]), reason: z.string().max(120).nullish() }));
  if ("error" in body) return body.error;
  const r = await moveOrder(s.member.business, params.id, body.data.to, body.data.reason);
  if (!r.ok) return fail(r.error, r.status);
  const full = await prisma.tableOrder.findUniqueOrThrow({ where: { id: r.order.id }, include: { table: { select: { name: true } } } });
  return NextResponse.json({ order: staffView(full) });
}
