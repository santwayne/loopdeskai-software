import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { allow, clientIp } from "@/lib/rate-limit";
import { isTableToken, MAX_LINES, MAX_QTY, TABLE_RATE } from "@/lib/table-order/rules";
import { dinerView, placeOrder, tableByToken } from "@/lib/table-order/service";

/**
 * POST /api/table/:token/orders → place an order from the table (no login, rate limited).
 * Name and mobile are required (checked in placeOrder → checkDiner). Waiter and bill
 * requests go to /api/table/:token/request and need neither.
 *
 * Kept here, not in the route file, so tests can swap the database parts
 * (Next.js route files may only export the HTTP handlers).
 */

const schema = z.object({
  cart: z.array(z.object({ itemId: z.string().min(1).max(40), qty: z.number().int().min(1).max(MAX_QTY), note: z.string().max(100).nullish() })).min(1, "Your cart is empty.").max(MAX_LINES * 2),
  note: z.string().max(200).nullish(),
  // Length and format are checked by checkDiner, which gives the diner a clear message.
  name: z.string().max(500).nullish(),
  phone: z.string().max(40).nullish(),
  offersOptIn: z.boolean().optional(),
});

export type OrderRouteDeps = {
  tableByToken: typeof tableByToken;
  placeOrder: (ctx: Parameters<typeof placeOrder>[0], input: Parameters<typeof placeOrder>[1]) => ReturnType<typeof placeOrder>;
  allow: typeof allow;
};

export function makeOrderPost(deps: OrderRouteDeps = { tableByToken, placeOrder: (c, i) => placeOrder(c, i), allow }) {
  return async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ token: string }> }) {
    const params = await paramsPromise;
    if (!isTableToken(params.token)) return NextResponse.json({ error: "Table not found." }, { status: 404 });
    if (!(await deps.allow(`table:${params.token}`, TABLE_RATE.limit, TABLE_RATE.windowMs)) || !(await deps.allow(`table-ip:${clientIp(req)}`, 30, TABLE_RATE.windowMs))) {
      return NextResponse.json({ error: "Too many orders from this table. Please ask the staff." }, { status: 429 });
    }
    const ctx = await deps.tableByToken(params.token);
    if (!ctx) return NextResponse.json({ error: "Table not found." }, { status: 404 });
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Please check your order." }, { status: 400 });
    const r = await deps.placeOrder(ctx, parsed.data);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
    return NextResponse.json({ order: dinerView(r.order), key: r.order.viewKey }, { status: 201 });
  };
}
