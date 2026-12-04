import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "crypto";
import {
  canBookRider, canCancel, canMove, customerUpdateLine, distanceKm, isInIndia, parseLatLng, priceOrder,
} from "../lib/delivery/rules";
import { mockNextStatus, mockProvider, mockFeePaise } from "../lib/delivery/providers/mock";
import {
  parsePorterQuote, parsePorterUpdate, porterBase, porterCreateBody, porterProvider, porterQuoteBody, porterStatus,
} from "../lib/delivery/providers/porter";
import { shiprocketProvider } from "../lib/delivery/providers/shiprocket";
import { splitIndianPhone } from "../lib/delivery/providers/types";
import { paidLinkId, paymentLinkBody, verifyRazorpayWebhook } from "../lib/delivery/payments";
import { WA_TEMPLATE_DEFS, lintBody, renderTemplate } from "../lib/whatsapp-templates";

const S = { deliveryMinOrder: 300, deliveryFreeAbove: 1000 as number | null, deliveryFeeMode: "ACTUAL", deliveryFlatFee: 40 };
const OUTLET = { name: "Tigers Kitchen", phone: "919876543210", address: "Gill Road, Ludhiana", lat: 30.8829, lng: 75.8606, pincode: "141003", city: "Ludhiana", state: "Punjab" };
const HOME = { name: "Simran", phone: "919812345678", address: "H.No 12, Model Town", lat: 30.8890, lng: 75.8430, pincode: "141002" };

// ── Rule 1: minimum order ───────────────────────────────────────────────
test("orders below the minimum can't be delivered", () => {
  const r = priceOrder(S, 25_000, 5_000);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.code, "BELOW_MINIMUM");
  assert.match(!r.ok ? r.error : "", /₹300/);
  assert.equal(priceOrder(S, 30_000, 5_000).ok, true, "exactly the minimum is fine");
});

test("customer pays the partner's quote rounded up to the rupee, free above the limit", () => {
  const r = priceOrder(S, 60_000, 4_250);
  assert.deepEqual(r, { ok: true, itemsPaise: 60_000, feePaise: 4_300, totalPaise: 64_300, free: false });
  const free = priceOrder(S, 100_000, 4_250);
  assert.deepEqual(free, { ok: true, itemsPaise: 100_000, feePaise: 0, totalPaise: 100_000, free: true });
  const never = priceOrder({ ...S, deliveryFreeAbove: null }, 500_000, 4_000);
  assert.equal(never.ok && never.free, false, "no free limit set → never free");
  assert.equal(never.ok && never.feePaise, 4_000);
});

test("flat fee mode ignores the quote; actual mode needs one", () => {
  assert.deepEqual(priceOrder({ ...S, deliveryFeeMode: "FLAT" }, 50_000, null), { ok: true, itemsPaise: 50_000, feePaise: 4_000, totalPaise: 54_000, free: false });
  const r = priceOrder(S, 50_000, null);
  assert.equal(!r.ok && r.code, "NO_QUOTE");
  assert.equal(!priceOrder(S, 0, 100).ok, true);
});

// ── Rule 2: prepaid only ────────────────────────────────────────────────
test("a rider is booked only after payment", () => {
  assert.equal(canBookRider({ status: "AWAITING_PAYMENT", paidAt: null }).ok, false);
  const unpaid = canBookRider({ status: "PAID", paidAt: null });
  assert.equal(unpaid.ok, false);
  assert.match(!unpaid.ok ? unpaid.error : "", /no cash on delivery/i);
  assert.equal(canBookRider({ status: "PAID", paidAt: new Date() }).ok, true);
  assert.equal(canBookRider({ status: "FAILED", paidAt: new Date() }).ok, true, "a failed booking can be retried");
  assert.equal(canBookRider({ status: "SEARCHING_RIDER", paidAt: new Date() }).ok, false, "not twice");
});

test("statuses only move forward; late webhooks can't undo a delivery", () => {
  assert.equal(canMove("AWAITING_PAYMENT", "PAID"), true);
  assert.equal(canMove("AWAITING_PAYMENT", "SEARCHING_RIDER"), false);
  assert.equal(canMove("RIDER_ASSIGNED", "DELIVERED"), true, "partners may skip steps");
  assert.equal(canMove("DELIVERED", "PICKED_UP"), false);
  assert.equal(canMove("CANCELLED", "PAID"), false);
  assert.equal(canCancel("PICKED_UP"), false, "can't cancel once the rider has the food");
  assert.equal(canCancel("RIDER_ASSIGNED"), true);
});

// ── Places ──────────────────────────────────────────────────────────────
test("map pins are read from coordinates and Google Maps links", () => {
  assert.deepEqual(parseLatLng("30.8890, 75.8430"), { lat: 30.889, lng: 75.843 });
  assert.deepEqual(parseLatLng("30.8890 75.8430"), { lat: 30.889, lng: 75.843 });
  assert.deepEqual(parseLatLng("https://www.google.com/maps/place/X/@30.9010,75.8573,17z/data=!3m1"), { lat: 30.901, lng: 75.8573 });
  assert.deepEqual(parseLatLng("https://maps.google.com/?q=30.9010,75.8573"), { lat: 30.901, lng: 75.8573 });
  assert.deepEqual(parseLatLng("https://www.google.com/maps/place/X/data=!4m6!3m5!1s0x0!8m2!3d30.9012!4d75.8571"), { lat: 30.9012, lng: 75.8571 });
  assert.equal(parseLatLng("https://maps.app.goo.gl/abc123"), null, "short links can't be read");
  assert.equal(parseLatLng("near the gurudwara"), null);
  assert.equal(parseLatLng("120, 75"), null);
  assert.equal(isInIndia({ lat: 30.9, lng: 75.8 }), true);
  assert.equal(isInIndia({ lat: 43.6, lng: -79.4 }), false);
  const km = distanceKm(OUTLET, HOME);
  assert.ok(km > 1.5 && km < 2.5, `Gill Road → Model Town ≈ 2 km, got ${km}`);
});

test("the customer's update lines", () => {
  const o = { riderName: "Ramesh", riderPhone: "919876500000", trackingUrl: "https://porter.in/t/1", etaMinutes: 20 };
  assert.equal(customerUpdateLine("PICKED_UP", o, "en"), "Your order is on the way with Ramesh (+919876500000). Track: https://porter.in/t/1");
  assert.equal(customerUpdateLine("RIDER_ASSIGNED", {}, "hinglish"), "Rider aapka order lene aa raha hai.");
  assert.equal(customerUpdateLine("SEARCHING_RIDER", o, "en"), null, "no message while we look for a rider");
  assert.match(customerUpdateLine("CANCELLED", {}, "en") ?? "", /refund/);
});

// ── Test partner ────────────────────────────────────────────────────────
test("test partner prices by distance and walks an order to delivered", async () => {
  const p = mockProvider();
  const q = await p.quote({ pickup: OUTLET, drop: HOME });
  assert.equal(q.ok, true);
  assert.equal(q.ok && q.feePaise, mockFeePaise(distanceKm(OUTLET, HOME)));
  const far = await p.quote({ pickup: OUTLET, drop: { ...HOME, lat: 31.6340, lng: 74.8723 } }); // Amritsar
  assert.equal(far.ok, false);
  const b = await p.book({ pickup: OUTLET, drop: HOME, requestId: "abc", orderNo: 1, items: "x", valuePaise: 1 });
  assert.equal(b.ok && b.providerOrderId, "mock_abc");
  assert.equal(mockNextStatus("SEARCHING_RIDER"), "RIDER_ASSIGNED");
  assert.equal(mockNextStatus("PICKED_UP"), "DELIVERED");
  assert.equal(mockNextStatus("DELIVERED"), null);
});

// ── Porter ──────────────────────────────────────────────────────────────
test("Porter requests carry coordinates, +91 phones and the prepaid note", () => {
  assert.equal(porterBase(true), "https://pfe-apigw-uat.porter.in");
  assert.equal(porterBase(false), "https://pfe-apigw.porter.in");
  assert.deepEqual(splitIndianPhone("919876543210"), { cc: "+91", number: "9876543210" });
  const q = porterQuoteBody(OUTLET, HOME, "9876543210");
  assert.deepEqual(q.customer.mobile, { country_code: "+91", number: "9876543210" });
  assert.equal(q.drop_details.lat, 30.889);
  const c = porterCreateBody({ pickup: OUTLET, drop: HOME, requestId: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed", orderNo: 12, items: "2 paneer tikka", valuePaise: 60_000 });
  assert.equal(c.request_id, "1b9d6bcdbbfd4b2d9b5dab8dfbbd4bed");
  assert.equal(c.drop_details.address.contact_details.phone_number, "+919812345678");
  assert.match(c.additional_comments, /Order #12: 2 paneer tikka/);
  assert.match(c.additional_comments, /PREPAID/);
});

test("Porter quote, statuses and webhooks are read into ours", () => {
  const q = parsePorterQuote({ vehicles: [
    { type: "Truck", fare: { minor_amount: 90_000 }, eta: { value: 30, unit: "minutes" } },
    { type: "2 Wheeler", fare: { minor_amount: 4_800, currency: "INR" }, eta: { value: 12, unit: "minutes" } },
  ] });
  assert.deepEqual(q, { feePaise: 4_800, etaMinutes: 12, vehicle: "2 Wheeler" });
  assert.equal(parsePorterQuote({ vehicles: [] }), null);
  assert.equal(porterStatus("order_accepted").status, "RIDER_ASSIGNED");
  assert.equal(porterStatus("live").status, "PICKED_UP");
  assert.equal(porterStatus("order_end_job").status, "DELIVERED");
  assert.equal(porterStatus("order_cancel").status, "FAILED", "Porter cancelling leaves the paid order to re-book");
  assert.equal(porterStatus("something_new").status, null);
  const u = parsePorterUpdate({ event: "order_start_trip", order_id: "CRN123", tracking_url: "https://porter.in/t/CRN123", partner_info: { name: "Ramesh", mobile: { country_code: "+91", mobile_number: "9876500000" } } });
  assert.deepEqual(u, { providerOrderId: "CRN123", status: "PICKED_UP", note: null, trackingUrl: "https://porter.in/t/CRN123", riderName: "Ramesh", riderPhone: "919876500000" });
  assert.equal(parsePorterUpdate({ hello: 1 }), null);
});

test("Porter adapter calls the right server with the key, and flags uncertain bookings", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  let next: Response = reply(200, { vehicles: [{ type: "2 Wheeler", fare: { minor_amount: 5_000 }, eta: { value: 10, unit: "minutes" } }] });
  const fetchImpl = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return next; }) as unknown as typeof fetch;
  const p = porterProvider({ apiKey: "KEY", accountPhone: "919876543210", testMode: true, fetchImpl });
  assert.equal(p.configured(), true);
  const q = await p.quote({ pickup: OUTLET, drop: HOME });
  assert.equal(q.ok && q.feePaise, 5_000);
  assert.equal(calls[0].url, "https://pfe-apigw-uat.porter.in/v1/get_quote");
  assert.equal((calls[0].init.headers as Record<string, string>)["x-api-key"], "KEY");

  next = reply(200, { request_id: "r", order_id: "CRN9", estimated_fare_details: { currency: "INR", minor_amount: 5_100 } });
  const b = await p.book({ pickup: OUTLET, drop: HOME, requestId: "r", orderNo: 3, items: "x", valuePaise: 1 });
  assert.deepEqual(b, { ok: true, providerOrderId: "CRN9", trackingUrl: null, feePaise: 5_100 });

  next = reply(503, { message: "upstream" });
  const u = await p.book({ pickup: OUTLET, drop: HOME, requestId: "r2", orderNo: 4, items: "x", valuePaise: 1 });
  assert.equal(!u.ok && u.uncertain, true, "a 5xx may have booked — staff must check");
  next = reply(400, { message: "No riders available" });
  const n = await p.book({ pickup: OUTLET, drop: HOME, requestId: "r3", orderNo: 5, items: "x", valuePaise: 1 });
  assert.deepEqual(n, { ok: false, error: "Porter: No riders available", uncertain: false });

  const none = porterProvider({ apiKey: null, testMode: true, fetchImpl });
  assert.equal(none.configured(), false);
  assert.equal((await none.quote({ pickup: OUTLET, drop: HOME })).ok, false);
});

test("Shiprocket Quick says plainly it isn't connected yet", async () => {
  const p = shiprocketProvider({ apiUser: null, apiKey: null, testMode: false });
  assert.equal(p.configured(), false);
  const q = await p.quote({ pickup: OUTLET, drop: HOME });
  assert.equal(q.ok, false);
  const b = await p.book({ pickup: OUTLET, drop: HOME, requestId: "r", orderNo: 1, items: "x", valuePaise: 1 });
  assert.match(!b.ok ? b.error : "", /isn't connected yet/);
});

// ── Payment ─────────────────────────────────────────────────────────────
test("payment links go to the restaurant's Razorpay, signed webhooks only", () => {
  const body = paymentLinkBody({ orderId: "o1", orderNo: 12, amountPaise: 64_300, businessName: "Tigers Kitchen", customerName: null, customerPhone: "919812345678", expiresAt: new Date("2026-12-04T10:00:00Z") });
  assert.equal(body.amount, 64_300);
  assert.equal(body.customer.contact, "+919812345678");
  assert.deepEqual(body.notify, { sms: false, email: false });
  assert.equal(body.reference_id, "o1");
  assert.equal(body.accept_partial, false);

  const raw = JSON.stringify({ event: "payment_link.paid", payload: { payment_link: { entity: { id: "plink_1" } } } });
  const sig = createHmac("sha256", "whsec").update(raw).digest("hex");
  assert.equal(verifyRazorpayWebhook(raw, sig, "whsec"), true);
  assert.equal(verifyRazorpayWebhook(raw, sig, "other"), false);
  assert.equal(verifyRazorpayWebhook(raw, null, "whsec"), false);
  assert.equal(verifyRazorpayWebhook(raw, "zz", "whsec"), false);
  assert.equal(paidLinkId(JSON.parse(raw)), "plink_1");
  assert.equal(paidLinkId({ event: "payment.captured" }), null);
});

// ── WhatsApp ────────────────────────────────────────────────────────────
test("delivery WhatsApp templates follow Meta's rules", () => {
  for (const key of ["delivery_payment", "delivery_update", "owner_delivery_alert"]) {
    const d = WA_TEMPLATE_DEFS.find((t) => t.key === key)!;
    assert.ok(d, key);
    assert.equal(d.category, "UTILITY");
    for (const body of Object.values(d.bodies)) assert.deepEqual(lintBody(body!, d.vars.length), [], key);
  }
  const text = renderTemplate("delivery_payment", "en", ["Simran", "Tigers Kitchen", "12", "Rs 643", "https://rzp.io/l/x"]);
  assert.equal(text, "Hi Simran, thank you for your delivery order with Tigers Kitchen. Order #12, total Rs 643. Please pay here to confirm: https://rzp.io/l/x Your order goes to the kitchen once the payment is done.");
});
