import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { DIETS } from "@/lib/table-order/rules";
import { fail, parseBody, tableStaff } from "@/lib/table-order/http";
import { outletFor, staffMenu } from "@/lib/table-order/service";

/** GET /api/table-orders/menu?locationId= → categories and dishes (staff). */
export async function GET(req: NextRequest) {
  const s = await tableStaff();
  if ("error" in s) return s.error;
  const outlet = await outletFor(s.member.business, req.nextUrl.searchParams.get("locationId"));
  if (!outlet) return fail("Outlet not found.", 404);
  return NextResponse.json({ locationId: outlet.id, posLinked: !!outlet.posLinkKeyHash, ...(await staffMenu(s.member.business, outlet.id)) });
}

const itemFields = z.object({
  name: z.string().trim().min(1, "Write the dish name.").max(80),
  description: z.string().trim().max(200).nullish(),
  rupees: z.number().min(0).max(100_000),
  diet: z.enum(DIETS as [string, ...string[]]).nullish(),
  categoryId: z.string().max(40).nullish(),
  sort: z.number().int().min(0).max(10_000).optional(),
});

const schema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("category"), locationId: z.string(), name: z.string().trim().min(1, "Write the category name.").max(60), sort: z.number().int().min(0).max(10_000).optional() }),
  itemFields.extend({ type: z.literal("item"), locationId: z.string() }),
]);

/** POST /api/table-orders/menu { type: category | item, … } (owner and managers). */
export async function POST(req: NextRequest) {
  const s = await tableStaff();
  if ("error" in s) return s.error;
  const body = await parseBody(req, schema);
  if ("error" in body) return body.error;
  const b = s.member.business;
  const d = body.data;
  const outlet = await outletFor(b, d.locationId);
  if (!outlet) return fail("Outlet not found.", 404);
  if (d.type === "category") {
    const category = await prisma.tableMenuCategory.create({ data: { businessId: b.id, locationId: outlet.id, name: d.name, sort: d.sort ?? 0 } });
    return NextResponse.json({ category }, { status: 201 });
  }
  if (d.categoryId && !(await prisma.tableMenuCategory.findFirst({ where: { id: d.categoryId, locationId: outlet.id } }))) return fail("Category not found.", 404);
  const item = await prisma.tableMenuItem.create({
    data: {
      businessId: b.id, locationId: outlet.id, name: d.name, description: d.description || null, pricePaise: Math.round(d.rupees * 100),
      diet: d.diet ?? null, categoryId: d.categoryId ?? null, sort: d.sort ?? 0,
    },
  });
  return NextResponse.json({ item }, { status: 201 });
}
