import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { locationByPosKey, syncMenuFromPos } from "@/lib/table-order/service";

/**
 * Offline POS → Loopdesk. Authorization: Bearer lpos_… (Dashboard → Table orders → POS link).
 * POST /api/pos-link/menu { categories, products, tables } — the whole menu, sent when it changes.
 */
const schema = z.object({
  categories: z.array(z.object({ id: z.number().int().positive(), name: z.string().min(1).max(100), sort: z.number().int(), active: z.boolean() })).max(500),
  products: z.array(z.object({ id: z.number().int().positive(), name: z.string().min(1).max(150), categoryId: z.number().int().positive().nullable(), pricePaise: z.number().int().min(0).max(100_000_00), active: z.boolean() })).max(5000),
  tables: z.array(z.object({ id: z.number().int().positive(), name: z.string().min(1).max(50), area: z.string().max(50).nullable(), active: z.boolean() })).max(500),
});

export async function POST(req: NextRequest) {
  const link = await locationByPosKey(req.headers.get("authorization"));
  if (!link) return NextResponse.json({ error: "POS link key rejected" }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Bad menu" }, { status: 400 });
  return NextResponse.json({ ok: true, ...(await syncMenuFromPos(link.location, parsed.data)) });
}
