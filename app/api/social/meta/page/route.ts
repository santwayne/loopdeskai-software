import { NextRequest, NextResponse } from "next/server";
import { listPages } from "@/lib/social/meta";
import { openUserToken } from "@/lib/social/link-token";
import { saveMetaPage } from "@/lib/social/save";

export const dynamic = "force-dynamic";

/** POST /api/social/meta/page (form: s, pageId) — the Page picked on /connect/meta. */
export async function POST(req: NextRequest) {
  const app = (process.env.APP_URL || req.nextUrl.origin).replace(/\/$/, "");
  const form = await req.formData();
  const sealed = await openUserToken(String(form.get("s") ?? ""));
  if (!sealed) return NextResponse.redirect(`${app}/connect/meta?error=expired`, 303);
  const page = (await listPages(sealed.t).catch(() => [])).find((p) => p.id === String(form.get("pageId") ?? ""));
  if (!page) return NextResponse.redirect(`${app}/connect/meta?error=failed`, 303);
  await saveMetaPage(sealed.b, page, sealed.by);
  return NextResponse.redirect(sealed.ret === "whatsapp" ? `${app}/connect/meta?done=1` : `${app}/dashboard?social=done#connections`, 303);
}
