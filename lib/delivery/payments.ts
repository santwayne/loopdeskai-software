import { createHmac, timingSafeEqual } from "crypto";
import type { Business } from "@prisma/client";
import { obj, str, TIMEOUT_MS } from "@/lib/delivery/providers/types";

/**
 * Customer payment for a delivery order, through the RESTAURANT's own
 * Razorpay account (Delivery → Settings), so the money lands with them, not
 * with us. Razorpay Payment Links:
 *   POST /v1/payment_links            → { id: "plink_…", short_url, status }
 *   GET  /v1/payment_links/<id>       → status "paid" once paid
 *   Webhook "payment_link.paid", signed with the restaurant's webhook secret
 *   (X-Razorpay-Signature = HMAC-SHA256 of the raw body).
 * Without Razorpay keys the order is MANUAL: staff tick "Payment received"
 * after seeing the UPI payment, and only then can a rider be booked.
 */

type Keys = Pick<Business, "payRazorpayKeyId" | "payRazorpayKeySecret">;
export const hasPaymentLinks = (b: Keys) => !!b.payRazorpayKeyId && !!b.payRazorpayKeySecret;

const auth = (b: Keys) => `Basic ${Buffer.from(`${b.payRazorpayKeyId}:${b.payRazorpayKeySecret}`).toString("base64")}`;

export function paymentLinkBody(p: { orderId: string; orderNo: number; amountPaise: number; businessName: string; customerName: string | null; customerPhone: string; expiresAt: Date }) {
  return {
    amount: p.amountPaise,
    currency: "INR",
    accept_partial: false,
    reference_id: p.orderId,
    description: `${p.businessName} — delivery order #${p.orderNo}`.slice(0, 2048),
    customer: { name: p.customerName ?? "Customer", contact: `+${p.customerPhone.replace(/\D/g, "")}` },
    // We send the link on WhatsApp ourselves.
    notify: { sms: false, email: false },
    reminder_enable: false,
    expire_by: Math.floor(p.expiresAt.getTime() / 1000),
    notes: { loopdesk_delivery_order: p.orderId },
  };
}

/** Links stay open this long (Razorpay needs at least 15 minutes). */
export const PAY_LINK_MINUTES = 30;

export async function createPaymentLink(
  b: Keys & Pick<Business, "name">,
  o: { id: string; no: number; totalPaise: number; customerName: string | null; customerPhone: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; id: string; url: string } | { ok: false; error: string }> {
  try {
    const res = await fetchImpl("https://api.razorpay.com/v1/payment_links", {
      method: "POST",
      headers: { authorization: auth(b), "content-type": "application/json" },
      body: JSON.stringify(paymentLinkBody({
        orderId: o.id, orderNo: o.no, amountPaise: o.totalPaise, businessName: b.name, customerName: o.customerName,
        customerPhone: o.customerPhone, expiresAt: new Date(Date.now() + PAY_LINK_MINUTES * 60_000),
      })),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const d = obj(await res.json().catch(() => ({})));
    if (res.ok && str(d.id) && str(d.short_url)) return { ok: true, id: str(d.id), url: str(d.short_url) };
    return { ok: false, error: `Razorpay: ${str(obj(d.error).description) || `HTTP ${res.status}`}` };
  } catch (err) {
    return { ok: false, error: `Razorpay: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Asks Razorpay whether the link was paid (for "Check payment" when the webhook didn't arrive). */
export async function paymentLinkPaid(b: Keys, linkId: string, fetchImpl: typeof fetch = fetch): Promise<boolean | null> {
  try {
    const res = await fetchImpl(`https://api.razorpay.com/v1/payment_links/${encodeURIComponent(linkId)}`, {
      headers: { authorization: auth(b) }, signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return str(obj(await res.json().catch(() => ({}))).status) === "paid";
  } catch {
    return null;
  }
}

export function verifyRazorpayWebhook(rawBody: string, signature: string | null, secret: string | null | undefined): boolean {
  if (!signature || !secret) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "hex"), b = Buffer.from(signature, "hex");
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

/** "payment_link.paid" → the link id; anything else → null. */
export function paidLinkId(body: unknown): string | null {
  const b = obj(body);
  if (str(b.event) !== "payment_link.paid") return null;
  return str(obj(obj(obj(b.payload).payment_link).entity).id) || null;
}
