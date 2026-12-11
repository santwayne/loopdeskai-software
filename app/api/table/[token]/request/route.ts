import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { allow, clientIp } from "@/lib/rate-limit";
import { isTableToken, TABLE_RATE } from "@/lib/table-order/rules";
import { dinerView, placeRequest, tableByToken } from "@/lib/table-order/service";

/** POST /api/table/:token/request { kind: WAITER | BILL } → tells the staff. */
export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ token: string }> }) {
  const params = await paramsPromise;
  if (!isTableToken(params.token)) return NextResponse.json({ error: "Table not found." }, { status: 404 });
  const parsed = z.object({ kind: z.enum(["WAITER", "BILL"]) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  if (!(await allow(`table:${params.token}`, TABLE_RATE.limit, TABLE_RATE.windowMs)) || !(await allow(`table-ip:${clientIp(req)}`, 30, TABLE_RATE.windowMs))) {
    return NextResponse.json({ error: "Please wait a little, the staff has been told." }, { status: 429 });
  }
  const ctx = await tableByToken(params.token);
  if (!ctx) return NextResponse.json({ error: "Table not found." }, { status: 404 });
  const r = await placeRequest(ctx, parsed.data.kind);
  return NextResponse.json({ order: dinerView(r.order), key: r.order.viewKey, repeat: r.repeat }, { status: r.repeat ? 200 : 201 });
}
