import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { DIETS } from "@/lib/table-order/rules";
import { fail, parseBody, tableStaff } from "@/lib/table-order/http";

/**
 * PATCH / DELETE /api/table-orders/menu/category/:id and …/item/:id
 * Dishes that come from the Offline POS keep their name, price and category
 * from the POS; here staff can still mark them sold out, add a description and a veg tag.
 */
const itemPatch = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(200).nullish(),
  rupees: z.number().min(0).max(100_000).optional(),
  diet: z.enum(DIETS as [string, ...string[]]).nullish(),
  categoryId: z.string().max(40).nullish(),
  active: z.boolean().optional(),
  soldOut: z.boolean().optional(),
  sort: z.number().int().min(0).max(10_000).optional(),
});
const catPatch = z.object({ name: z.string().trim().min(1).max(60).optional(), active: z.boolean().optional(), sort: z.number().int().min(0).max(10_000).optional() });

export async function PATCH(req: NextRequest, { params: paramsPromise }: { params: Promise<{ kind: string; id: string }> }) {
  const params = await paramsPromise;
  const s = await tableStaff();
  if ("error" in s) return s.error;
  const b = s.member.business;
  if (params.kind === "category") {
    const body = await parseBody(req, catPatch);
    if ("error" in body) return body.error;
    const cur = await prisma.tableMenuCategory.findFirst({ where: { id: params.id, businessId: b.id } });
    if (!cur) return fail("Category not found.", 404);
    const data = cur.posId !== null ? { sort: body.data.sort } : body.data;
    return NextResponse.json({ category: await prisma.tableMenuCategory.update({ where: { id: cur.id }, data }) });
  }
  if (params.kind !== "item") return fail("Not found.", 404);
  const body = await parseBody(req, itemPatch);
  if ("error" in body) return body.error;
  const cur = await prisma.tableMenuItem.findFirst({ where: { id: params.id, businessId: b.id } });
  if (!cur) return fail("Dish not found.", 404);
  const d = body.data;
  if (d.categoryId && !(await prisma.tableMenuCategory.findFirst({ where: { id: d.categoryId, locationId: cur.locationId } }))) return fail("Category not found.", 404);
  const fromPos = cur.posId !== null;
  const item = await prisma.tableMenuItem.update({
    where: { id: cur.id },
    data: {
      ...(d.description !== undefined ? { description: d.description || null } : {}),
      ...(d.diet !== undefined ? { diet: d.diet ?? null } : {}),
      ...(d.soldOut !== undefined ? { soldOut: d.soldOut } : {}),
      ...(d.sort !== undefined ? { sort: d.sort } : {}),
      ...(!fromPos && d.name !== undefined ? { name: d.name } : {}),
      ...(!fromPos && d.rupees !== undefined ? { pricePaise: Math.round(d.rupees * 100) } : {}),
      ...(!fromPos && d.categoryId !== undefined ? { categoryId: d.categoryId ?? null } : {}),
      ...(!fromPos && d.active !== undefined ? { active: d.active } : {}),
    },
  });
  return NextResponse.json({ item });
}

export async function DELETE(_req: NextRequest, { params: paramsPromise }: { params: Promise<{ kind: string; id: string }> }) {
  const params = await paramsPromise;
  const s = await tableStaff();
  if ("error" in s) return s.error;
  const b = s.member.business;
  if (params.kind === "category") {
    const cur = await prisma.tableMenuCategory.findFirst({ where: { id: params.id, businessId: b.id } });
    if (!cur) return fail("Category not found.", 404);
    if (cur.posId !== null) return fail("This category comes from your POS. Change it there.", 409);
    await prisma.tableMenuCategory.delete({ where: { id: cur.id } });
    return NextResponse.json({ ok: true });
  }
  const cur = await prisma.tableMenuItem.findFirst({ where: { id: params.id, businessId: b.id } });
  if (!cur) return fail("Dish not found.", 404);
  if (cur.posId !== null) return fail("This dish comes from your POS. Change it there, or mark it sold out here.", 409);
  await prisma.tableMenuItem.delete({ where: { id: cur.id } });
  return NextResponse.json({ ok: true });
}
