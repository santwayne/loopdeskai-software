import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentMember } from "@/lib/session";
import { normalizePhone } from "@/lib/pos";
import { parseLatLng } from "@/lib/delivery/rules";
import { createDeliveryOrder, deliveryAllowed } from "@/lib/delivery/service";
import { orderView } from "@/lib/delivery/view";

/**
 * GET  /api/delivery/orders            → recent delivery orders
 * POST /api/delivery/orders { … }      → new order; the customer gets the payment link on WhatsApp
 * Owner and managers.
 */

export async function GET() {
  const member = await getCurrentMember();
  if (!member) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!deliveryAllowed(member.business)) return NextResponse.json({ error: "Loopdesk Delivery isn't switched on for this account." }, { status: 403 });
  const [orders, locations] = await Promise.all([
    prisma.deliveryOrder.findMany({ where: { businessId: member.business.id }, orderBy: { createdAt: "desc" }, take: 100, include: { events: { orderBy: { at: "asc" } } } }),
    prisma.location.findMany({ where: { businessId: member.business.id }, select: { id: true, name: true } }),
  ]);
  const names = new Map(locations.map((l) => [l.id, l.name]));
  return NextResponse.json({ orders: orders.map((o) => orderView(o, names.get(o.locationId))) });
}

const schema = z.object({
  locationId: z.string(),
  phone: z.string().min(6).max(20),
  name: z.string().trim().max(100).optional(),
  items: z.string().trim().min(2, "Write what they ordered.").max(1000),
  itemsRupees: z.number().positive("Enter the order amount.").max(1_000_000),
  address: z.string().trim().min(5, "Write the delivery address.").max(500),
  pin: z.string().trim().max(500),
  pincode: z.string().trim().regex(/^$|^\d{6}$/, "Pincode has 6 digits.").optional(),
  notes: z.string().trim().max(300).optional(),
});

export async function POST(req: NextRequest) {
  const member = await getCurrentMember();
  if (!member) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the form." }, { status: 400 });
  const d = parsed.data;
  const phone = normalizePhone(d.phone, member.business.country === "IN" ? "91" : "1");
  if (!phone) return NextResponse.json({ error: "Enter the customer's 10-digit mobile." }, { status: 400 });
  const drop = parseLatLng(d.pin);
  if (!drop) return NextResponse.json({ error: "Paste the customer's location as \"30.9010, 75.8573\" or a full Google Maps link." }, { status: 400 });

  const r = await createDeliveryOrder(member.business, {
    locationId: d.locationId, itemsRupees: d.itemsRupees, drop, phone, name: d.name, items: d.items, address: d.address,
    pincode: d.pincode, notes: d.notes, source: "DASHBOARD",
  }, member.user.name || member.user.email);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 422 });
  const full = await prisma.deliveryOrder.findUniqueOrThrow({ where: { id: r.order.id }, include: { events: { orderBy: { at: "asc" } } } });
  return NextResponse.json({ order: orderView(full), sent: r.sent });
}
