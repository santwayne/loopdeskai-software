import { randomBytes, randomUUID } from "crypto";
import type { Business, Customer, DeliveryOrder, Location } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logEvent } from "@/lib/logger";
import { upsertCustomer } from "@/lib/front-desk";
import { getSettings } from "@/lib/growth/settings";
import { ownerPhoneFor } from "@/lib/growth/brief";
import { businessLanguage, ownerWhatsAppSender, sendCustomerWhatsApp, sendOwnerWhatsApp } from "@/lib/whatsapp-send";
import { renderTemplate, resolveLang, type WaLang, type WaTemplateKey } from "@/lib/whatsapp-templates";
import {
  canBookRider, canCancel, canMove, customerUpdateLine, distanceKm, fmtRupees, isFinal, isInIndia, MAX_DELIVERY_KM, priceOrder,
  type DeliveryStatus, type LatLng, type Lang,
} from "@/lib/delivery/rules";
import { businessProvider } from "@/lib/delivery/providers";
import { mockNextStatus, MOCK_RIDER } from "@/lib/delivery/providers/mock";
import type { Party, RiderUpdate } from "@/lib/delivery/providers/types";
import { createPaymentLink, hasPaymentLinks, paymentLinkPaid } from "@/lib/delivery/payments";

/**
 * Loopdesk Delivery: orders, payment, rider booking and the customer's
 * WhatsApp updates. Rules live in lib/delivery/rules.ts, partners in
 * lib/delivery/providers/, payment links in lib/delivery/payments.ts.
 *
 *   create order → payment link / UPI on WhatsApp → paid → rider booked
 *   → rider assigned → picked up → delivered (customer told at each step)
 */

export type Result<T = Record<string, never>> = ({ ok: true } & T) | { ok: false; error: string };

export function deliveryAllowed(b: Pick<Business, "deliveryAddon" | "status">) {
  return b.deliveryAddon && b.status !== "SUSPENDED";
}

export async function ensureWebhookToken(b: Business) {
  if (b.deliveryWebhookToken) return b.deliveryWebhookToken;
  const token = `dlv_${randomBytes(18).toString("hex")}`;
  await prisma.business.update({ where: { id: b.id }, data: { deliveryWebhookToken: token } });
  return token;
}

export function pickupParty(b: Business, l: Location): Result<{ party: Party }> {
  if (l.pickupLat == null || l.pickupLng == null) return { ok: false, error: `Set the pickup map pin for ${l.name} in Delivery → Settings first.` };
  const phone = (l.pickupPhone || l.ownerNotifyPhone || "").replace(/\D/g, "");
  if (!phone) return { ok: false, error: `Set the pickup phone for ${l.name} (the number the rider calls) in Delivery → Settings.` };
  return {
    ok: true,
    party: { name: l.name || b.name, phone, address: l.address || l.name, lat: l.pickupLat, lng: l.pickupLng, pincode: l.pickupPincode, city: l.pickupCity, state: l.pickupState },
  };
}

function dropParty(o: Pick<DeliveryOrder, "customerName" | "customerPhone" | "dropAddress" | "dropLat" | "dropLng" | "dropPincode">, city?: string | null, state?: string | null): Party {
  return { name: o.customerName || "Customer", phone: o.customerPhone, address: o.dropAddress, lat: o.dropLat, lng: o.dropLng, pincode: o.dropPincode, city, state };
}

// ── Quote ───────────────────────────────────────────────────────────────
export type QuoteInput = { locationId: string; itemsRupees: number; drop: LatLng };

/** What the customer would pay, before the order is made. */
export async function quoteDelivery(b: Business, input: QuoteInput) {
  const location = await prisma.location.findFirst({ where: { id: input.locationId, businessId: b.id } });
  if (!location) return { ok: false as const, error: "Pick an outlet." };
  const pickup = pickupParty(b, location);
  if (!pickup.ok) return pickup;
  if (!isInIndia(input.drop)) return { ok: false as const, error: "That map pin isn't in India. Check the customer's location." };
  const km = distanceKm(pickup.party, input.drop);
  if (km > MAX_DELIVERY_KM) return { ok: false as const, error: `The address is ${km.toFixed(1)} km away. Delivery goes up to ${MAX_DELIVERY_KM} km.` };
  const itemsPaise = Math.round(input.itemsRupees * 100);
  // Rule 1 first, so a small order never costs a partner call.
  const pre = priceOrder(b, itemsPaise, 0);
  if (!pre.ok) return pre;
  const q = await businessProvider(b).quote({ pickup: pickup.party, drop: { name: "Customer", phone: pickup.party.phone, address: "", ...input.drop } });
  if (!q.ok) return q;
  const price = priceOrder(b, itemsPaise, q.feePaise);
  if (!price.ok) return price;
  return { ...price, ok: true as const, quotedPaise: q.feePaise, etaMinutes: q.etaMinutes, km: Number(km.toFixed(1)), location, pickup: pickup.party };
}

// ── Create ──────────────────────────────────────────────────────────────
export type CreateInput = QuoteInput & {
  phone: string; name?: string | null; items: string; address: string; pincode?: string | null; notes?: string | null;
  source?: "DASHBOARD" | "API"; externalId?: string | null;
};

async function nextNo(businessId: string) {
  const last = await prisma.deliveryOrder.findFirst({ where: { businessId }, orderBy: { no: "desc" }, select: { no: true } });
  return (last?.no ?? 0) + 1;
}

export async function createDeliveryOrder(b: Business, input: CreateInput, by: string): Promise<Result<{ order: DeliveryOrder; sent: string }>> {
  if (!deliveryAllowed(b)) return { ok: false, error: "Loopdesk Delivery isn't switched on for this account." };
  if (!b.deliveryEnabled) return { ok: false, error: "Delivery is off. Switch it on in Delivery → Settings." };
  if (input.externalId) {
    const dup = await prisma.deliveryOrder.findUnique({ where: { businessId_externalId: { businessId: b.id, externalId: input.externalId } } });
    if (dup) return { ok: true, order: dup, sent: "duplicate" };
  }
  const q = await quoteDelivery(b, input);
  if (!q.ok) return q;
  const customer = await upsertCustomer(b, q.location, input.phone, input.name?.trim() || null);

  let order: DeliveryOrder | null = null;
  for (let attempt = 0; attempt < 3 && !order; attempt++) {
    try {
      order = await prisma.deliveryOrder.create({
        data: {
          businessId: b.id, locationId: q.location.id, customerId: customer.id, no: await nextNo(b.id),
          customerName: input.name?.trim() || customer.name, customerPhone: customer.phone,
          items: input.items.trim().slice(0, 1000), itemsPaise: q.itemsPaise, feePaise: q.feePaise, quotedPaise: q.quotedPaise,
          totalPaise: q.totalPaise, etaMinutes: q.etaMinutes,
          dropAddress: input.address.trim().slice(0, 500), dropLat: input.drop.lat, dropLng: input.drop.lng, dropPincode: input.pincode?.trim() || null,
          notes: input.notes?.trim().slice(0, 300) || null,
          payMode: hasPaymentLinks(b) ? "LINK" : "MANUAL",
          source: input.source ?? "DASHBOARD", externalId: input.externalId ?? null,
          events: { create: { status: "AWAITING_PAYMENT", note: `Order made (${by}). ${fmtRupees(q.itemsPaise)} + delivery ${q.free ? "free" : fmtRupees(q.feePaise)}.` } },
        },
      });
    } catch (err) {
      // Two orders at once took the same number: try the next one.
      const e = err as { code?: string; meta?: { target?: unknown } };
      const numberTaken = e.code === "P2002" && /\bno\b/.test(String(e.meta?.target ?? ""));
      if (!numberTaken || attempt === 2) throw err;
    }
  }
  if (!order) return { ok: false, error: "Couldn't save the order. Try again." };

  const sent = await sendPaymentRequest(b, q.location, customer, order);
  return { ok: true, order: (await prisma.deliveryOrder.findUnique({ where: { id: order.id } })) ?? order, sent };
}

/** Sends the customer the payment link (or UPI ID). Returns what happened, in plain words. */
export async function sendPaymentRequest(b: Business, location: Location, customer: Customer, order: DeliveryOrder): Promise<string> {
  let payWith: string | null = null;
  if (order.payMode === "LINK") {
    const link = order.payLinkUrl
      ? { ok: true as const, id: order.payLinkId!, url: order.payLinkUrl }
      : await createPaymentLink(b, { id: order.id, no: order.no, totalPaise: order.totalPaise, customerName: order.customerName, customerPhone: order.customerPhone });
    if (!link.ok) {
      await addEvent(order.id, order.status, `Payment link failed: ${link.error}`);
      await logEvent({ businessId: b.id, source: "DELIVERY", level: "ERROR", message: "Delivery payment link failed", meta: { orderId: order.id, error: link.error } });
      return `Payment link couldn't be made (${link.error}). Collect payment yourself and press "Payment received".`;
    }
    if (!order.payLinkId) await prisma.deliveryOrder.update({ where: { id: order.id }, data: { payLinkId: link.id, payLinkUrl: link.url } });
    payWith = link.url;
  } else if (b.payUpiId) {
    payWith = `UPI ID ${b.payUpiId}`;
  }
  if (!payWith) return "No payment link or UPI ID is set. Collect payment yourself and press \"Payment received\".";

  const total = `Rs ${(order.totalPaise / 100).toLocaleString("en-IN")} (${order.feePaise ? `food Rs ${(order.itemsPaise / 100).toLocaleString("en-IN")} + delivery Rs ${(order.feePaise / 100).toLocaleString("en-IN")}` : "free delivery"})`;
  const r = await messageCustomer(b, location, customer, order, "delivery_payment", (lang, first) => [first, b.name, String(order.no), total, payWith!]);
  await addEvent(order.id, order.status, r);
  return r;
}

// ── Messages ────────────────────────────────────────────────────────────
const shortLang = (l: WaLang): Lang => (l === "en" ? "en" : "hinglish");

async function messageCustomer(
  b: Business, location: Location, customer: Customer, order: Pick<DeliveryOrder, "id">,
  key: WaTemplateKey, params: (lang: WaLang, firstName: string) => string[],
): Promise<string> {
  const lang = resolveLang(key, await businessLanguage(b));
  const first = (customer.name ?? "").trim().split(/\s+/)[0] || (lang === "en" ? "there" : "ji");
  const values = params(lang, first);
  const r = await sendCustomerWhatsApp({ business: b, location, customer, purpose: "DELIVERY", templateKey: key, params: values, text: renderTemplate(key, lang, values) }).catch((err) => ({ ok: false as const, status: "FAILED", error: String(err) }));
  if (!r) return "WhatsApp isn't connected for this outlet, so the customer wasn't messaged.";
  if (r.ok) return "Customer messaged on WhatsApp.";
  await logEvent({ businessId: b.id, source: "DELIVERY", level: "WARN", message: "Delivery WhatsApp to customer failed", meta: { orderId: order.id, key, error: "error" in r ? r.error : r.status } });
  return `WhatsApp to the customer failed (${"error" in r && r.error ? r.error : r.status}).`;
}

async function alertOwner(b: Business, order: DeliveryOrder, what: string) {
  const full = await prisma.business.findUniqueOrThrow({ where: { id: b.id }, include: { locations: true } });
  const to = ownerPhoneFor(await getSettings(full), full);
  const loc = full.locations.find((l) => l.id === order.locationId) ?? full.locations[0];
  if (!to || !ownerWhatsAppSender(loc, full)) return false;
  return sendOwnerWhatsApp(full, loc, to, { templateKey: "owner_delivery_alert", params: [full.name, String(order.no), what] }).catch(() => false);
}

async function addEvent(orderId: string, status: string, note?: string | null) {
  await prisma.deliveryEvent.create({ data: { orderId, status, note: note?.slice(0, 500) ?? null } });
}

async function context(order: DeliveryOrder) {
  const [business, location, customer] = await Promise.all([
    prisma.business.findUniqueOrThrow({ where: { id: order.businessId } }),
    prisma.location.findUniqueOrThrow({ where: { id: order.locationId } }),
    prisma.customer.findUniqueOrThrow({ where: { id: order.customerId } }),
  ]);
  return { business, location, customer };
}

/** Moves the order and tells the customer. Ignores moves the rules don't allow (late or repeated webhooks). */
export async function moveOrder(order: DeliveryOrder, to: DeliveryStatus, extra: Partial<DeliveryOrder> & { note?: string | null } = {}): Promise<DeliveryOrder> {
  const { note, ...data } = extra;
  const moving = to !== order.status;
  if (moving && !canMove(order.status, to)) return order;
  const updated = await prisma.deliveryOrder.update({
    where: { id: order.id },
    data: { ...data, status: to, ...(to === "DELIVERED" ? { deliveredAt: new Date() } : {}) },
  });
  if (!moving) {
    // Same status, new rider details (Porter re-assigned): keep, don't re-message.
    return updated;
  }
  const { business, location, customer } = await context(updated);
  let sent: string | null = null;
  const lang = shortLang(resolveLang("delivery_update", await businessLanguage(business)));
  const line = customerUpdateLine(to, updated, lang);
  if (line) sent = await messageCustomer(business, location, customer, updated, "delivery_update", (_l, first) => [first, business.name, String(updated.no), line]);
  await addEvent(updated.id, to, [note, sent].filter(Boolean).join(" ") || null);
  if (to === "FAILED") await alertOwner(business, updated, `${note ?? "The rider booking failed."} The customer has paid ${fmtRupees(updated.totalPaise)}.`);
  return updated;
}

// ── Payment ─────────────────────────────────────────────────────────────
export async function markPaid(order: DeliveryOrder, by: string, how: string): Promise<Result<{ order: DeliveryOrder }>> {
  if (order.paidAt) return { ok: true, order };
  if (order.status !== "AWAITING_PAYMENT") return { ok: false, error: "This order isn't waiting for payment." };
  let updated = await moveOrder(order, "PAID", { paidAt: new Date(), paidMarkedBy: by, note: how });
  const business = await prisma.business.findUniqueOrThrow({ where: { id: order.businessId } });
  if (business.deliveryAutoBook) {
    const r = await bookRider(updated);
    if (r.ok) updated = r.order;
  }
  return { ok: true, order: updated };
}

/** "Check payment": asks Razorpay when the webhook didn't come. */
export async function checkPayment(order: DeliveryOrder): Promise<Result<{ order: DeliveryOrder; paid: boolean }>> {
  if (order.paidAt) return { ok: true, order, paid: true };
  if (order.payMode !== "LINK" || !order.payLinkId) return { ok: false, error: "This order has no payment link. Press \"Payment received\" once you see the payment." };
  const business = await prisma.business.findUniqueOrThrow({ where: { id: order.businessId } });
  const paid = await paymentLinkPaid(business, order.payLinkId);
  if (paid == null) return { ok: false, error: "Couldn't reach Razorpay. Try again in a minute." };
  if (!paid) return { ok: true, order, paid: false };
  const r = await markPaid(order, "razorpay", "Paid online (checked with Razorpay).");
  return r.ok ? { ok: true, order: r.order, paid: true } : r;
}

// ── Rider ───────────────────────────────────────────────────────────────
export async function bookRider(order: DeliveryOrder): Promise<Result<{ order: DeliveryOrder }>> {
  const gate = canBookRider(order);
  if (!gate.ok) return gate;
  const { business, location } = await context(order);
  const pickup = pickupParty(business, location);
  if (!pickup.ok) return pickup;
  const provider = businessProvider(business);
  if (!provider.configured()) return { ok: false, error: "The delivery partner's account isn't set up (Delivery → Settings)." };

  const r = await provider.book({
    requestId: randomUUID(), orderNo: order.no, items: order.items, notes: order.notes, valuePaise: order.itemsPaise,
    pickup: pickup.party, drop: dropParty(order, location.pickupCity, location.pickupState),
  });
  if (!r.ok) {
    const note = r.uncertain
      ? `${r.error} The partner may still have booked it — check their app before booking again.`
      : r.error;
    if (order.status === "FAILED") {
      await prisma.deliveryOrder.update({ where: { id: order.id }, data: { failReason: note } });
      await addEvent(order.id, "FAILED", note);
    } else {
      await moveOrder(order, "FAILED", { failReason: note, provider: provider.id, note });
    }
    await logEvent({ businessId: business.id, source: "DELIVERY", level: "ERROR", message: "Rider booking failed", meta: { orderId: order.id, provider: provider.id, error: r.error } });
    return { ok: false, error: note };
  }
  const updated = await moveOrder(order, "SEARCHING_RIDER", {
    provider: provider.id, providerOrderId: r.providerOrderId, trackingUrl: r.trackingUrl ?? null, bookedAt: new Date(), failReason: null,
    quotedPaise: r.feePaise ?? order.quotedPaise,
    note: `Rider requested from ${provider.id === "MOCK" ? "the test partner" : provider.id === "PORTER" ? "Porter" : "Shiprocket Quick"}${r.feePaise ? ` (${fmtRupees(r.feePaise)})` : ""}.`,
  });
  return { ok: true, order: updated };
}

/** A partner's status (webhook or tracking call) applied to its order. */
export async function applyRiderUpdate(provider: string, u: RiderUpdate): Promise<DeliveryOrder | null> {
  const order = await prisma.deliveryOrder.findUnique({ where: { provider_providerOrderId: { provider, providerOrderId: u.providerOrderId } } });
  if (!order || isFinal(order.status)) return order;
  const details: Partial<DeliveryOrder> = {};
  if (u.riderName) details.riderName = u.riderName;
  if (u.riderPhone) details.riderPhone = u.riderPhone;
  if (u.trackingUrl) details.trackingUrl = u.trackingUrl;
  if (u.status === "FAILED") details.failReason = u.note ?? "The partner cancelled the trip.";
  if (!u.status) {
    return Object.keys(details).length ? prisma.deliveryOrder.update({ where: { id: order.id }, data: details }) : order;
  }
  return moveOrder(order, u.status, { ...details, note: u.note ?? null });
}

/** "Refresh": asks the partner where the rider is. */
export async function refreshOrder(order: DeliveryOrder): Promise<Result<{ order: DeliveryOrder }>> {
  if (!order.provider || !order.providerOrderId) return { ok: false, error: "No rider has been booked for this order." };
  const business = await prisma.business.findUniqueOrThrow({ where: { id: order.businessId } });
  const t = await businessProvider(business, order.provider).track(order.providerOrderId);
  if (!t.ok) return t;
  const updated = await applyRiderUpdate(order.provider, t);
  return { ok: true, order: updated ?? order };
}

/** Test partner only: moves the order one step, like the rider would. */
export async function simulateNextStep(order: DeliveryOrder): Promise<Result<{ order: DeliveryOrder }>> {
  if (order.provider !== "MOCK" || !order.providerOrderId) return { ok: false, error: "Only orders on the test partner can be moved by hand." };
  const next = mockNextStatus(order.status);
  if (!next) return { ok: false, error: "This order has no next step." };
  const updated = await applyRiderUpdate("MOCK", { providerOrderId: order.providerOrderId, status: next, riderName: MOCK_RIDER.name, riderPhone: MOCK_RIDER.phone, note: "Test step." });
  return { ok: true, order: updated ?? order };
}

export async function cancelOrder(order: DeliveryOrder, by: string, reason?: string | null): Promise<Result<{ order: DeliveryOrder; refundNeeded: boolean }>> {
  if (!canCancel(order.status)) return { ok: false, error: order.status === "PICKED_UP" ? "The rider has already picked it up, so it can't be cancelled here." : "This order can't be cancelled now." };
  let partnerNote = "";
  if (order.provider && order.providerOrderId && ["SEARCHING_RIDER", "RIDER_ASSIGNED"].includes(order.status)) {
    const business = await prisma.business.findUniqueOrThrow({ where: { id: order.businessId } });
    const c = await businessProvider(business, order.provider).cancel(order.providerOrderId);
    partnerNote = c.ok ? " Rider booking cancelled with the partner." : ` Couldn't cancel with the partner (${c.error}) — cancel it in their app.`;
  }
  const refundNeeded = !!order.paidAt;
  const updated = await moveOrder(order, "CANCELLED", {
    failReason: reason?.slice(0, 300) || null,
    note: `Cancelled (${by})${reason ? `: ${reason}` : ""}.${partnerNote}${refundNeeded ? " Customer had paid — refund them." : ""}`,
  });
  return { ok: true, order: updated, refundNeeded };
}
