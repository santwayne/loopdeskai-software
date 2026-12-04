import { prisma } from "@/lib/prisma";
import { getCurrentMember } from "@/lib/session";
import { DeliveryDesk } from "@/components/delivery-desk";
import { DeliverySettings } from "@/components/delivery-settings";
import { deliveryAllowed } from "@/lib/delivery/service";
import { appUrl, orderView, settingsView } from "@/lib/delivery/view";
import { PROVIDER_LABEL, type ProviderId } from "@/lib/delivery/rules";

export const dynamic = "force-dynamic";

/** Loopdesk Delivery: own delivery with a third-party rider. Prepaid only. */
export default async function DeliveryPage() {
  const member = await getCurrentMember();
  if (!member) return null;
  const { business, isOwner } = member;

  if (!deliveryAllowed(business)) {
    return (
      <div className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">Delivery</h1>
        <p className="max-w-2xl rounded-card border border-gray-200 bg-white p-4 text-sm text-gray-700">
          Loopdesk Delivery lets you deliver your own orders with a Porter / Shiprocket rider, paid online before the rider is booked.
          It&apos;s an add-on — ask your Loopdesk account manager to switch it on.
        </p>
      </div>
    );
  }

  const [orders, locations] = await Promise.all([
    prisma.deliveryOrder.findMany({ where: { businessId: business.id }, orderBy: { createdAt: "desc" }, take: 100, include: { events: { orderBy: { at: "asc" } } } }),
    prisma.location.findMany({ where: { businessId: business.id }, orderBy: { createdAt: "asc" } }),
  ]);
  const names = new Map(locations.map((l) => [l.id, l.name]));
  const missingPin = locations.filter((l) => l.pickupLat == null).map((l) => l.name);
  const provider = business.deliveryProvider as ProviderId;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Delivery</h1>
        <p className="mt-1 max-w-3xl text-sm text-gray-600">
          Take a delivery order, the customer pays on WhatsApp, then book a rider. Prepaid only — no cash on delivery.
          Minimum order ₹{business.deliveryMinOrder}{business.deliveryFreeAbove ? `, free delivery from ₹${business.deliveryFreeAbove}` : ""}. Partner: {PROVIDER_LABEL[provider] ?? provider}{business.deliveryTestMode && provider !== "MOCK" ? " (test server)" : ""}.
        </p>
      </div>

      {!business.deliveryEnabled && (
        <div className="rounded-card border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Delivery is off. {isOwner ? "Fill in the settings below and switch it on." : "Ask the owner to switch it on in Delivery → Settings."}
        </div>
      )}
      {business.deliveryEnabled && missingPin.length > 0 && (
        <div className="rounded-card border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Pickup map pin missing for {missingPin.join(", ")} — orders from {missingPin.length === 1 ? "it" : "them"} can&apos;t be priced until it&apos;s set.
        </div>
      )}
      {provider === "MOCK" && business.deliveryEnabled && (
        <div className="rounded-card border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
          Test partner is on: no real rider is booked. Use &quot;Next step (test)&quot; to walk an order through. Switch to Porter in Settings when the account is ready.
        </div>
      )}

      <DeliveryDesk
        enabled={business.deliveryEnabled}
        outlets={locations.map((l) => ({ id: l.id, name: l.name }))}
        initialOrders={orders.map((o) => orderView(o, names.get(o.locationId)))}
      />

      {isOwner && <DeliverySettings initial={settingsView(business, locations, appUrl())} />}
    </div>
  );
}
