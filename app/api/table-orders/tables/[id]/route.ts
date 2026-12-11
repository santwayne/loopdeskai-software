import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { newTableToken } from "@/lib/table-order/rules";
import { fail, parseBody, tableStaff } from "@/lib/table-order/http";

/** PATCH /api/table-orders/tables/:id { name?, active?, newQr? } — newQr makes the old printed QR stop working. */
export async function PATCH(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const s = await tableStaff();
  if ("error" in s) return s.error;
  const body = await parseBody(req, z.object({ name: z.string().trim().min(1).max(30).optional(), active: z.boolean().optional(), newQr: z.boolean().optional() }));
  if ("error" in body) return body.error;
  const t = await prisma.diningTable.findFirst({ where: { id: params.id, businessId: s.member.business.id } });
  if (!t) return fail("Table not found.", 404);
  const d = body.data;
  if (t.posId !== null && (d.name !== undefined || d.active !== undefined)) return fail("This table comes from your POS. Change it there.", 409);
  try {
    const table = await prisma.diningTable.update({
      where: { id: t.id },
      data: { ...(d.name ? { name: d.name } : {}), ...(d.active !== undefined ? { active: d.active } : {}), ...(d.newQr ? { token: newTableToken() } : {}) },
    });
    return NextResponse.json({ table });
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") return fail("Another table already has this name.", 409);
    throw err;
  }
}

export async function DELETE(_req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const s = await tableStaff();
  if ("error" in s) return s.error;
  const t = await prisma.diningTable.findFirst({ where: { id: params.id, businessId: s.member.business.id } });
  if (!t) return fail("Table not found.", 404);
  if (t.posId !== null) return fail("This table comes from your POS. Remove it there.", 409);
  // Keep the table (and its order history) when it has orders; just switch its QR off.
  const used = await prisma.tableOrder.count({ where: { tableId: t.id } });
  if (used) await prisma.diningTable.update({ where: { id: t.id }, data: { active: false } });
  else await prisma.diningTable.delete({ where: { id: t.id } });
  return NextResponse.json({ ok: true, archived: used > 0 });
}
