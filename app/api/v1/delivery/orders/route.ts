import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateApiKey } from "@/lib/api-keys";
import { normalizePhone } from "@/lib/pos";
import { createDeliveryOrder, deliveryAllowed } from "@/lib/delivery/service";
import { orderView } from "@/lib/delivery/view";

/**
 * POST /api/v1/delivery/orders — a delivery order from another system (an
 * online ordering page, the POS, the WhatsApp ordering flow).
 *
 * Auth:  Authorization: Bearer rk_live_...   (Admin → API keys)
 * Body:  { "locationId": "...", "phone": "9876543210", "name": "Simran",
 *          "items": "2 paneer tikka, 1 dal makhani", "amount": 640,
 *          "address": "H.No 12, Model Town, Ludhiana", "lat": 30.889, "lng": 75.843,
 *          "pincode": "141002", "externalId": "web-1042" }
 * The same rules apply: minimum order, prepaid only. Safe to retry with the
 * same externalId. The customer gets the payment link on WhatsApp.
 */
const schema = z.object({
  locationId: z.string(),
  phone: z.string().min(6).max(20),
  name: z.string().trim().max(100).optional(),
  items: z.string().trim().min(2).max(1000),
  amount: z.number().positive().max(1_000_000),
  address: z.string().trim().min(5).max(500),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  pincode: z.string().trim().regex(/^\d{6}$/).optional(),
  notes: z.string().trim().max(300).optional(),
  externalId: z.string().trim().min(1).max(80).optional(),
});

export async function POST(req: NextRequest) {
  const auth = await authenticateApiKey(req);
  if (!auth) return NextResponse.json({ error: "Invalid or revoked API key" }, { status: 401 });
  if (auth.suspended) return NextResponse.json({ error: "Business is suspended" }, { status: 403 });
  if (!deliveryAllowed(auth.business)) return NextResponse.json({ error: "Loopdesk Delivery isn't switched on for this business" }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const d = parsed.data;
  const phone = normalizePhone(d.phone, auth.business.country === "IN" ? "91" : "1");
  if (!phone) return NextResponse.json({ error: "Invalid phone" }, { status: 400 });
  const r = await createDeliveryOrder(auth.business, {
    locationId: d.locationId, itemsRupees: d.amount, drop: { lat: d.lat, lng: d.lng }, phone, name: d.name, items: d.items,
    address: d.address, pincode: d.pincode, notes: d.notes, source: "API", externalId: d.externalId,
  }, `api:${auth.apiKey.keyPrefix}`);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 422 });
  const v = orderView(r.order);
  return NextResponse.json({
    ok: true, duplicate: r.sent === "duplicate",
    order: { id: v.id, no: v.no, status: v.status, items_rupees: v.items_rupees, fee_rupees: v.fee_rupees, total_rupees: v.total_rupees, payLinkUrl: v.payLinkUrl, etaMinutes: v.etaMinutes },
  });
}
