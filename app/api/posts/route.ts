import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentMember } from "@/lib/session";
import { CHANNELS, channelList, pickChannels } from "@/lib/social/channels";
import { loadBiz, posterJpgUrl, socialSetup, startStudioPost } from "@/lib/social/posts";
import { draftPosterPost } from "@/lib/owner-assistant/assistant";

const schema = z.object({
  mediaKind: z.enum(["POSTER", "AI_PHOTO", "AI_VIDEO"]),
  brief: z.string().trim().min(3, "Write what the post is about").max(3000),
  photoIds: z.array(z.string().max(40)).max(10).default([]),
  videoMediaId: z.string().max(40).nullable().optional(),
  channels: z.array(z.enum(CHANNELS)).max(3).optional(),
  offer: z.boolean().optional(),
});

/** GET /api/posts — this business's posts, newest first (owner and managers). */
export async function GET() {
  const member = await getCurrentMember();
  if (!member) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const posts = await prisma.contentPost.findMany({ where: { businessId: member.business.id }, orderBy: { createdAt: "desc" }, take: 50 });
  return NextResponse.json({ posts });
}

/**
 * POST /api/posts — a manager (or the owner) makes a post on the desk: a
 * poster (ready in a minute) or an AI photo / video (AI Video Studio, a few
 * minutes). Nothing is published until Publish (or the owner's Haan).
 */
export async function POST(req: NextRequest) {
  const member = await getCurrentMember();
  if (!member) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the form." }, { status: 400 });
  const d = parsed.data;
  const business = await loadBiz(member.business.id);
  const { conns, studio } = await socialSetup(business);
  const channels = pickChannels(conns.channels, { only: d.channels ?? null, not: [] });
  const offer = d.offer ?? /\b(offer|discount|off)\b|%/i.test(d.brief);
  if (d.mediaKind !== "POSTER") {
    if (!studio) return NextResponse.json({ error: "AI Video Studio isn't in this plan or isn't set up yet. Make a poster instead." }, { status: 400 });
    try {
      const post = await startStudioPost({ business, kind: d.mediaKind, brief: d.brief, photoIds: d.photoIds, videoMediaId: d.videoMediaId ?? null, channels, source: "DESK", createdById: member.user.id });
      return NextResponse.json({ post });
    } catch (err) {
      return NextResponse.json({ error: `AI Video Studio: ${err instanceof Error ? err.message : String(err)}` }, { status: 502 });
    }
  }
  const draft = await draftPosterPost(business, { brief: d.brief, poster: true, offer, toGoogle: channels.includes("GOOGLE"), photoIds: d.photoIds });
  const mediaUrl = draft.posterId ? posterJpgUrl(draft.posterId) : null;
  const post = await prisma.contentPost.create({
    data: {
      businessId: business.id, source: "DESK", createdById: member.user.id, brief: d.brief, mediaKind: "POSTER", posterId: draft.posterId,
      mediaUrl, thumbUrl: mediaUrl, title: draft.title, body: draft.body, postType: draft.postType, ctaUrl: business.locations[0]?.bookingUrl ?? null,
      channels: channelList(channels), status: "READY",
    },
  });
  return NextResponse.json({ post, lowRes: draft.lowRes });
}
