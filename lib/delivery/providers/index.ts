import type { Business } from "@prisma/client";
import { PROVIDERS, type ProviderId } from "@/lib/delivery/rules";
import { mockProvider } from "@/lib/delivery/providers/mock";
import { porterProvider } from "@/lib/delivery/providers/porter";
import { shiprocketProvider } from "@/lib/delivery/providers/shiprocket";
import type { DeliveryProvider, ProviderConfig } from "@/lib/delivery/providers/types";

export const isProvider = (p: unknown): p is ProviderId => typeof p === "string" && (PROVIDERS as readonly string[]).includes(p);

export function providerFor(id: string, cfg: ProviderConfig): DeliveryProvider {
  switch (id) {
    case "PORTER": return porterProvider(cfg);
    case "SHIPROCKET": return shiprocketProvider(cfg);
    default: return mockProvider();
  }
}

/** The partner this business delivers with, using its own account. */
export function businessProvider(
  b: Pick<Business, "deliveryProvider" | "deliveryApiKey" | "deliveryApiUser" | "deliveryAccountPhone" | "deliveryTestMode">,
  id: string = b.deliveryProvider,
): DeliveryProvider {
  return providerFor(id, { apiKey: b.deliveryApiKey, apiUser: b.deliveryApiUser, accountPhone: b.deliveryAccountPhone, testMode: b.deliveryTestMode });
}
