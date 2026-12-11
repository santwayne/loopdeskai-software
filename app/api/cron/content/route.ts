import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { driveAllStudioPosts } from "@/lib/social/posts";
// Registers the "AI post ready → show the owner on WhatsApp" handler.
import "@/lib/owner-assistant/assistant";

// Every 2 minutes: AI photos / videos still being made in AI Video Studio
// move on (the webhook's own background check covers the usual case; this
// covers a server restart), and posts stuck "publishing" after a restart are
// marked failed so they can be published again. Same CRON_SECRET as the others.
async function handle(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const studio = await driveAllStudioPosts();
  const stuck = await prisma.contentPost.updateMany({
    where: { status: "PUBLISHING", updatedAt: { lt: new Date(Date.now() - 20 * 60 * 1000) } },
    data: { status: "FAILED", error: "Publishing was interrupted. Publish again (only the missing channels go)." },
  });
  return NextResponse.json({ studio, unstuck: stuck.count });
}

export const GET = handle;
export const POST = handle;
