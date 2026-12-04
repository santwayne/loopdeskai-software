import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentMember } from "@/lib/session";
import { parseLatLng } from "@/lib/delivery/rules";
import { deliveryAllowed, quoteDelivery } from "@/lib/delivery/service";

/** POST /api/delivery/quote { locationId, itemsRupees, pin } → what the customer would pay. Owner and managers. */
const schema = z.object({ locationId: z.string(), itemsRupees: z.number().positive().max(1_000_000), pin: z.string().max(500) });

export async function POST(req: NextRequest) {
  const member = await getCurrentMember();
  if (!member) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!deliveryAllowed(member.business)) return NextResponse.json({ error: "Loopdesk Delivery isn't switched on for this account." }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter the order amount and the customer's map pin." }, { status: 400 });
  const drop = parseLatLng(parsed.data.pin);
  if (!drop) return NextResponse.json({ error: "Paste the customer's location as \"30.9010, 75.8573\" or a full Google Maps link." }, { status: 400 });
  const q = await quoteDelivery(member.business, { locationId: parsed.data.locationId, itemsRupees: parsed.data.itemsRupees, drop });
  if (!q.ok) return NextResponse.json({ error: q.error }, { status: 422 });
  return NextResponse.json({
    items_rupees: q.itemsPaise / 100, fee_rupees: q.feePaise / 100, total_rupees: q.totalPaise / 100, free: q.free,
    quoted_rupees: q.quotedPaise / 100, etaMinutes: q.etaMinutes, km: q.km,
  });
}
