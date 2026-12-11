import { NextRequest, NextResponse } from "next/server";
import { logEvent } from "@/lib/logger";
import { exchangeCode, listPages } from "@/lib/social/meta";
import { sealUserToken, verifyConnect } from "@/lib/social/link-token";
import { saveMetaPage } from "@/lib/social/save";

export const dynamic = "force-dynamic";

/**
 * GET /api/social/meta/callback — Facebook Login comes back here. One Page →
 * connected straight away; several → the "pick your Page" screen
 * (/connect/meta?s=…, the user token sealed so it never shows in the URL).
 */
export async function GET(req: NextRequest) {
  const app = (process.env.APP_URL || req.nextUrl.origin).replace(/\/$/, "");
  const q = req.nextUrl.searchParams;
  const claim = await verifyConnect(q.get("state"));
  if (!claim) return NextResponse.redirect(`${app}/connect/meta?error=expired`);
  const back = (state: string) => (claim.ret === "whatsapp" ? `${app}/connect/meta?${state}` : `${app}/dashboard?social=${state.replace(/=.*/, "")}#connections`);
  if (q.get("error") || !q.get("code")) return NextResponse.redirect(back("error=denied"));
  try {
    const userToken = await exchangeCode(q.get("code")!);
    const pages = await listPages(userToken);
    if (!pages.length) return NextResponse.redirect(back("error=no-pages"));
    if (pages.length === 1) {
      await saveMetaPage(claim.b, pages[0], claim.by);
      return NextResponse.redirect(back("done=1"));
    }
    return NextResponse.redirect(`${app}/connect/meta?s=${encodeURIComponent(await sealUserToken(claim, userToken))}`);
  } catch (err) {
    await logEvent({ businessId: claim.b, source: "SOCIAL", level: "ERROR", message: "Facebook Login failed", meta: { error: err instanceof Error ? err.message : String(err) } });
    return NextResponse.redirect(back("error=failed"));
  }
}
