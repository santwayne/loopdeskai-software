import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentMember } from "@/lib/session";
import { bookRider, cancelOrder, checkPayment, deliveryAllowed, markPaid, refreshOrder, sendPaymentRequest, simulateNextStep } from "@/lib/delivery/service";
import { orderView } from "@/lib/delivery/view";

/**
 * POST /api/delivery/orders/<id> { action } — owner and managers.
 *   paid          staff saw the UPI / cash-free payment ("Payment received")
 *   check-payment ask Razorpay whether the link was paid
 *   resend        send the payment message again
 *   book          book the rider (paid orders only)
 *   refresh       ask the partner for the latest status
 *   simulate      test partner only: next step
 *   cancel        cancel (before pickup); refund is the restaurant's
 */
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("paid") }),
  z.object({ action: z.literal("check-payment") }),
  z.object({ action: z.literal("resend") }),
  z.object({ action: z.literal("book") }),
  z.object({ action: z.literal("refresh") }),
  z.object({ action: z.literal("simulate") }),
  z.object({ action: z.literal("cancel"), reason: z.string().trim().max(300).optional() }),
]);

export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const member = await getCurrentMember();
  if (!member) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!deliveryAllowed(member.business)) return NextResponse.json({ error: "Loopdesk Delivery isn't switched on for this account." }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  const order = await prisma.deliveryOrder.findFirst({ where: { id: params.id, businessId: member.business.id } });
  if (!order) return NextResponse.json({ error: "Order not found." }, { status: 404 });
  const who = member.user.name || member.user.email;

  let message = "Done.";
  let result: { ok: true } | { ok: false; error: string };
  const a = parsed.data;
  switch (a.action) {
    case "paid": {
      const r = await markPaid(order, member.user.id, `Payment received, confirmed by ${who}.`);
      result = r; message = "Marked as paid.";
      break;
    }
    case "check-payment": {
      const r = await checkPayment(order);
      result = r; if (r.ok) message = r.paid ? "Paid — thank you, Razorpay confirms it." : "Not paid yet.";
      break;
    }
    case "resend": {
      if (order.status !== "AWAITING_PAYMENT") { result = { ok: false, error: "This order isn't waiting for payment." }; break; }
      const [location, customer] = await Promise.all([
        prisma.location.findUniqueOrThrow({ where: { id: order.locationId } }),
        prisma.customer.findUniqueOrThrow({ where: { id: order.customerId } }),
      ]);
      message = await sendPaymentRequest(member.business, location, customer, order);
      result = { ok: true };
      break;
    }
    case "book": {
      const r = await bookRider(order);
      result = r; message = "Rider requested.";
      break;
    }
    case "refresh": {
      const r = await refreshOrder(order);
      result = r; message = "Updated.";
      break;
    }
    case "simulate": {
      const r = await simulateNextStep(order);
      result = r; message = "Moved to the next step (test).";
      break;
    }
    case "cancel": {
      const r = await cancelOrder(order, who, a.reason);
      result = r; if (r.ok) message = r.refundNeeded ? "Cancelled. The customer had paid — refund them." : "Cancelled.";
      break;
    }
  }
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 422 });
  const full = await prisma.deliveryOrder.findUniqueOrThrow({ where: { id: order.id }, include: { events: { orderBy: { at: "asc" } } } });
  return NextResponse.json({ order: orderView(full), message });
}
