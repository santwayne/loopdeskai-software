import { prisma } from "@/lib/prisma";
import { logEvent } from "@/lib/logger";
import { bundleLive } from "@/lib/hub/plans";
import { businessTools } from "@/lib/hub/catalog-rules";
import { getSettings, localParts, ownerQuietHour, ownerTimezone } from "@/lib/growth/settings";
import { gmb, type GmbReview } from "@/lib/growth/connectors";
import { ownerLang } from "@/lib/owner-assistant/intent";
import type { ReviewAskPayload } from "@/lib/owner-assistant/messages";
import { createAsk, ownerTarget, presentAsk } from "@/lib/owner-assistant/assistant";

/**
 * New Google reviews → the owner, with the AI's reply, the moment we see them
 * (cron every 15 minutes; GMB Manager syncs reviews from Google on its own
 * schedule). The owner says Haan and the reply is posted (assistant.ts).
 * Each review is asked once (OwnerAsk.dedupeKey gmb:<id>); the morning plan
 * skips reviews already asked (lib/growth/planner.ts).
 */
export const REVIEW_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const REVIEWS_PER_RUN = 3;

/** Pure (tested): which reviews to send now. Recent, not yet asked, newest first, a few at a time. */
export function reviewsToAsk(reviews: GmbReview[], asked: Set<string>, now: Date) {
  return reviews
    .filter((r) => !r.reply_text && !asked.has(`gmb:${r.id}`))
    .filter((r) => !r.posted_at || now.getTime() - new Date(r.posted_at).getTime() < REVIEW_MAX_AGE_MS)
    .sort((a, b) => new Date(b.posted_at ?? 0).getTime() - new Date(a.posted_at ?? 0).getTime())
    .slice(0, REVIEWS_PER_RUN);
}

export async function sendNewReviewAsks(now = new Date()) {
  const businesses = await prisma.business.findMany({
    where: { status: "ACTIVE", growthSettings: { gmbLocationId: { not: null } } },
    include: { locations: { orderBy: { createdAt: "asc" } } },
  });
  let asked = 0, failed = 0;
  for (const business of businesses) {
    if (!bundleLive(business) || !businessTools(business).includes("GMB")) continue;
    const s = await getSettings(business);
    if (!gmb.available(s)) continue;
    try {
      const reviews = await gmb.unrepliedReviews(s);
      const done = new Set((await prisma.ownerAsk.findMany({ where: { businessId: business.id, dedupeKey: { in: reviews.map((r) => `gmb:${r.id}`) } }, select: { dedupeKey: true } })).map((a) => a.dedupeKey!));
      const fresh = reviewsToAsk(reviews, done, now);
      if (!fresh.length) continue;
      const to = await ownerTarget(business);
      if (!to) continue;
      // Never at night (bug 10 Dec 2026): the review waits for the next run after 7 am.
      if (ownerQuietHour(localParts(now, ownerTimezone(s, to, business.country)).hour)) continue;
      const lang = ownerLang(business.country, s.messageLanguage);
      for (const r of fresh) {
        const reply = (r.ai_draft_reply || (await gmb.draftReply(s, r.id).catch(() => "")) || "").trim();
        if (!reply) continue;
        const payload: ReviewAskPayload = { reviewId: r.id, reviewer: r.reviewer_name ?? null, stars: r.star_rating ?? null, comment: (r.comment ?? "").slice(0, 600), reply: reply.slice(0, 1000) };
        const { ask, created } = await createAsk(business.id, "REVIEW_REPLY", payload, now, `gmb:${r.id}`);
        if (!created) continue;
        const sent = await presentAsk(business, business.locations[0] ?? null, to, ask, lang, now);
        if (sent) asked++;
        else failed++;
      }
    } catch (err) {
      failed++;
      await logEvent({ businessId: business.id, source: "GROWTH", level: "WARN", message: "Review alerts: GMB check failed", meta: { error: err instanceof Error ? err.message : String(err) } });
    }
  }
  return { asked, failed };
}

/** Asks nobody answered in 48 hours. */
export async function expireOwnerAsks(now = new Date()) {
  const r = await prisma.ownerAsk.updateMany({ where: { status: "PENDING", expiresAt: { lte: now } }, data: { status: "EXPIRED" } });
  return r.count;
}
