import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentMember } from "@/lib/session";
import { CHANNELS, channelList, cleanHashtags, parseChannelList, pickChannels } from "@/lib/social/channels";
import { loadBiz, posterJpgUrl, publishInBackground, remakeStudioPost, socialSetup } from "@/lib/social/posts";
import { askOwnerAboutPost, draftPosterPost, startAdForPost } from "@/lib/owner-assistant/assistant";
import { parsePhotoIds } from "@/lib/owner-assistant/poster";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), title: z.string().max(90).optional(), body: z.string().max(2200).optional(), hashtags: z.string().max(600).optional(), channels: z.array(z.enum(CHANNELS)).max(3).optional() }),
  z.object({ action: z.literal("publish"), channels: z.array(z.enum(CHANNELS)).max(3).optional() }),
  z.object({ action: z.literal("ask_owner") }),
  z.object({ action: z.literal("remake"), note: z.string().trim().min(2).max(1500) }),
  z.object({ action: z.literal("reject") }),
  z.object({ action: z.literal("ad"), dailyBudget: z.number().int().min(50).max(1_000_000).nullable().optional(), area: z.string().trim().max(60).nullable().optional() }),
]);

/**
 * PATCH /api/posts/:id — the desk's buttons: Save (caption, hashtags,
 * channels), Publish, Send to owner (WhatsApp Haan), Remake (AI: the Studio
 * redoes it with the note; poster: new poster), Reject, Run an ad.
 * Owner and managers; when the owner switched on "managers' posts wait for my
 * OK", a manager's Publish becomes Send to owner.
 */
export async function PATCH(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const member = await getCurrentMember();
  if (!member) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const post = await prisma.contentPost.findFirst({ where: { id: params.id, businessId: member.business.id } });
  if (!post) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the form." }, { status: 400 });
  const a = parsed.data;
  const business = await loadBiz(member.business.id);
  const { conns } = await socialSetup(business);
  const by = `user:${member.user.id}`;

  if (a.action === "save") {
    const updated = await prisma.contentPost.update({
      where: { id: post.id },
      data: {
        ...(a.title !== undefined ? { title: a.title.trim() } : {}), ...(a.body !== undefined ? { body: a.body.trim() } : {}),
        ...(a.hashtags !== undefined ? { hashtags: cleanHashtags(a.hashtags).join(" ") } : {}),
        ...(a.channels ? { channels: channelList(a.channels) } : {}),
      },
    });
    return NextResponse.json({ post: updated });
  }
  if (a.action === "publish") {
    if (business.managerPostsNeedOwner && !member.isOwner) return NextResponse.json({ error: "The owner approves posts on WhatsApp. Use Send to owner." }, { status: 403 });
    if (post.status === "MAKING") return NextResponse.json({ error: "Still being made. Wait for it to be ready." }, { status: 409 });
    if (post.status === "PUBLISHED") return NextResponse.json({ error: "Already published." }, { status: 409 });
    if (!["READY", "PARTIAL", "FAILED"].includes(post.status)) return NextResponse.json({ error: post.status === "REJECTED" ? "This post was rejected." : "It's being published right now." }, { status: 409 });
    const channels = pickChannels(conns.channels, { only: a.channels ?? parseChannelList(post.channels), not: [] });
    if (!channels.length) return NextResponse.json({ error: "Pick at least one connected channel (Google, Facebook or Instagram)." }, { status: 400 });
    if (channels.includes("INSTAGRAM") && !post.mediaUrl) return NextResponse.json({ error: "Instagram needs a picture or video." }, { status: 400 });
    await prisma.contentPost.update({ where: { id: post.id }, data: { channels: channelList(channels) } });
    // Mark the owner's WhatsApp ask (if any) as done, so a later "haan" doesn't post it twice.
    if (post.askId) await prisma.ownerAsk.updateMany({ where: { id: post.askId, status: "PENDING" }, data: { status: "DONE", decidedAt: new Date(), result: `Published from the dashboard by ${member.user.name ?? member.user.email}` } });
    publishInBackground(post.id, { by });
    return NextResponse.json({ ok: true, status: "PUBLISHING" });
  }
  if (a.action === "ask_owner") {
    if (post.status === "MAKING") return NextResponse.json({ error: "Still being made. Wait for it to be ready." }, { status: 409 });
    const r = await askOwnerAboutPost(post.id);
    return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 400 });
  }
  if (a.action === "remake") {
    if (post.mediaKind === "AI_PHOTO" || post.mediaKind === "AI_VIDEO") {
      if (post.status === "MAKING" || post.status === "PUBLISHING") return NextResponse.json({ error: "Wait for it to finish first." }, { status: 409 });
      try {
        await remakeStudioPost(post.id, a.note);
      } catch (err) {
        return NextResponse.json({ error: `AI Video Studio: ${err instanceof Error ? err.message : String(err)}` }, { status: 502 });
      }
      return NextResponse.json({ ok: true, status: "MAKING" });
    }
    const poster = post.posterId ? await prisma.poster.findUnique({ where: { id: post.posterId } }) : null;
    const d = await draftPosterPost(business, { brief: post.brief, poster: true, offer: post.postType === "offer", toGoogle: false, photoIds: poster ? parsePhotoIds(poster.photoIds, poster.photoId) : [], change: a.note });
    const mediaUrl = d.posterId ? posterJpgUrl(d.posterId) : null;
    const updated = await prisma.contentPost.update({ where: { id: post.id }, data: { posterId: d.posterId, mediaUrl, thumbUrl: mediaUrl, title: d.title, body: d.body, status: post.status === "PUBLISHED" ? "PUBLISHED" : "READY" } });
    return NextResponse.json({ post: updated });
  }
  if (a.action === "reject") {
    const updated = await prisma.contentPost.update({ where: { id: post.id }, data: { status: "REJECTED" } });
    if (post.askId) await prisma.ownerAsk.updateMany({ where: { id: post.askId, status: "PENDING" }, data: { status: "REJECTED", decidedAt: new Date() } });
    return NextResponse.json({ post: updated });
  }
  // ad
  if (!post.mediaUrl) return NextResponse.json({ error: "An ad needs a picture or video." }, { status: 400 });
  const r = await startAdForPost(post.id, { dailyBudget: a.dailyBudget ?? null, area: a.area ?? null });
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 400 });
}
