import { getCurrentMember } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { loadBiz, parseResults, socialSetup, liveToolsOf } from "@/lib/social/posts";
import { adsConnected } from "@/lib/owner-assistant/ads";
import { parseChannelList } from "@/lib/social/channels";
import { PostsDesk, type DeskPost } from "@/components/posts-desk";

export const dynamic = "force-dynamic";

/**
 * Dashboard → Posts (Dec 2026): the manager's desk for the same flow the
 * owner runs on WhatsApp — make a poster / AI photo / AI video, check it,
 * publish to Google + Facebook + Instagram (or send it to the owner for
 * Haan), and start a Facebook/Instagram ad from it.
 */
export default async function PostsPage() {
  const member = await getCurrentMember();
  if (!member) return null;
  const business = await loadBiz(member.business.id);
  const { conns, studio } = await socialSetup(business);
  const rows = await prisma.contentPost.findMany({ where: { businessId: business.id }, orderBy: { createdAt: "desc" }, take: 50 });
  const posts: DeskPost[] = rows.map((p) => ({
    id: p.id, source: p.source, brief: p.brief, mediaKind: p.mediaKind, mediaUrl: p.mediaUrl, thumbUrl: p.thumbUrl, title: p.title, body: p.body, hashtags: p.hashtags,
    channels: parseChannelList(p.channels), status: p.status, results: parseResults(p.results), error: p.error, createdAt: p.createdAt.toISOString(), publishedAt: p.publishedAt?.toISOString() ?? null,
  }));
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Posts</h1>
        <p className="text-sm text-gray-500">Make a post, check it, and publish it to Google, Facebook and Instagram. The owner can do the same on WhatsApp.</p>
      </div>
      <PostsDesk
        posts={posts}
        connected={conns.channels}
        studio={studio}
        ads={liveToolsOf(business).includes("WAYNE_ADS") && adsConnected()}
        isOwner={member.isOwner}
        needOwner={business.managerPostsNeedOwner && !member.isOwner}
        missingBrand={conns.missing.filter((m) => ["logo", "address", "phone"].includes(m))}
      />
    </div>
  );
}
