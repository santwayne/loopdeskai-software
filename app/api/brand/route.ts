import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentMember } from "@/lib/session";
import { latLngFromMapsUrl } from "@/lib/social/channels";

const hex = (msg: string) => z.string().trim().regex(/^#?[0-9a-fA-F]{6}$/, msg).transform((v) => `#${v.replace("#", "").toUpperCase()}`).nullable().optional();
const text = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable().optional();

const schema = z.object({
  brandLogoMediaId: z.string().trim().max(40).nullable().optional(),
  brandPrimary: hex("Colour must be like #D32B31"),
  brandSecondary: hex("Colour must be like #2B2B2B"),
  brandPhone: text(30),
  brandWebsite: text(120).transform((v) => (v ? v.replace(/^https?:\/\//i, "").replace(/\/$/, "") : v)),
  brandInstagram: text(60).transform((v) => (v ? v.replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/\/.*$/, "") : v)),
  brandAddress: text(200),
  brandTagline: text(120),
  brandMapsUrl: text(500),
  /** Owner only: a manager's post waits for the owner's Haan. */
  managerPostsNeedOwner: z.boolean().optional(),
});

/**
 * PATCH /api/brand — the branding every post carries (logo, colours, phone,
 * website, Instagram, address, tagline, Google Maps pin). Owner AND managers:
 * the dashboard home's "Brand & connections" card. The owner can also set
 * these on WhatsApp ("address: …").
 */
export async function PATCH(req: NextRequest) {
  const member = await getCurrentMember();
  if (!member) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the form." }, { status: 400 });
  const { managerPostsNeedOwner, brandMapsUrl, ...rest } = parsed.data;
  if (managerPostsNeedOwner !== undefined && !member.isOwner) return NextResponse.json({ error: "Only the owner can change who approves posts." }, { status: 403 });
  if (rest.brandLogoMediaId) {
    const logo = await prisma.offerMedia.findFirst({ where: { id: rest.brandLogoMediaId, businessId: member.business.id, kind: "IMAGE" }, select: { id: true } });
    if (!logo) return NextResponse.json({ error: "Upload the logo again (PNG or JPG)." }, { status: 400 });
  }
  const pin = brandMapsUrl === undefined ? undefined : latLngFromMapsUrl(brandMapsUrl);
  const updated = await prisma.business.update({
    where: { id: member.business.id },
    data: {
      ...rest,
      ...(managerPostsNeedOwner !== undefined ? { managerPostsNeedOwner } : {}),
      ...(brandMapsUrl !== undefined ? { brandMapsUrl, brandLat: pin?.lat ?? null, brandLng: pin?.lng ?? null } : {}),
    },
    select: { brandLat: true, brandLng: true },
  });
  return NextResponse.json({ ok: true, pin: updated.brandLat != null, pinMissing: !!brandMapsUrl && !pin });
}
