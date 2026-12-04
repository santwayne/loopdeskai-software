import { distanceKm, MAX_DELIVERY_KM } from "@/lib/delivery/rules";
import type { DeliveryStatus } from "@/lib/delivery/rules";
import { obj, str, type DeliveryProvider } from "@/lib/delivery/providers/types";

/**
 * Test partner: books no real rider and costs nothing. Prices like a city
 * 2-wheeler (₹30 + ₹8 per km), so demos and tests show believable numbers.
 * Staff move the order along with "Next step (test)" on the Delivery page.
 * Switch the business to Porter / Shiprocket Quick when its account is ready.
 */
export const MOCK_RIDER = { name: "Test Rider", phone: "910000000000" };

export function mockFeePaise(km: number) {
  return (30 + Math.ceil(km * 8)) * 100;
}

/** The order of steps "Next step (test)" walks through. */
export const MOCK_STEPS: DeliveryStatus[] = ["SEARCHING_RIDER", "RIDER_ASSIGNED", "PICKED_UP", "DELIVERED"];

export function mockNextStatus(current: string): DeliveryStatus | null {
  const i = MOCK_STEPS.indexOf(current as DeliveryStatus);
  return i >= 0 && i < MOCK_STEPS.length - 1 ? MOCK_STEPS[i + 1] : null;
}

export function mockProvider(): DeliveryProvider {
  return {
    id: "MOCK",
    configured: () => true,
    async quote({ pickup, drop }) {
      const km = distanceKm(pickup, drop);
      if (km > MAX_DELIVERY_KM) return { ok: false, error: `This address is ${km.toFixed(1)} km away. Delivery goes up to ${MAX_DELIVERY_KM} km.` };
      return { ok: true, feePaise: mockFeePaise(km), etaMinutes: Math.round(15 + km * 4), vehicle: "2 Wheeler (test)" };
    },
    async book(req) {
      return { ok: true, providerOrderId: `mock_${req.requestId}`, trackingUrl: null, feePaise: mockFeePaise(distanceKm(req.pickup, req.drop)) };
    },
    async track(id) {
      return { ok: true, providerOrderId: id, status: null };
    },
    async cancel() {
      return { ok: true };
    },
    parseWebhook(body) {
      const b = obj(body);
      const id = str(b.order_id);
      const status = str(b.status) as DeliveryStatus;
      if (!id || !MOCK_STEPS.includes(status)) return null;
      return { providerOrderId: id, status, riderName: MOCK_RIDER.name, riderPhone: MOCK_RIDER.phone };
    },
  };
}
