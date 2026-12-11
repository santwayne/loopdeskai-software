import { NextRequest, NextResponse } from "next/server";
import { isTableToken } from "@/lib/table-order/rules";
import { publicMenu, tableByToken } from "@/lib/table-order/service";

export const dynamic = "force-dynamic";

/** GET /api/table/:token → restaurant, table and menu for the diner (no login). */
export async function GET(_req: NextRequest, { params: paramsPromise }: { params: Promise<{ token: string }> }) {
  const params = await paramsPromise;
  if (!isTableToken(params.token)) return NextResponse.json({ error: "This QR code isn't working. Please ask the staff." }, { status: 404 });
  const ctx = await tableByToken(params.token);
  if (!ctx) return NextResponse.json({ error: "This QR code isn't working. Please ask the staff." }, { status: 404 });
  return NextResponse.json({
    restaurant: ctx.business.name,
    outlet: ctx.location.name,
    table: ctx.table.name,
    ordering: ctx.business.tableOrderEnabled,
    country: ctx.business.country,
    menu: await publicMenu(ctx.location.id),
  }, { headers: { "cache-control": "no-store" } });
}
