import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { parseTableNames } from "@/lib/table-order/rules";
import { fail, parseBody, tableStaff } from "@/lib/table-order/http";
import { addTables, outletFor } from "@/lib/table-order/service";

/** GET /api/table-orders/tables?locationId= */
export async function GET(req: NextRequest) {
  const s = await tableStaff();
  if ("error" in s) return s.error;
  const outlet = await outletFor(s.member.business, req.nextUrl.searchParams.get("locationId"));
  if (!outlet) return fail("Outlet not found.", 404);
  const tables = await prisma.diningTable.findMany({ where: { locationId: outlet.id }, orderBy: { createdAt: "asc" } });
  return NextResponse.json({ locationId: outlet.id, posLinked: !!outlet.posLinkKeyHash, tables });
}

/** POST /api/table-orders/tables { locationId, names: "1-12, Patio" } */
export async function POST(req: NextRequest) {
  const s = await tableStaff();
  if ("error" in s) return s.error;
  const body = await parseBody(req, z.object({ locationId: z.string(), names: z.string().max(2000) }));
  if ("error" in body) return body.error;
  const outlet = await outletFor(s.member.business, body.data.locationId);
  if (!outlet) return fail("Outlet not found.", 404);
  if (outlet.posLinkKeyHash) return fail("Tables at this outlet come from your POS. Add them there.", 409);
  const names = parseTableNames(body.data.names);
  if ("error" in names) return fail(names.error);
  return NextResponse.json(await addTables(s.member.business, outlet.id, names), { status: 201 });
}
