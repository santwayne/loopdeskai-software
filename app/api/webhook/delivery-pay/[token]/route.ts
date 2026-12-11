import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { logEvent } from "@/lib/logger";
import { paidLinkId, verifyRazorpayWebhook } from "@/lib/delivery/payments";
import { markPaid } from "@/lib/delivery/service";

/**
 * POST /api/webhook/delivery-pay/<token> — the restaurant's own Razorpay
 * account tells us a delivery payment link was paid ("payment_link.paid").
 * Set up in the restaurant's Razorpay dashboard → Webhooks, with the secret
 * saved in Delivery → Settings. Unsigned or wrongly signed calls are refused.
 */
export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ token: string }> }) {
  const params = await paramsPromise;
  if (!/^dlv_[a-f0-9]{36}$/.test(params.token)) return NextResponse.json({ error: "Invalid token" }, { status: 401 });
  const business = await prisma.business.findUnique({ where: { deliveryWebhookToken: params.token } });
  if (!business) return NextResponse.json({ error: "Invalid token" }, { status: 401 });

  const raw = await req.text();
  if (!verifyRazorpayWebhook(raw, req.headers.get("x-razorpay-signature"), business.payRazorpayWebhookSecret)) {
    await logEvent({ businessId: business.id, source: "DELIVERY", level: "WARN", message: "Delivery payment webhook: bad or missing signature" });
    return NextResponse.json({ error: "Bad signature" }, { status: 401 });
  }
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "Bad JSON" }, { status: 400 }); }
  const linkId = paidLinkId(body);
  if (!linkId) return NextResponse.json({ ok: true, skipped: "not a paid link" });
  const order = await prisma.deliveryOrder.findUnique({ where: { payLinkId: linkId } });
  if (!order || order.businessId !== business.id) return NextResponse.json({ ok: true, skipped: "unknown link" });
  const r = await markPaid(order, "razorpay", "Paid online (Razorpay).");
  return NextResponse.json({ ok: true, status: r.ok ? r.order.status : order.status });
}
