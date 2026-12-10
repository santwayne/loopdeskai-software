import { NextRequest, NextResponse } from "next/server";
import { withoutDeliverySecrets } from "@/lib/delivery/view";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getOwnerBusiness } from "@/lib/session";

const patchSchema = z.object({
  // The name customers see in every message ("<name> aapko offers bhejna chahta hai"), bug 9.
  name: z.string().trim().min(2, "Business name is too short").max(80).optional(),
  defaultChannel: z.enum(["WHATSAPP", "SMS"]).optional(),
  country: z.string().length(2).transform((c) => c.toUpperCase()).optional(),
  autoReviewRequest: z.boolean().optional(),
  // Restaurant Bundle: rating loop + birthday offers (lib/feedback.ts, lib/birthday.ts)
  autoFeedback: z.boolean().optional(),
  autoBirthday: z.boolean().optional(),
  birthdayOfferText: z.string().trim().max(120).nullable().optional(),
  // Loyalty (lib/loyalty.ts)
  loyaltyEnabled: z.boolean().optional(),
  pointsPer100: z.number().int().min(0).max(100).optional(),
  pointValuePaise: z.number().int().min(1).max(10_000).optional(),
  pointsExpiryDays: z.number().int().min(0).max(3650).optional(),
  minRedeemPoints: z.number().int().min(1).max(100_000).optional(),
  tierGoldSpend: z.number().int().min(0).max(10_000_000).optional(),
  tierVipSpend: z.number().int().min(0).max(10_000_000).optional(),
  referralRewardPoints: z.number().int().min(0).max(100_000).optional(),
  monthlyReport: z.boolean().optional(),
  // Brand kit (posters from the WhatsApp assistant, bug list 10 Dec 2026)
  brandPrimary: z.string().trim().regex(/^#?[0-9a-fA-F]{6}$/, "Colour must be like #D32B31").transform((v) => `#${v.replace("#", "").toUpperCase()}`).nullable().optional(),
  brandSecondary: z.string().trim().regex(/^#?[0-9a-fA-F]{6}$/, "Colour must be like #2B2B2B").transform((v) => `#${v.replace("#", "").toUpperCase()}`).nullable().optional(),
  brandLogoMediaId: z.string().trim().max(40).nullable().optional(),
  brandPhone: z.string().trim().max(30).nullable().optional(),
  brandWebsite: z.string().trim().max(120).nullable().optional(),
  brandInstagram: z.string().trim().max(60).transform((v) => v.replace(/^@/, "")).nullable().optional(),
});

// PATCH /api/business — owner-editable messaging settings. Plan and SMS
// limits are set by a super admin (app/api/admin/businesses/[id]).
export async function PATCH(req: NextRequest) {
  const business = await getOwnerBusiness();
  if (!business) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the form.", detail: parsed.error.flatten() }, { status: 400 });
  // The logo must be one of this business's own uploaded images.
  if (parsed.data.brandLogoMediaId) {
    const logo = await prisma.offerMedia.findFirst({ where: { id: parsed.data.brandLogoMediaId, businessId: business.id, kind: "IMAGE" }, select: { id: true } });
    if (!logo) return NextResponse.json({ error: "Upload the logo again (PNG or JPG)." }, { status: 400 });
  }
  const updated = await prisma.business.update({ where: { id: business.id }, data: parsed.data });
  return NextResponse.json({ business: withoutDeliverySecrets(updated) });
}

// WhatsApp connection fields used to live directly on Business; they moved
// to Location (a business can have multiple, each with its own WhatsApp
// number) — see app/api/locations/route.ts and app/api/locations/[id]/route.ts.
export async function GET() {
  const business = await getOwnerBusiness();
  if (!business) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ business: withoutDeliverySecrets(business) });
}
