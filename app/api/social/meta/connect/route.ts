import { NextRequest, NextResponse } from "next/server";
import { getCurrentMember } from "@/lib/session";
import { metaLoginConfigured, metaLoginUrl } from "@/lib/social/meta";
import { signConnect, verifyConnect } from "@/lib/social/link-token";

export const dynamic = "force-dynamic";

/**
 * GET /api/social/meta/connect — sends the browser to Facebook Login to pick
 * the Page (and its Instagram) that posts go to. Signed in (owner or manager),
 * or with ?t= from the owner's WhatsApp link.
 */
export async function GET(req: NextRequest) {
  const app = (process.env.APP_URL || req.nextUrl.origin).replace(/\/$/, "");
  if (!metaLoginConfigured()) return NextResponse.redirect(`${app}/dashboard?social=not-configured`);
  const link = await verifyConnect(req.nextUrl.searchParams.get("t"));
  let claim = link;
  if (!claim) {
    const member = await getCurrentMember();
    if (!member) return NextResponse.redirect(`${app}/login`);
    claim = { b: member.business.id, by: `user:${member.user.id}`, ret: "dashboard" };
  }
  return NextResponse.redirect(metaLoginUrl(await signConnect(claim, 20)));
}
