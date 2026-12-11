import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { logEvent } from "@/lib/logger";
import { businessProvider, isProvider } from "@/lib/delivery/providers";
import { applyRiderUpdate } from "@/lib/delivery/service";

/**
 * POST /api/webhook/delivery/<provider>/<token> — rider status from Porter /
 * Shiprocket Quick. The token is the business's secret from Delivery →
 * Settings, so a status can only touch that business's orders. Always 200
 * for anything we understood or chose to skip, so the partner keeps sending.
 */
export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ provider: string; token: string }> }) {
  const params = await paramsPromise;
  const provider = params.provider.toUpperCase();
  if (!isProvider(provider) || provider === "MOCK") return NextResponse.json({ error: "Unknown provider" }, { status: 404 });
  if (!/^dlv_[a-f0-9]{36}$/.test(params.token)) return NextResponse.json({ error: "Invalid token" }, { status: 401 });
  const business = await prisma.business.findUnique({ where: { deliveryWebhookToken: params.token } });
  if (!business) return NextResponse.json({ error: "Invalid token" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const update = businessProvider(business, provider).parseWebhook(body);
  if (!update) {
    await logEvent({ businessId: business.id, source: "DELIVERY", level: "WARN", message: `Delivery webhook not understood (${provider})`, meta: { body: JSON.stringify(body)?.slice(0, 1000) } });
    return NextResponse.json({ ok: true, skipped: "not understood" });
  }
  const order = await prisma.deliveryOrder.findUnique({ where: { provider_providerOrderId: { provider, providerOrderId: update.providerOrderId } } });
  if (!order || order.businessId !== business.id) return NextResponse.json({ ok: true, skipped: "unknown order" });
  const updated = await applyRiderUpdate(provider, update);
  return NextResponse.json({ ok: true, status: updated?.status ?? null });
}
