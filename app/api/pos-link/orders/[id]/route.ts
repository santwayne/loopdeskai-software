import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ackFromPos, locationByPosKey } from "@/lib/table-order/service";

/** POST /api/pos-link/orders/:id { action: imported | rejected | seen, posOrderId?, reason? } (Bearer lpos_…) */
export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const link = await locationByPosKey(req.headers.get("authorization"));
  if (!link) return NextResponse.json({ error: "POS link key rejected" }, { status: 401 });
  const parsed = z.object({
    action: z.enum(["imported", "rejected", "seen"]),
    posOrderId: z.number().int().positive().nullish(),
    reason: z.string().max(120).nullish(),
  }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const r = await ackFromPos(link.location, params.id, parsed.data);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
  return NextResponse.json({ ok: true, status: r.order.status });
}
