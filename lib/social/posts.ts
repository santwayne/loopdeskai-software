import sharp from "sharp";
import type { Business, ContentPost, GrowthSettings, Location } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logEvent } from "@/lib/logger";
import { bundleLive, type Tool } from "@/lib/hub/plans";
import { businessTools } from "@/lib/hub/catalog-rules";
import { getSettings } from "@/lib/growth/settings";
import { gmb, studioFileUrl, videoStudio, type StudioAd } from "@/lib/growth/connectors";
import { CHANNELS, captionFor, channelList, cleanHashtags, parseChannelList, type Channel } from "@/lib/social/channels";
import { connectionsOf, type Connections } from "@/lib/social/connections";
import { MetaError, publishFacebook, publishInstagram, type MediaRef, type Published } from "@/lib/social/meta";

/**
 * Posts for the business's channels (Dec 2026). One ContentPost per post,
 * whether the owner asked on WhatsApp or a manager made it on Dashboard →
 * Posts:
 *
 *   POSTER    our poster design (owner's photos + brand kit), ready at once
 *   AI_PHOTO  AI Video Studio designs a post picture  ┐ MAKING: Studio writes the
 *   AI_VIDEO  AI Video Studio makes a short video     ┘ script → we render → files copied
 *
 * READY = waiting for the owner's Haan (WhatsApp) or a manager's Publish.
 * Publishing goes to every chosen channel: Google (GMB Manager), Facebook
 * Page, Instagram. Results are kept per channel, so "Publish again" retries
 * only the ones that failed.
 */

export type ChannelResult = { ok: boolean; id?: string; url?: string | null; error?: string; at: string };
export type PostResults = Partial<Record<Channel, ChannelResult>>;
export const MEDIA_KINDS = ["POSTER", "AI_PHOTO", "AI_VIDEO", "NONE"] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

type Biz = Business & { locations: Location[] };

const appUrl = () => (process.env.APP_URL ?? "").replace(/\/$/, "");
export const offerMediaUrl = (id: string) => `${appUrl()}/api/media/offers/${id}`;
/** Instagram takes JPEG only, so posters are also served as .jpg. */
export const posterJpgUrl = (id: string) => `${appUrl()}/api/media/posters/${id}.jpg`;

export const parseResults = (s: string | null | undefined): PostResults => { try { const v = JSON.parse(s || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } };

/** Tools the business can use right now (paid, live bundle, not suspended). */
export function liveToolsOf(business: Business): Tool[] {
  return bundleLive(business) && business.status !== "SUSPENDED" ? businessTools(business) : [];
}

/** What this business can post to and make, right now. */
export async function socialSetup(business: Biz): Promise<{ s: GrowthSettings; conns: Connections; studio: boolean; gmbReady: boolean }> {
  const s = await getSettings(business);
  const tools = liveToolsOf(business);
  const gmbInPlan = tools.includes("GMB");
  const gmbReady = gmbInPlan && gmb.available(s);
  const conns = connectionsOf(business, { gmbConnected: gmbReady, gmbInPlan, firstLocation: business.locations[0] ?? null });
  return { s, conns, studio: tools.includes("VIDEO") && videoStudio.available(s), gmbReady };
}

export const loadBiz = (businessId: string) => prisma.business.findUniqueOrThrow({ where: { id: businessId }, include: { locations: { orderBy: { createdAt: "asc" } } } });

// ── Media copies ──────────────────────────────────────────────────────────

/** Downloads a picture and keeps it here as a JPEG (Instagram only takes JPEG); returns its public URL. */
export async function copyImageAsJpeg(businessId: string, url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`Couldn't download the picture (HTTP ${res.status})`);
  const jpg = await sharp(Buffer.from(await res.arrayBuffer())).rotate().flatten({ background: "#ffffff" }).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
  const meta = await sharp(jpg).metadata();
  const m = await prisma.offerMedia.create({
    data: { businessId, kind: "IMAGE", mimeType: "image/jpeg", size: jpg.length, data: jpg, width: meta.width ?? null, height: meta.height ?? null },
    select: { id: true },
  });
  // ".jpg" on the end: some channels look at the URL's ending (the route accepts it).
  return `${offerMediaUrl(m.id)}.jpg`;
}

// ── AI Video Studio ───────────────────────────────────────────────────────

/** The Studio language for the post's words. */
export const studioLanguage = (messageLanguage: string | null | undefined, country: string) =>
  messageLanguage === "hinglish" || messageLanguage === "hi" || messageLanguage === "pa" || (country === "IN" && messageLanguage !== "en") ? "Hinglish (Hindi in Roman script)" : "English";

/**
 * Copies the brand kit into the Studio before each job, so AI photos and
 * videos carry the logo, colours, phone, website, Instagram and address
 * (10 Dec 2026: "studio doesn't pick up the business's branding"). Values the
 * Studio already has and we don't (Google rating, review count, button text)
 * are kept. The logo is uploaded once per change.
 */
export async function syncStudioBrand(business: Biz, s: GrowthSettings) {
  let logoUrl = business.studioLogoMediaId && business.studioLogoMediaId === business.brandLogoMediaId ? business.studioLogoUrl : null;
  if (business.brandLogoMediaId && !logoUrl) {
    const m = await prisma.offerMedia.findFirst({ where: { id: business.brandLogoMediaId, businessId: business.id, kind: "IMAGE" }, select: { mimeType: true, data: true } });
    if (m) {
      logoUrl = await videoStudio.uploadLogo(s, new Uint8Array(m.data), m.mimeType);
      await prisma.business.update({ where: { id: business.id }, data: { studioLogoMediaId: business.brandLogoMediaId, studioLogoUrl: logoUrl } });
    }
  }
  const loc = business.locations[0];
  await videoStudio.saveBrand(s, {
    company_name: business.name,
    primary_color: business.brandPrimary ?? null,
    secondary_color: business.brandSecondary ?? null,
    website: business.brandWebsite ?? null,
    phone: business.brandPhone || loc?.pickupPhone || null,
    instagram: business.igUsername || business.brandInstagram || null,
    address: business.brandAddress || loc?.address || null,
    tagline: business.brandTagline ?? null,
    logo_url: logoUrl,
  });
}

/**
 * Starts an AI photo / video in the Studio with the owner's photos (and own
 * video). The post is MAKING until the files are ready; driveStudioPost
 * moves it on (called right away in the background, and by the cron).
 */
export async function startStudioPost(input: {
  business: Biz; kind: "AI_PHOTO" | "AI_VIDEO"; brief: string; photoIds: string[]; videoMediaId?: string | null;
  channels: Channel[]; source: "WHATSAPP" | "DESK"; createdById?: string | null; ownerPhone?: string | null; ctaUrl?: string | null;
}): Promise<ContentPost> {
  const { business } = input;
  const { s, studio } = await socialSetup(business);
  if (!studio) throw new Error("AI Video Studio isn't in this plan or isn't set up yet");
  await syncStudioBrand(business, s).catch((err) => logEvent({ businessId: business.id, source: "SOCIAL", level: "WARN", message: "Couldn't copy the brand kit to AI Video Studio", meta: { error: String(err?.message ?? err) } }));
  const photos: string[] = [];
  const media = input.photoIds.length ? await prisma.offerMedia.findMany({ where: { id: { in: input.photoIds }, businessId: business.id, kind: "IMAGE" }, select: { id: true, mimeType: true, data: true } }) : [];
  for (const m of input.photoIds.map((id) => media.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x).slice(0, 10)) {
    photos.push(await videoStudio.uploadPhoto(s, new Uint8Array(m.data), m.mimeType));
  }
  let video: string | null = null;
  if (input.kind === "AI_VIDEO" && input.videoMediaId) {
    const v = await prisma.offerMedia.findFirst({ where: { id: input.videoMediaId, businessId: business.id, kind: "VIDEO" }, select: { data: true } });
    if (v) video = await videoStudio.uploadVideo(s, new Uint8Array(v.data));
  }
  const ad = await videoStudio.createAd(s, { kind: input.kind === "AI_VIDEO" ? "video" : "post", brief: input.brief, language: studioLanguage(s.messageLanguage, business.country), photos, video });
  const post = await prisma.contentPost.create({
    data: {
      businessId: business.id, source: input.source, createdById: input.createdById ?? null, ownerPhone: input.ownerPhone ?? null,
      brief: input.brief.slice(0, 3000), mediaKind: input.kind, studioAdId: ad.id, studioStep: "WRITING", status: "MAKING",
      channels: channelList(input.channels), ctaUrl: input.ctaUrl ?? business.locations[0]?.bookingUrl ?? null,
    },
  });
  kickStudioDriver(post.id);
  return post;
}

/** "Badlo" on an AI photo / video: the Studio rewrites it with the change and renders again. */
export async function remakeStudioPost(postId: string, change: string) {
  const post = await prisma.contentPost.findUniqueOrThrow({ where: { id: postId } });
  if (!post.studioAdId) throw new Error("Not an AI post");
  await videoStudio.revise(post.studioAdId, change);
  await videoStudio.render(post.studioAdId);
  await prisma.contentPost.update({ where: { id: post.id }, data: { status: "MAKING", studioStep: "RENDERING", remakeNote: change.slice(0, 500), error: null } });
  kickStudioDriver(post.id);
}

/** What happened when the Studio was checked. */
export type DriveResult = "waiting" | "rendering" | "ready" | "failed" | "skipped";

/** Called when an AI post becomes READY (or fails): the WhatsApp side shows it to the owner. Set by lib/owner-assistant. */
let onStudioDone: ((post: ContentPost, ok: boolean) => Promise<void>) | null = null;
export const setStudioDoneHandler = (fn: typeof onStudioDone) => { onStudioDone = fn; };

/** One step: WRITING → (render) → RENDERING → DONE (copy files, READY). */
export async function driveStudioPost(postId: string): Promise<DriveResult> {
  const post = await prisma.contentPost.findUnique({ where: { id: postId } });
  if (!post || post.status !== "MAKING" || !post.studioAdId) return "skipped";
  let ad: StudioAd;
  try {
    ad = await videoStudio.getAd(post.studioAdId);
  } catch (err) {
    // Studio down for a moment: try again on the next tick, give up after 40 minutes.
    if (Date.now() - post.updatedAt.getTime() > 40 * 60 * 1000) return fail(post, `AI Video Studio didn't answer (${err instanceof Error ? err.message : String(err)})`);
    return "waiting";
  }
  if (ad.state === "FAILED") return fail(post, ad.error || "AI Video Studio couldn't make it");
  if (ad.state === "WRITING" || ad.state === "RENDERING") return ad.state === "RENDERING" ? "rendering" : "waiting";
  if (post.studioStep === "WRITING" || ad.state === "READY") {
    // Script written: make the final files.
    try { await videoStudio.render(post.studioAdId); } catch (err) { return fail(post, `Couldn't start the render (${err instanceof Error ? err.message : String(err)})`); }
    await prisma.contentPost.update({ where: { id: post.id }, data: { studioStep: "RENDERING" } });
    return "rendering";
  }
  // DONE after our render.
  try {
    const out = ad.kind === "video" ? ad.outputs["9:16"] ?? ad.outputs["1:1"] ?? Object.values(ad.outputs)[0] : ad.outputs["1:1"] ?? ad.outputs["4:5"] ?? Object.values(ad.outputs)[0];
    if (!out) return fail(post, "AI Video Studio finished without a file");
    const fileUrl = studioFileUrl(out)!;
    const thumbSrc = ad.kind === "video" ? studioFileUrl(ad.script?.thumb ?? ad.thumb ?? null) : fileUrl;
    const mediaUrl = ad.kind === "video" ? fileUrl : await copyImageAsJpeg(post.businessId, fileUrl);
    const thumbUrl = ad.kind === "video" ? (thumbSrc ? await copyImageAsJpeg(post.businessId, thumbSrc).catch(() => null) : null) : mediaUrl;
    const updated = await prisma.contentPost.update({
      where: { id: post.id },
      data: {
        status: "READY", studioStep: "DONE", mediaUrl, thumbUrl, error: null,
        body: String(ad.script?.caption || post.body || post.brief).slice(0, 2200),
        hashtags: cleanHashtags(ad.script?.hashtags ?? []).join(" "),
        title: String(ad.script?.headline || ad.title || post.title || "").slice(0, 90),
      },
    });
    await onStudioDone?.(updated, true).catch((err) => logEvent({ businessId: post.businessId, source: "SOCIAL", level: "ERROR", message: "Couldn't show the finished AI post to the owner", meta: { error: String(err?.message ?? err) } }));
    return "ready";
  } catch (err) {
    return fail(post, err instanceof Error ? err.message : String(err));
  }
}

async function fail(post: ContentPost, error: string): Promise<DriveResult> {
  const updated = await prisma.contentPost.update({ where: { id: post.id }, data: { status: "FAILED", error: error.slice(0, 500) } });
  await logEvent({ businessId: post.businessId, source: "SOCIAL", level: "ERROR", message: "AI post could not be made", meta: { postId: post.id, error } });
  await onStudioDone?.(updated, false).catch(() => undefined);
  return "failed";
}

const driving = new Set<string>();
/** Checks the Studio every few seconds until the post is ready (or 45 minutes pass; the cron picks up anything left). */
export function kickStudioDriver(postId: string, everyMs = Number(process.env.STUDIO_POLL_MS || 10000)) {
  if (driving.has(postId)) return;
  driving.add(postId);
  const until = Date.now() + 45 * 60 * 1000;
  const tick = async () => {
    try {
      const r = await driveStudioPost(postId);
      if (r === "ready" || r === "failed" || r === "skipped" || Date.now() > until) { driving.delete(postId); return; }
    } catch {
      /* next tick */
    }
    setTimeout(tick, everyMs);
  };
  setTimeout(tick, everyMs);
}

/** Cron: every post still MAKING (e.g. after a server restart). */
export async function driveAllStudioPosts() {
  const posts = await prisma.contentPost.findMany({ where: { status: "MAKING", studioAdId: { not: null } }, select: { id: true }, take: 50 });
  const out: Record<string, DriveResult> = {};
  for (const p of posts) out[p.id] = await driveStudioPost(p.id).catch(() => "waiting" as const);
  return out;
}

// ── Publishing ────────────────────────────────────────────────────────────

/** The picture / video each channel gets. */
export function mediaOf(post: Pick<ContentPost, "mediaKind" | "mediaUrl" | "thumbUrl">): { media: MediaRef | null; photo: string | null } {
  if (!post.mediaUrl) return { media: null, photo: null };
  if (post.mediaKind === "AI_VIDEO") return { media: { kind: "VIDEO", url: post.mediaUrl }, photo: post.thumbUrl };
  return { media: { kind: "IMAGE", url: post.mediaUrl }, photo: post.mediaUrl };
}

/** Overall status from per-channel results. */
export function statusFrom(channels: Channel[], results: PostResults): "PUBLISHED" | "PARTIAL" | "FAILED" {
  const ok = channels.filter((c) => results[c]?.ok).length;
  return ok === channels.length && ok > 0 ? "PUBLISHED" : ok > 0 ? "PARTIAL" : "FAILED";
}

/**
 * Publishes to every chosen channel that hasn't got it yet. Claims the post
 * first, so a double tap / two managers can't post it twice.
 */
export async function publishContentPost(postId: string, actor: { by: string }): Promise<{ status: string; results: PostResults; channels: Channel[] }> {
  const claimed = await prisma.contentPost.updateMany({ where: { id: postId, status: { in: ["READY", "PARTIAL", "FAILED"] } }, data: { status: "PUBLISHING", approvedBy: actor.by, approvedAt: new Date() } });
  const post = await prisma.contentPost.findUniqueOrThrow({ where: { id: postId } });
  const channels = parseChannelList(post.channels);
  if (!claimed.count) return { status: post.status, results: parseResults(post.results), channels };
  if (post.mediaKind.startsWith("AI_") && !post.mediaUrl) {
    await prisma.contentPost.update({ where: { id: post.id }, data: { status: "FAILED", error: "The AI file isn't ready yet" } });
    return { status: "FAILED", results: {}, channels };
  }
  const business = await loadBiz(post.businessId);
  const { s, gmbReady } = await socialSetup(business);
  const results = parseResults(post.results);
  const { media, photo } = mediaOf(post);
  const at = () => new Date().toISOString();
  let metaProblem: string | null | undefined;
  for (const c of channels) {
    if (results[c]?.ok) continue;
    try {
      let r: Published;
      const caption = captionFor(c, { title: post.title, body: post.body, hashtags: post.hashtags, ctaUrl: post.ctaUrl });
      if (c === "GOOGLE") {
        if (!gmbReady) throw new Error("Google Profile isn't connected");
        const g = await gmb.publishApproved(s, { postType: post.postType === "offer" ? "offer" : "update", title: post.title || post.brief.slice(0, 58), body: caption, imageUrl: photo, ctaUrl: post.ctaUrl });
        r = { id: String(g.google_post_id ?? g.id), url: null };
      } else if (c === "FACEBOOK") {
        if (!business.fbPageId || !business.fbPageToken) throw new Error("Facebook Page isn't connected");
        r = await publishFacebook({ id: business.fbPageId, token: business.fbPageToken }, media, caption);
        metaProblem = null;
      } else {
        if (!business.igUserId || !business.fbPageToken) throw new Error("Instagram isn't connected");
        if (!media) throw new Error("Instagram needs a picture or video");
        r = await publishInstagram({ id: business.igUserId, token: business.fbPageToken }, media, caption);
        metaProblem = null;
      }
      results[c] = { ok: true, id: r.id, url: r.url, at: at() };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      results[c] = { ok: false, error: msg.slice(0, 300), at: at() };
      if (err instanceof MetaError && err.needsReconnect) metaProblem = `Reconnect Facebook/Instagram: ${msg.slice(0, 200)}`;
      await logEvent({ businessId: business.id, source: "SOCIAL", level: "ERROR", message: `Post to ${c} failed`, meta: { postId: post.id, error: msg } });
    }
  }
  const status = channels.length ? statusFrom(channels, results) : "FAILED";
  await prisma.contentPost.update({
    where: { id: post.id },
    data: { status, results: JSON.stringify(results), publishedAt: status === "FAILED" ? null : new Date(), error: channels.length ? null : "No channel chosen" },
  });
  if (metaProblem !== undefined) await prisma.business.update({ where: { id: business.id }, data: { metaError: metaProblem } });
  await logEvent({ businessId: business.id, source: "SOCIAL", level: status === "FAILED" ? "ERROR" : "INFO", message: `Post ${status.toLowerCase()}`, meta: { postId: post.id, by: actor.by, channels } });
  return { status, results, channels };
}

/** Starts publishing without waiting (Instagram Reels take minutes); `done` gets the outcome. */
export function publishInBackground(postId: string, actor: { by: string }, done?: (r: Awaited<ReturnType<typeof publishContentPost>>) => Promise<unknown>) {
  void publishContentPost(postId, actor)
    .then((r) => done?.(r))
    .catch(async (err) => {
      await prisma.contentPost.updateMany({ where: { id: postId, status: "PUBLISHING" }, data: { status: "FAILED", error: String(err?.message ?? err).slice(0, 300) } });
      await logEvent({ source: "SOCIAL", level: "ERROR", message: "Publishing crashed", meta: { postId, error: String(err?.message ?? err) } });
    });
}

/** Channels a post may use: the chosen ones that are still connected (a disconnected one is dropped, not failed). */
export function usableChannels(chosen: Channel[], connected: Channel[]) {
  return CHANNELS.filter((c) => chosen.includes(c) && connected.includes(c));
}
