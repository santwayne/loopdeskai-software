import { signHubToken, toolSecret, toolUrl } from "@/lib/hub/tokens";

/**
 * Loopdesk → Wayne Ads Manager (santwayne/Wayneesolutions-wayne-ads-manager,
 * backend/src/hub/routes.js). Same hub secret as provisioning (HUB_SECRET_WAYNE_ADS).
 *
 *   POST {WAYNE_ADS_API_URL}/api/hub/ads/from-post   purpose "ads-from-post"
 *        { ownerPhone, text, headline, offer, imageUrl, videoUrl, dailyBudget, area, location } → { ok, draftId, asked }
 *        area / location (Dec 2026): the area the owner named ("Model Town") or the
 *        business's own pin, so Ads Manager doesn't ask for the location again.
 *        Ads Manager then chats with the owner itself (through our number):
 *        lead type, location pin, preview, "Haan" to launch.
 *   GET  {WAYNE_ADS_API_URL}/api/hub/ads/summary?days=7  purpose "ads-summary"
 *        → { days, spend, leads, cpl, won, activeCampaigns, currency }
 */
export const adsConnected = () => !!(toolUrl("WAYNE_ADS", "api") && toolSecret("WAYNE_ADS"));

export class AdsError extends Error {
  constructor(message: string, public code: string | null = null) { super(message); }
}

async function adsCall<T>(businessId: string, purpose: "ads-from-post" | "ads-summary", path: string, body?: unknown): Promise<T> {
  const api = toolUrl("WAYNE_ADS", "api");
  if (!api || !toolSecret("WAYNE_ADS")) throw new AdsError("Ads Manager is not connected on this server (WAYNE_ADS_API_URL / HUB_SECRET_WAYNE_ADS).", "NOT_CONNECTED");
  const token = await signHubToken("WAYNE_ADS", purpose, businessId);
  const res = await fetch(`${api}${path}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25000),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!res.ok) throw new AdsError(data.error || `Ads Manager HTTP ${res.status}`, data.code ?? null);
  return data;
}

export type AdsSummary = { days: number; spend: number; leads: number; cpl: number | null; won: number; activeCampaigns: number; currency: string };

export const adsSummary = (businessId: string, days = 7) => adsCall<AdsSummary>(businessId, "ads-summary", `/api/hub/ads/summary?days=${days}`);

export const adFromPost = (businessId: string, p: {
  ownerPhone: string; text: string; headline?: string | null; offer?: string | null; imageUrl?: string | null; videoUrl?: string | null; dailyBudget?: number | null;
  area?: string | null; location?: { lat: number; lng: number; label?: string | null } | null;
}) =>
  adsCall<{ ok: boolean; draftId: string; asked: string | null }>(businessId, "ads-from-post", "/api/hub/ads/from-post", p);
