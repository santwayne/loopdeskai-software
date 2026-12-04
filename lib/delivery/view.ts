import type { Business, DeliveryEvent, DeliveryOrder, Location } from "@prisma/client";
import { STATUS_LABEL, type DeliveryStatus } from "@/lib/delivery/rules";
import { hasPaymentLinks } from "@/lib/delivery/payments";

/** What the Delivery page shows for one order (no secrets, money in rupees). */
export function orderView(o: DeliveryOrder & { events?: DeliveryEvent[] }, locationName?: string) {
  return {
    id: o.id, no: o.no, status: o.status, statusLabel: STATUS_LABEL[o.status as DeliveryStatus] ?? o.status,
    customerName: o.customerName, customerPhone: o.customerPhone, items: o.items, notes: o.notes,
    items_rupees: o.itemsPaise / 100, fee_rupees: o.feePaise / 100, total_rupees: o.totalPaise / 100,
    quoted_rupees: o.quotedPaise == null ? null : o.quotedPaise / 100, etaMinutes: o.etaMinutes,
    dropAddress: o.dropAddress, dropLat: o.dropLat, dropLng: o.dropLng, location: locationName ?? null,
    payMode: o.payMode, payLinkUrl: o.payLinkUrl, paid: !!o.paidAt, paidAt: o.paidAt?.toISOString() ?? null,
    provider: o.provider, providerOrderId: o.providerOrderId, trackingUrl: o.trackingUrl,
    riderName: o.riderName, riderPhone: o.riderPhone, failReason: o.failReason,
    createdAt: o.createdAt.toISOString(),
    events: (o.events ?? []).map((e) => ({ status: e.status, note: e.note, at: e.at.toISOString() })),
  };
}
export type OrderView = ReturnType<typeof orderView>;

/** Settings for the owner: secrets only say whether they are set. */
export function settingsView(b: Business, locations: Location[], appUrl: string) {
  return {
    addon: b.deliveryAddon,
    enabled: b.deliveryEnabled,
    minOrder: b.deliveryMinOrder,
    freeAbove: b.deliveryFreeAbove,
    feeMode: b.deliveryFeeMode as "ACTUAL" | "FLAT",
    flatFee: b.deliveryFlatFee,
    autoBook: b.deliveryAutoBook,
    provider: b.deliveryProvider as "MOCK" | "PORTER" | "SHIPROCKET",
    apiKeySet: !!b.deliveryApiKey,
    apiUser: b.deliveryApiUser,
    accountPhone: b.deliveryAccountPhone,
    testMode: b.deliveryTestMode,
    upiId: b.payUpiId,
    razorpayKeyId: b.payRazorpayKeyId,
    razorpaySecretSet: !!b.payRazorpayKeySecret,
    razorpayWebhookSecretSet: !!b.payRazorpayWebhookSecret,
    paymentLinks: hasPaymentLinks(b),
    partnerWebhookUrl: b.deliveryWebhookToken ? `${appUrl}/api/webhook/delivery/${b.deliveryProvider.toLowerCase()}/${b.deliveryWebhookToken}` : null,
    paymentWebhookUrl: b.deliveryWebhookToken ? `${appUrl}/api/webhook/delivery-pay/${b.deliveryWebhookToken}` : null,
    outlets: locations.map((l) => ({
      id: l.id, name: l.name, address: l.address, lat: l.pickupLat, lng: l.pickupLng, pincode: l.pickupPincode,
      city: l.pickupCity, state: l.pickupState, phone: l.pickupPhone ?? l.ownerNotifyPhone,
    })),
  };
}
export type SettingsView = ReturnType<typeof settingsView>;

export function appUrl() {
  return (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || "https://app.loopdeskai.wayneesolutions.com").replace(/\/$/, "");
}

/**
 * A Business without the restaurant's own partner / Razorpay secrets — use it
 * whenever a business object is handed to a browser (client components, JSON).
 */
export function withoutDeliverySecrets<T extends { deliveryApiKey?: unknown; payRazorpayKeySecret?: unknown; payRazorpayWebhookSecret?: unknown; deliveryWebhookToken?: unknown }>(b: T) {
  const { deliveryApiKey: _a, payRazorpayKeySecret: _b, payRazorpayWebhookSecret: _c, deliveryWebhookToken: _d, ...rest } = b;
  return rest;
}
