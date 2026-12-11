import { sectorDefaults } from "@/lib/sector-profile";
import { runSegmentationForBusiness } from "@/lib/run-segmentation";
import { NextRequest, NextResponse } from "next/server";
import { withoutDeliverySecrets } from "@/lib/delivery/view";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireSuperAdmin } from "@/lib/admin";
import { FRONT_DESK_PLANS, FRONT_DESK_SMS_LIMIT, PLANS, SECTORS, type FrontDeskPlan } from "@/lib/types";
import { provisionBusiness } from "@/lib/hub/provision";

const updateSchema = z.object({
  status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
  // Business type. The Google profile tool writes posts for this type, so
  // a wrong one gave an agency "home maintenance" posts (bug G8).
  sector: z.enum(SECTORS as [string, ...string[]]).optional(),
  plan: z.enum(PLANS as [string, ...string[]]).optional(),
  atRiskAfterDaysOverride: z.number().int().positive().nullable().optional(),
  dormantAfterDaysOverride: z.number().int().positive().nullable().optional(),
  establishedVisitCountOverride: z.number().int().positive().nullable().optional(),
  highSpenderSpendOverride: z.number().int().positive().nullable().optional(),
  // WayneRing AI Front Desk plan + SMS allowance (C$0.05 per SMS over the limit).
  frontDeskPlan: z.enum(FRONT_DESK_PLANS as [string, ...string[]]).nullable().optional(),
  smsMonthlyLimit: z.number().int().min(0).nullable().optional(),
  // Messages per month set by hand (Admin → Clients). Setting either keeps them through plan changes;
  // messageLimitsByAdmin: false hands them back to the plan.
  whatsappMonthlyLimit: z.number().int().min(0).max(10_000_000).nullable().optional(),
  messageLimitsByAdmin: z.boolean().optional(),
  smsOverageRateCad: z.number().min(0).max(1).optional(),
  // Instagram DMs → booking add-on (sold on top of the plan).
  instagramAddon: z.boolean().optional(),
  // Loopdesk Delivery add-on (own delivery with Porter / Shiprocket riders).
  deliveryAddon: z.boolean().optional(),
  // Table QR ordering add-on (diners order from their table's QR).
  tableOrderAddon: z.boolean().optional(),
});

export async function PATCH(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const admin = await requireSuperAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const parsed = updateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const business = await prisma.business.findUnique({ where: { id: params.id } });
  if (!business) {
    return NextResponse.json({ error: "Business not found" }, { status: 404 });
  }

  const data = { ...parsed.data };
  const handSet = data.whatsappMonthlyLimit !== undefined || (data.smsMonthlyLimit !== undefined && !data.frontDeskPlan);
  if (handSet && data.messageLimitsByAdmin === undefined) data.messageLimitsByAdmin = true;
  // Picking a Front Desk plan sets its SMS allowance unless one was given explicitly.
  if (data.frontDeskPlan && data.smsMonthlyLimit === undefined && !business.messageLimitsByAdmin) {
    data.smsMonthlyLimit = FRONT_DESK_SMS_LIMIT[data.frontDeskPlan as FrontDeskPlan];
  }
  // Moving a business to an industry with its own loyalty defaults (photographer:
  // Gold ₹50,000 / VIP ₹1,50,000) sets them, unless the owner already changed them.
  const sectorData = data.sector && data.sector !== business.sector && business.tierGoldSpend === 5000 && business.tierVipSpend === 15000 && business.pointsPer100 === 5
    ? sectorDefaults(data.sector)
    : {};
  const updated = await prisma.business.update({
    where: { id: params.id },
    data: { ...sectorData, ...data },
  });
  if (data.sector && data.sector !== business.sector) await runSegmentationForBusiness(business.id).catch(() => null);
  // Tell the connected tools about the new business type (the GMB tool uses it for posts).
  if (data.sector && data.sector !== business.sector && business.bundleStatus === "ACTIVE") {
    await provisionBusiness(business.id).catch(() => []);
  }

  return NextResponse.json({ business: withoutDeliverySecrets(updated) });
}
