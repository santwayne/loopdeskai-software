import { NextRequest, NextResponse } from "next/server";
import { expireOwnerAsks, sendNewReviewAsks } from "@/lib/owner-assistant/reviews";
import { driveAllStudioPosts } from "@/lib/social/posts";
import "@/lib/owner-assistant/assistant";

// Every 15 minutes: new Google reviews → the owner on WhatsApp with the AI's
// reply (Haan to post), and asks nobody answered in 48 hours expire.
// Same CRON_SECRET protection as the other crons.
async function handle(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const now = new Date();
  const expired = await expireOwnerAsks(now);
  const reviews = await sendNewReviewAsks(now);
  // Backup for AI posts in the Studio (the /api/cron/content job runs more often).
  const studio = await driveAllStudioPosts().catch(() => ({}));
  return NextResponse.json({ expired, reviews, studio });
}

export const GET = handle;
export const POST = handle;
