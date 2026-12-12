import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, getOwnerBusiness } from "@/lib/session";
import { BUILT_IN_TOOLS, TOOL_META, bundleLive, type Tool } from "@/lib/hub/plans";
import { businessTools } from "@/lib/hub/catalog-rules";
import { signHubToken, toolUrl } from "@/lib/hub/tokens";

const SLUG: Record<string, Tool> = { regulars: "REGULARS", wayneRing: "WAYNERING", "field-service": "FIELD_SERVICE", gmb: "GMB", video: "VIDEO", korvo: "KORVO", loyvexa: "LOYVEXA", "sehat-saathi": "SEHAT_SAATHI", "wayne-ads": "WAYNE_ADS", "ar-showroom": "AR_SHOWROOM" };

/**
 * One login: GET /api/hub/open/wayneRing?page=calls
 *
 * The owner is already signed in here. We hand their browser a one-time,
 * 60-second token for that tool; the tool's /sso page swaps it for its own
 * session (POST …/hub/sso/exchange) and lands them on the page they asked
 * for. No second password, and the token can't be reused.
 */
export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ tool: string }> }) {
  const params = await paramsPromise;
  const back = (msg: string) => NextResponse.redirect(new URL(`/dashboard?hub=${encodeURIComponent(msg)}`, req.url));
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", req.url));
  const business = await getOwnerBusiness();
  const tool = SLUG[params.tool];
  if (!business || !tool) return back("unknown");

  if (!businessTools(business).includes(tool)) return back("not-in-plan");
  if (!bundleLive(business) || business.status === "SUSPENDED") return back("plan-inactive");
  // Built into Loopdesk (Regulars, Nov 2026): no other app, just the page here.
  if (BUILT_IN_TOOLS.includes(tool)) {
    const pages = TOOL_META[tool].pages ?? {};
    return NextResponse.redirect(new URL(pages[req.nextUrl.searchParams.get("page") ?? "home"] ?? "/dashboard", req.url));
  }
  const account = await prisma.toolAccount.findUnique({ where: { businessId_tool: { businessId: business.id, tool } } });
  if (!account?.externalId || account.status !== "ACTIVE") return back("setting-up");
  const app = toolUrl(tool, "app");
  if (!app) return back("setting-up");

  const pages = TOOL_META[tool].pages ?? {};
  const page = req.nextUrl.searchParams.get("page") ?? "home";
  const next = pages[page] ?? pages.home ?? "/";

  const token = await signHubToken(tool, "sso", business.id, { acct: account.externalId, email: user.email, name: user.name, next }, 60);
  const url = new URL("/sso", app);
  // Fragment, not query: it never reaches server logs or Referer headers.
  url.hash = new URLSearchParams({ token, next }).toString();
  const res = NextResponse.redirect(url);
  res.headers.set("cache-control", "no-store");
  res.headers.set("referrer-policy", "no-referrer");
  return res;
}
