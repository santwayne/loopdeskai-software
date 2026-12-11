import type { Business, ContentPost, Location, OwnerAsk } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logEvent } from "@/lib/logger";
import { bundleLive, type Tool } from "@/lib/hub/plans";
import { businessTools } from "@/lib/hub/catalog-rules";
import { forwardInbound, waDigits } from "@/lib/hub/tool-whatsapp";
import { getSettings } from "@/lib/growth/settings";
import { gmb } from "@/lib/growth/connectors";
import { askClaude, askClaudeImage, cleanOfferText, inventedNumbers, parseJsonObject, rewriteOffer } from "@/lib/offer-ai";
import { countAudience, createOffer, ownerPhones } from "@/lib/offers";
import { graphSend, ownerWhatsAppSender, sendTemplateWithFallback, textMessage } from "@/lib/whatsapp-send";
import { windowOpen } from "@/lib/whatsapp-sender";
import { resolveLang, type WaLang } from "@/lib/whatsapp-templates";
import { checkMedia, sniffMime } from "@/lib/offer-media";
import { normalizePhone } from "@/lib/phone";
import { marketingConsentFilter } from "@/lib/consent";
import type { Segment } from "@/lib/types";
import {
  askFromButton, helpText, intentPrompt, isAdsButton, isAdsEscape, ownerLang, parseAskReply, parseIntent, ruleIntent, say,
  segmentsFrom, type Intent, type OwnerLang,
} from "@/lib/owner-assistant/intent";
import {
  askButtons, askChannels, gmbMissingButtons, gmbMissingText, lowResLine, offerAskText, postAskText, publishingText, publishResultText, reviewAskText,
  reviewTemplateParams, statsText, studioStartedText,
  type AskKind, type OfferAskPayload, type PostAskPayload, type ReviewAskPayload, type StatsNumbers,
} from "@/lib/owner-assistant/messages";
import { BRAND_THEME, cleanPosterWords, parsePhotoIds, POSTER_MAX_PHOTOS, posterPrompt, posterUrl, wishTheme, type PosterWords } from "@/lib/owner-assistant/poster";
import { cleanPostText, postStyleRules, posterLanguage, type CopyLang } from "@/lib/owner-assistant/copy";
import { focusFromFaces, imageSize, isLowRes } from "@/lib/owner-assistant/image";
import { adFromPost, adsConnected, adsSummary, AdsError } from "@/lib/owner-assistant/ads";
import { captionFor, changeChannels, channelList, channelWish, isChannelOnlyChange, latLngFromMapsUrl, missingWished, parseChannelList, pickChannels, type Channel } from "@/lib/social/channels";
import { connectionsText } from "@/lib/social/connections";
import { loadBiz, posterJpgUrl, publishInBackground, remakeStudioPost, setStudioDoneHandler, socialSetup, startStudioPost } from "@/lib/social/posts";
import { metaLoginConfigured } from "@/lib/social/meta";
import { connectPageUrl, signConnect } from "@/lib/social/link-token";

/**
 * The owner's WhatsApp assistant (Nov 2026). The owner runs the business by
 * chatting with the business number:
 *   numbers     "is hafte kitne customers aaye?", "offers ka result?", "ads ka result?"
 *   offers      "purane customers ko 20% off bhejo" → preview → Haan → sent in contact hours
 *   Google      "Google post banao poster ke saath" (+ an optional photo) → post + poster → Haan → on Google
 *   AI media    "post banao: …" / "video banao: …" → AI Video Studio (brand kit, owner's photos/video) → preview → Haan
 *   channels    every approved post goes to Google + Facebook + Instagram (whichever are connected; "sirf Instagram pe")
 *   ads         "iska ad banao ₹500 roz Model Town" → Wayne Ads Manager makes the ad from that post → its own Haan
 *   branding    "connections", "address: …", "website: …", a photo captioned "logo"
 *   reviews     a new Google review → the owner gets the AI reply → Haan → posted (lib/owner-assistant/reviews.ts)
 * Nothing reaches customers, Google or Facebook without the owner's Haan.
 * Called from the WhatsApp webhook (app/api/webhook/whatsapp/route.ts) for
 * messages from the business owner only.
 */

export const ASK_TTL_MS = 48 * 60 * 60 * 1000;
const PHOTO_TTL_MS = 60 * 60 * 1000;
/**
 * Photos sent together (a WhatsApp album) arrive as separate messages a
 * second or two apart. Each waits this long; only the last one answers, once,
 * for the whole batch (bug 10 Dec 2026: "Photo mil gayi 👍" twice).
 */
export const PHOTO_DEBOUNCE_MS = Number(process.env.OWNER_PHOTO_DEBOUNCE_MS || 5000);
/** "Haan, poster banao" after the Google-not-connected question stays valid this long. */
const PENDING_POST_MS = 30 * 60 * 1000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The owner asked for Google (not only a poster): "Google post", "GMB", "post banao". */
export const wantsGoogle = (text: string | null | undefined) => /\b(google|gmb)\b|\bpost\b/i.test(text ?? "");
/** Caption that marks a photo as the business logo. */
export const isLogoCaption = (text: string | null | undefined) => /^\s*(logo|mera logo|my logo|brand logo|ye logo hai|this is my logo)\s*[.!]?\s*$/i.test(text ?? "");
/** A bare "na" goes to the latest ask only if it is this fresh (else the morning plan's "no" = skip). */
const FRESH_ASK_MS = 6 * 60 * 60 * 1000;
const POST_FOR_AD_MS = 7 * 24 * 60 * 60 * 1000;
/** "sabko bhejo", "sab customers", "everyone": the offer goes to everyone who may get offers. */
export const EVERYONE = /\b(sab|sabko|sabhi|sabhiko|saare|sare|everyone|everybody|all)\b/i;

type Biz = Business & { locations: Location[] };
export type OwnerCtx = {
  business: Biz;
  location: Location;
  /** Owner's number, digits with country code. */
  from: string;
  text: string | null;
  buttonId: string | null;
  /** The whole Meta message (photos, locations, buttons) for Ads Manager. */
  raw: Record<string, unknown>;
  /** The number the owner wrote to: a location id, or null for the shared number. */
  viaLocationId: string | null;
  now: Date;
  /** Set by the webhook: another photo from the owner comes later in the same delivery. */
  morePhotosFollow?: boolean;
};

const json = <T>(s: string): T => JSON.parse(s) as T;

// ── Context ────────────────────────────────────────────────────────────────

async function langFor(business: Business): Promise<OwnerLang> {
  const s = await getSettings(business);
  return ownerLang(business.country, s.messageLanguage);
}

function liveTools(business: Business): Tool[] {
  return bundleLive(business) && business.status !== "SUSPENDED" ? businessTools(business) : [];
}
const hasAds = (business: Business) => liveTools(business).includes("WAYNE_ADS") && adsConnected();
async function gmbReady(business: Business) {
  if (!liveTools(business).includes("GMB")) return false;
  return gmb.available(await getSettings(business));
}

/** Is this phone the business owner (login mobile, brief number, owner notify numbers)? */
export async function isOwnerPhone(business: Biz, phone: string) {
  const p = normalizePhone(phone, business.country);
  return !!p && (await ownerPhones(business)).includes(p);
}

/** The number to reach the owner on (brief number first). */
export async function ownerTarget(business: Biz): Promise<string | null> {
  const s = await getSettings(business);
  const brief = s.ownerPhone ? normalizePhone(s.ownerPhone, business.country) : null;
  return brief ?? (await ownerPhones(business))[0] ?? null;
}

// ── Sending to the owner ──────────────────────────────────────────────────

type OwnerMsg = { body: string; buttons?: { id: string; title: string }[]; imageUrl?: string | null; videoUrl?: string | null; template?: { key: "owner_review_reply"; params: string[] } };

/**
 * Inside the owner's 24-hour window: buttons / photo / text as written.
 * Outside it: only an approved template (Meta drops free text silently, bug B2).
 */
export async function sendOwner(business: Business, location: Location | null, to: string, m: OwnerMsg, now = new Date()): Promise<boolean> {
  const sender = ownerWhatsAppSender(location, business);
  if (!sender) return false;
  const chat = await prisma.ownerChat.findUnique({ where: { businessId: business.id } });
  const open = windowOpen(chat?.lastInboundAt, now);
  let r: { ok: boolean; error?: string; code?: number } | null = null;
  if (open) {
    if (m.buttons?.length) {
      r = await graphSend(sender, to, {
        type: "interactive",
        interactive: {
          type: "button",
          ...(m.videoUrl ? { header: { type: "video", video: { link: m.videoUrl } } } : m.imageUrl ? { header: { type: "image", image: { link: m.imageUrl } } } : {}),
          body: { text: m.body.slice(0, 1024) },
          action: { buttons: m.buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id, title: b.title.slice(0, 20) } })) },
        },
      });
    } else if (m.videoUrl) {
      r = await graphSend(sender, to, { type: "video", video: { link: m.videoUrl, caption: m.body.slice(0, 1024) } });
    } else if (m.imageUrl) {
      r = await graphSend(sender, to, { type: "image", image: { link: m.imageUrl, caption: m.body.slice(0, 1024) } });
    } else {
      r = await graphSend(sender, to, textMessage(m.body));
    }
  } else if (m.template) {
    const lang = resolveLang(m.template.key, ownerLang(business.country) === "hinglish" ? "hinglish" : "en") as WaLang;
    r = await sendTemplateWithFallback(sender, to, m.template.key, lang, m.template.params);
  } else {
    await logEvent({ businessId: business.id, source: "WHATSAPP", level: "INFO", message: "Owner assistant: owner's 24h window is closed and this message has no template; not sent", meta: { body: m.body.slice(0, 80) } });
    return false;
  }
  if (!r?.ok && open && m.videoUrl) {
    // WhatsApp takes videos up to 16 MB: show the picture and the link instead.
    return sendOwner(business, location, to, { ...m, videoUrl: null, body: `${m.body}\n\n🎬 ${m.videoUrl}` }, now);
  }
  if (r?.ok) {
    await prisma.usageEvent.create({ data: { businessId: business.id, type: "WHATSAPP_SENT" } });
    return true;
  }
  await logEvent({ businessId: business.id, source: "WHATSAPP", level: "ERROR", message: "Owner assistant message failed", meta: { error: r?.error, code: r?.code } });
  return false;
}

const reply = (ctx: OwnerCtx, body: string, extra: Omit<OwnerMsg, "body"> = {}) => sendOwner(ctx.business, ctx.location, ctx.from, { body, ...extra }, ctx.now);

// ── Asks (Haan / Badlo / Na) ──────────────────────────────────────────────

export async function createAsk(businessId: string, kind: AskKind, payload: object, now: Date, dedupeKey: string | null = null): Promise<{ ask: OwnerAsk; created: boolean }> {
  if (dedupeKey) {
    const existing = await prisma.ownerAsk.findUnique({ where: { businessId_dedupeKey: { businessId, dedupeKey } } });
    if (existing) return { ask: existing, created: false };
  }
  for (let i = 0; i < 5; i++) {
    const last = await prisma.ownerAsk.aggregate({ where: { businessId }, _max: { no: true } });
    try {
      const ask = await prisma.ownerAsk.create({
        data: { businessId, kind, payload: JSON.stringify(payload), no: (last._max.no ?? 0) + 1, dedupeKey, expiresAt: new Date(now.getTime() + ASK_TTL_MS), createdAt: now },
      });
      return { ask, created: true };
    } catch (err) {
      if (String((err as { code?: string })?.code) !== "P2002") throw err;
      if (dedupeKey) {
        const existing = await prisma.ownerAsk.findUnique({ where: { businessId_dedupeKey: { businessId, dedupeKey } } });
        if (existing) return { ask: existing, created: false };
      }
    }
  }
  throw new Error("Could not number the owner ask");
}

/** Shows an ask to the owner: the preview, the poster if any, and Haan / Badlo / Na. */
export async function presentAsk(business: Business, location: Location | null, to: string, ask: OwnerAsk, lang: OwnerLang, now: Date) {
  const kind = ask.kind as AskKind;
  if (kind === "REVIEW_REPLY") {
    const p = json<ReviewAskPayload>(ask.payload);
    return sendOwner(business, location, to, {
      body: reviewAskText(lang, ask.no, p), buttons: askButtons(lang, ask.id, kind),
      template: { key: "owner_review_reply", params: reviewTemplateParams(business.name, ask.no, p) },
    }, now);
  }
  if (kind === "GOOGLE_POST") {
    const p = json<PostAskPayload>(ask.payload);
    const video = p.mediaKind === "AI_VIDEO";
    return sendOwner(business, location, to, {
      body: postAskText(lang, ask.no, p), buttons: askButtons(lang, ask.id, kind, askChannels(p).length > 0),
      imageUrl: video ? p.thumbUrl ?? null : p.mediaUrl ?? p.posterUrl, videoUrl: video ? p.mediaUrl ?? null : null,
    }, now);
  }
  const p = json<OfferAskPayload>(ask.payload);
  const photo = p.photoId ? `${(process.env.APP_URL ?? "").replace(/\/$/, "")}/api/media/offers/${p.photoId}` : null;
  return sendOwner(business, location, to, { body: offerAskText(lang, ask.no, p), buttons: p.audience ? askButtons(lang, ask.id, kind) : undefined, imageUrl: photo }, now);
}

async function pendingAsks(businessId: string, now: Date) {
  return prisma.ownerAsk.findMany({ where: { businessId, status: "PENDING", expiresAt: { gt: now } }, orderBy: { createdAt: "desc" } });
}

async function decide(ctx: OwnerCtx, ask: OwnerAsk, decision: "YES" | "NO" | "EDIT", text: string | null, lang: OwnerLang) {
  const { business, now } = ctx;
  if (ask.status !== "PENDING" || ask.expiresAt <= now) {
    await reply(ctx, say(lang, `#${ask.no} ab pending nahi hai (${ask.status === "DONE" ? "ho chuka" : ask.status === "REJECTED" ? "cancel ho chuka" : "time khatam"}).`, `#${ask.no} is no longer waiting (${ask.status.toLowerCase()}).`));
    return;
  }
  if (decision === "NO") {
    await prisma.ownerAsk.update({ where: { id: ask.id }, data: { status: "REJECTED", decidedAt: now } });
    const cp = ask.kind === "GOOGLE_POST" ? json<PostAskPayload>(ask.payload).contentPostId : undefined;
    if (cp) await prisma.contentPost.updateMany({ where: { id: cp, status: { in: ["READY", "MAKING", "FAILED"] } }, data: { status: "REJECTED" } });
    await prisma.ownerChat.updateMany({ where: { businessId: business.id, editingAskId: ask.id }, data: { editingAskId: null } });
    await reply(ctx, say(lang, `Theek hai, #${ask.no} cancel. Kuch nahi bheja.`, `OK, #${ask.no} cancelled. Nothing was sent.`));
    return;
  }
  if (decision === "EDIT") {
    if (!text) {
      await prisma.ownerChat.update({ where: { businessId: business.id }, data: { editingAskId: ask.id } });
      await reply(ctx, say(lang, `#${ask.no} mein kya badalna hai? Seedha likh dijiye, jaise "thoda chhota karo", "blue colour", "15% likho".`, `What should I change in #${ask.no}? Just write it, e.g. "shorter", "blue colours", "make it 15%".`));
      return;
    }
    await prisma.ownerChat.updateMany({ where: { businessId: business.id, editingAskId: ask.id }, data: { editingAskId: null } });
    const updated = await applyEdit(ctx, ask, text, lang);
    if (updated) await presentAsk(business, ctx.location, ctx.from, updated, lang, now);
    // null: an AI photo / video is being remade; it comes back on its own when ready.
    return;
  }
  // YES: claim it first so a double tap can't run it twice.
  const claimed = await prisma.ownerAsk.updateMany({ where: { id: ask.id, status: "PENDING" }, data: { status: "DONE", decidedAt: now } });
  if (!claimed.count) return;
  try {
    const result = await runAsk(ctx, ask, lang);
    await prisma.ownerAsk.update({ where: { id: ask.id }, data: { result: result.slice(0, 500) } });
    await reply(ctx, result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await prisma.ownerAsk.update({ where: { id: ask.id }, data: { status: "FAILED", result: msg.slice(0, 500) } });
    await logEvent({ businessId: business.id, source: "GROWTH", level: "ERROR", message: `Owner assistant: #${ask.no} (${ask.kind}) failed`, meta: { error: msg } });
    await reply(ctx, say(lang, `⚠️ #${ask.no} nahi ho paaya: ${msg.slice(0, 200)}. Team ko bata diya hai; dashboard se bhi kar sakte hain.`, `⚠️ #${ask.no} didn't go through: ${msg.slice(0, 200)}. It's logged for the team; you can also do it from the dashboard.`));
  }
}

/** What happens on Haan. Returns the plain-words result for the owner. */
async function runAsk(ctx: OwnerCtx, ask: OwnerAsk, lang: OwnerLang): Promise<string> {
  const { business, now } = ctx;
  const kind = ask.kind as AskKind;
  if (kind === "REVIEW_REPLY") {
    const p = json<ReviewAskPayload>(ask.payload);
    await gmb.reply(await getSettings(business), p.reviewId, p.reply);
    return say(lang, `✅ #${ask.no}: jawab Google pe post ho gaya.`, `✅ #${ask.no}: reply posted on Google.`);
  }
  if (kind === "GOOGLE_POST") {
    const p = json<PostAskPayload>(ask.payload);
    await prisma.ownerChat.update({ where: { businessId: business.id }, data: { lastPostAskId: ask.id } });
    const adLine = hasAds(business) ? say(lang, "\n\nIska Facebook/Instagram ad banana hai? Likhiye: \"iska ad banao ₹500 roz Model Town\" (apna budget aur area).", "\n\nWant a Facebook/Instagram ad from it? Write: \"make an ad from this, ₹500 a day, Model Town\" (your budget and area).") : "";
    if (p.contentPostId) {
      // Social posting (Dec 2026): Google + Facebook + Instagram, in the background (Reels take minutes).
      const cs = askChannels(p);
      const cp = await prisma.contentPost.update({ where: { id: p.contentPostId }, data: { channels: channelList(cs), askId: ask.id } });
      if (cp.status === "MAKING" || cp.status === "PUBLISHING") {
        await prisma.ownerAsk.update({ where: { id: ask.id }, data: { status: "PENDING", decidedAt: null } });
        return cp.status === "MAKING"
          ? say(lang, `#${ask.no} abhi ban raha hai, ready hote hi bhejunga. Tab "haan ${ask.no}" likhiye.`, `#${ask.no} is still being made; I'll send it when it's ready. Then say "yes ${ask.no}".`)
          : say(lang, `#${ask.no} abhi post ho raha hai.`, `#${ask.no} is being posted right now.`);
      }
      if (cp.status === "PUBLISHED") return say(lang, `✅ #${ask.no} pehle hi post ho chuka hai.`, `✅ #${ask.no} is already posted.`);
      if (cp.status === "REJECTED") return say(lang, `#${ask.no} dashboard se cancel ho chuka hai, kuch post nahi hua.`, `#${ask.no} was cancelled on the dashboard; nothing was posted.`);
      if (!cs.length) {
        await prisma.contentPost.update({ where: { id: p.contentPostId }, data: { status: "READY" } });
        return publishingText(lang, ask.no, cs, false) + adLine;
      }
      const to = ctx.from, loc = ctx.location;
      publishInBackground(p.contentPostId, { by: "owner:whatsapp" }, async (r) => {
        await prisma.ownerAsk.update({ where: { id: ask.id }, data: { result: `${r.status}: ${JSON.stringify(r.results).slice(0, 400)}` } });
        // Something didn't go: the ask waits again, so "haan <no>" retries the missing channels.
        if (r.status !== "PUBLISHED") await prisma.ownerAsk.update({ where: { id: ask.id }, data: { status: "PENDING", expiresAt: new Date(Date.now() + ASK_TTL_MS) } });
        await sendOwner(business, loc, to, { body: publishResultText(lang, ask.no, r.channels, r.results) + (r.status !== "FAILED" ? adLine : "") });
      });
      return publishingText(lang, ask.no, cs, p.mediaKind === "AI_VIDEO");
    }
    if (!p.toGoogle || !(await gmbReady(business))) {
      return say(lang, `✅ #${ask.no}: poster save ho gaya${p.posterUrl ? `: ${p.posterUrl}` : ""}.`, `✅ #${ask.no}: poster saved${p.posterUrl ? `: ${p.posterUrl}` : ""}.`) + adLine;
    }
    await gmb.publishApproved(await getSettings(business), { postType: p.postType, title: p.title, body: p.body, imageUrl: p.posterUrl, ctaUrl: p.ctaUrl });
    return say(lang, `✅ #${ask.no}: post Google pe live ho gaya, poster ke saath.`, `✅ #${ask.no}: your post is live on Google, with the poster.`) + adLine;
  }
  const p = json<OfferAskPayload>(ask.payload);
  const owner = await prisma.user.findUniqueOrThrow({ where: { id: business.ownerId }, select: { id: true, name: true } });
  const r = await createOffer(business, owner, {
    title: p.title.slice(0, 80), message: p.message.slice(0, 500), discountPercent: p.discountPercent, freebie: p.freebie, segments: p.segments, sendAt: null, mediaId: p.photoId,
  }, now);
  const o = r.offer;
  if (o.status === "SENT") return say(lang, `✅ #${ask.no}: offer ${o.sentCount} customers ko chala gaya.${o.failedCount ? ` ${o.failedCount} ko nahi gaya (${o.failReasons ?? "dekhein dashboard"}).` : ""}`, `✅ #${ask.no}: offer sent to ${o.sentCount} customers.${o.failedCount ? ` ${o.failedCount} didn't get it (${o.failReasons ?? "see the dashboard"}).` : ""}`);
  return say(lang, `✅ #${ask.no}: offer approve. Aapke contact hours shuru hote hi ${o.audienceCount} customers ko jaayega. Result poochna ho toh likhiye "offers ka result".`, `✅ #${ask.no}: offer approved. It goes to ${o.audienceCount} customers when your contact hours start. Ask "how did my offers do?" later.`);
}

/** "Badlo …": the AI redoes the ask with the owner's change; a new poster for a post. */
async function applyEdit(ctx: OwnerCtx, ask: OwnerAsk, change: string, lang: OwnerLang): Promise<OwnerAsk | null> {
  const { business, now } = ctx;
  const kind = ask.kind as AskKind;
  const s = await getSettings(business);
  if (kind === "REVIEW_REPLY") {
    const p = json<ReviewAskPayload>(ask.payload);
    const r = await askClaude(business.id, [
      `Rewrite this reply from "${business.name}" to a Google review, following the owner's instruction. Warm, short (max 400 characters), no invented offers or facts.`,
      `If the owner's instruction is itself a complete reply, return it as is (fix only spelling).`,
      `Review (${p.stars ?? "?"} stars) by ${p.reviewer ?? "a customer"}: ${p.comment}`,
      `Current reply: ${p.reply}`, `Owner's instruction: ${change}`, 'Reply ONLY with JSON: {"reply":"..."}',
    ].join("\n"), 400);
    const j = r.ok ? parseJsonObject(r.text) : null;
    const next = typeof j?.reply === "string" && j.reply.trim().length > 5 ? j.reply.trim().slice(0, 1000) : change.trim();
    return prisma.ownerAsk.update({ where: { id: ask.id }, data: { payload: JSON.stringify({ ...p, reply: next }) } });
  }
  if (kind === "GOOGLE_POST") {
    const p = json<PostAskPayload>(ask.payload);
    let channels = p.channels;
    if (p.contentPostId && p.channels) {
      const { conns } = await socialSetup(business);
      const next = changeChannels(p.channels, conns.channels, change);
      const missing = missingWished(conns.channels, channelWish(change));
      channels = next;
      if (isChannelOnlyChange(change)) {
        await prisma.contentPost.update({ where: { id: p.contentPostId }, data: { channels: channelList(next) } });
        return prisma.ownerAsk.update({ where: { id: ask.id }, data: { payload: JSON.stringify({ ...p, channels: next, missing, toGoogle: next.includes("GOOGLE"), version: (p.version ?? 1) + 1 }) } });
      }
      if (p.mediaKind === "AI_PHOTO" || p.mediaKind === "AI_VIDEO") {
        // The Studio remakes it; the new version comes back on its own (studio done handler).
        await prisma.ownerAsk.update({ where: { id: ask.id }, data: { payload: JSON.stringify({ ...p, channels: next, missing }) } });
        await prisma.contentPost.update({ where: { id: p.contentPostId }, data: { channels: channelList(next) } });
        await remakeStudioPost(p.contentPostId, change);
        await reply(ctx, say(lang, `Badal raha hoon (#${ask.no})… ${p.mediaKind === "AI_VIDEO" ? "video mein 3–10 minute" : "1–3 minute"} lagenge, ready hote hi bhejunga.`, `Changing it (#${ask.no})… ${p.mediaKind === "AI_VIDEO" ? "a video takes 3–10 minutes" : "about 1–3 minutes"}; I'll send it when it's ready.`));
        return null;
      }
    }
    const old = p.posterId ? await prisma.poster.findUnique({ where: { id: p.posterId } }) : null;
    const posterLang = posterLanguage(change, old?.language);
    const words = await writePosterWords(business, posterLang, p.brief, p.body, change, old ? { headline: old.headline, subline: old.subline, badge: old.badge, footer: old.footer } : null);
    const capLang = captionLang(s.messageLanguage);
    const r = await askClaude(business.id, [
      `Rewrite this Google Business post for "${business.name}" with the owner's change. Don't invent prices, dates or offers the owner didn't give.`,
      postStyleRules(capLang),
      /\b(formal|respect|izzat|aap)\b/i.test(change) ? "The owner wants it formal: polite aap form everywhere (chahte hain, karwaiye, uthaiye, kijiye)." : "",
      `Title: ${p.title}`, `Post: ${p.body}`, `Owner's change: ${change}`, 'Reply ONLY with JSON: {"title":"...","body":"..."}',
    ].filter(Boolean).join("\n"), 700);
    const j = r.ok ? parseJsonObject(r.text) : null;
    const raw = typeof j?.body === "string" && j.body.trim().length > 10 && !inventedNumbers(j.body, p.body, change, p.brief).length ? j.body.trim() : p.body;
    const body = cleanPostText(raw, capLang);
    const title = typeof j?.title === "string" && j.title.trim() ? cleanPostText(j.title.trim(), capLang, 58) : p.title;
    const photoIds = old ? parsePhotoIds(old.photoIds, old.photoId) : [];
    const poster = await prisma.poster.create({
      data: { businessId: business.id, ...words, language: posterLang, theme: wishTheme(change) ?? old?.theme ?? BRAND_THEME, photoId: photoIds[0] ?? null, photoIds: JSON.stringify(photoIds) },
    });
    if (p.contentPostId) {
      await prisma.contentPost.update({ where: { id: p.contentPostId }, data: { title, body, posterId: poster.id, mediaUrl: posterJpgUrl(poster.id), thumbUrl: posterJpgUrl(poster.id), ...(channels ? { channels: channelList(channels) } : {}) } });
    }
    return prisma.ownerAsk.update({ where: { id: ask.id }, data: { payload: JSON.stringify({ ...p, title, body, posterId: poster.id, posterUrl: posterUrl(poster.id), ...(p.contentPostId ? { mediaUrl: posterJpgUrl(poster.id), channels, toGoogle: !!channels?.includes("GOOGLE") } : {}), version: (p.version ?? 1) + 1 }) } });
  }
  const p = json<OfferAskPayload>(ask.payload);
  const segs = segmentsFrom(change);
  const segments = segs.length ? segs : EVERYONE.test(change) ? [] : p.segments;
  const pct = /(\d{1,2})\s*%/.exec(change);
  const discountPercent = pct ? Number(pct[1]) : p.discountPercent;
  const rw = await rewriteOffer(business.id, {
    businessName: business.name, sector: business.sector, language: s.messageLanguage,
    draft: `${p.message}\nOwner's change: ${change}`, title: p.title, discountPercent, freebie: p.freebie, segments,
  });
  const audience = await countAudience(business, segments, now);
  return prisma.ownerAsk.update({
    where: { id: ask.id },
    data: { payload: JSON.stringify({ ...p, ...(rw.ok ? { title: rw.title || p.title, message: rw.message } : {}), discountPercent, segments, audience }) },
  });
}

// ── Making things ─────────────────────────────────────────────────────────

async function writePosterWords(business: Business, language: CopyLang, brief: string, postText: string | null, change: string | null, current: PosterWords | null): Promise<PosterWords> {
  const r = await askClaude(business.id, posterPrompt({ businessName: business.name, sector: business.sector, brief, postText, language, change, current }), 300);
  const j = r.ok ? parseJsonObject(r.text) : null;
  const words = cleanPosterWords(j, current?.headline ?? brief.split(/[.:\n]/)[0], language);
  // Nothing the owner didn't say: drop a badge / line with invented numbers.
  const src = [brief, postText ?? "", change ?? "", current ? JSON.stringify(current) : ""];
  if (inventedNumbers(words.badge, ...src).length) words.badge = "";
  if (inventedNumbers(words.subline, ...src).length) words.subline = "";
  if (inventedNumbers(words.headline, ...src).length) words.headline = cleanPosterWords(null, brief.split(/[.:\n]/)[0], language).headline;
  if (inventedNumbers(words.footer, ...src).length) words.footer = cleanPosterWords(null, "", language).footer;
  return words;
}

/** Caption language: the owner's chat language (Hinglish in India), else English. */
const captionLang = (messageLanguage: string | null | undefined): CopyLang => (messageLanguage && messageLanguage !== "en" ? "hinglish" : "en");

/** The photos the owner sent for the next post / offer (oldest first): this batch, at most an hour old. */
async function photoBatch(businessId: string, now: Date) {
  const chat = await prisma.ownerChat.findUnique({ where: { businessId } });
  const since = new Date(Math.max(now.getTime() - PHOTO_TTL_MS, chat?.photosSince?.getTime() ?? 0));
  return prisma.offerMedia.findMany({
    where: { businessId, fromOwnerChat: true, kind: "IMAGE", createdAt: { gt: since } },
    select: { id: true, width: true, height: true, createdAt: true }, orderBy: { createdAt: "asc" }, take: 10,
  });
}

/** Photos used: the next post starts a new batch. */
const clearPhotos = (businessId: string, now: Date) => prisma.ownerChat.update({ where: { businessId }, data: { photosSince: now, lastPhotoId: null, pendingCaption: null } });

/**
 * A poster post's words and picture (WhatsApp and Dashboard → Posts): the
 * caption (GMB Manager's AI when Google is on, else Claude, else the owner's
 * own words) and the poster (owner's photos + brand kit). Nothing is posted.
 */
export async function draftPosterPost(business: Biz, p: { brief: string; poster: boolean; offer: boolean; toGoogle: boolean; photoIds: string[]; change?: string | null }) {
  const s = await getSettings(business);
  const postType: "update" | "offer" = p.offer ? "offer" : "update";
  const capLang = captionLang(s.messageLanguage);
  let title = "", body = "";
  if (p.toGoogle && !p.change) {
    const g = await gmb.generatePost(s, { postType, prompt: p.brief }).catch(() => null);
    if (g?.body) ({ title, body } = g);
  }
  if (!body) {
    const r = await askClaude(business.id, [
      `Write a short Google Business post for "${business.name}", a local ${business.sector.toLowerCase().replace(/_/g, " ")}, from the owner's words. Don't invent prices, dates or offers.`,
      postStyleRules(capLang),
      `Owner's words: ${p.brief}`, ...(p.change ? [`Owner's change: ${p.change}`] : []), 'Reply ONLY with JSON: {"title":"... (max 58 characters)","body":"..."}',
    ].join("\n"), 700);
    const j = r.ok ? parseJsonObject(r.text) : null;
    if (typeof j?.body === "string" && j.body.trim() && !inventedNumbers(j.body, p.brief, p.change ?? "").length) { body = j.body.trim(); title = String(j.title ?? "").trim(); }
  }
  if (!body) body = p.brief; // no AI: the owner's own words
  body = cleanPostText(body, capLang);
  const photos = p.photoIds.length
    ? await prisma.offerMedia.findMany({ where: { id: { in: p.photoIds }, businessId: business.id, kind: "IMAGE" }, select: { id: true, width: true, height: true } })
    : [];
  const ordered = p.photoIds.map((id) => photos.find((ph) => ph.id === id)).filter((x): x is NonNullable<typeof x> => !!x);
  const used = ordered.slice(0, POSTER_MAX_PHOTOS);
  const small = used.find((ph) => isLowRes(ph.width, ph.height));
  let posterId: string | null = null;
  if (p.poster) {
    const posterLang = posterLanguage(`${p.brief} ${p.change ?? ""}`, null);
    const words = await writePosterWords(business, posterLang, p.brief, body, p.change ?? null, null);
    const poster = await prisma.poster.create({
      data: { businessId: business.id, ...words, language: posterLang, theme: wishTheme(`${p.brief} ${p.change ?? ""}`) ?? BRAND_THEME, photoId: used[0]?.id ?? null, photoIds: JSON.stringify(used.map((ph) => ph.id)) },
    });
    posterId = poster.id;
  }
  return {
    postType, title: cleanPostText(cleanOfferText(title || p.brief, 58), capLang, 58), body: body.slice(0, 1500), posterId,
    photosSent: ordered.length, photosUsed: posterId ? used.length : 0, lowRes: posterId && small ? `${small.width}×${small.height}` : null,
  };
}

async function makePost(ctx: OwnerCtx, intent: Extract<Intent, { kind: "google_post" }>, lang: OwnerLang, opts: { posterOnly?: boolean } = {}) {
  const { business, now } = ctx;
  // Where it can go: every connected channel, narrowed by "sirf Instagram pe" etc.
  const { conns } = await socialSetup(business);
  const wish = channelWish(ctx.text);
  let channels: Channel[] = opts.posterOnly ? [] : pickChannels(conns.channels, wish);
  // Instagram needs a picture: a text-only post skips it.
  if (!intent.poster) channels = channels.filter((c) => c !== "INSTAGRAM");
  const missing = opts.posterOnly ? [] : missingWished(conns.channels, wish);
  const toGoogle = channels.includes("GOOGLE");
  await reply(ctx, say(lang, "Bana raha hoon… 1 minute.", "On it… about a minute."));
  const photos = await photoBatch(business.id, now);
  const d = await draftPosterPost(business, { brief: intent.brief, poster: intent.poster, offer: intent.offer, toGoogle, photoIds: photos.map((ph) => ph.id) });
  const loc = business.locations[0];
  const mediaUrl = d.posterId ? posterJpgUrl(d.posterId) : null;
  const post = await prisma.contentPost.create({
    data: {
      businessId: business.id, source: "WHATSAPP", ownerPhone: ctx.from, brief: intent.brief.slice(0, 3000), mediaKind: d.posterId ? "POSTER" : "NONE",
      posterId: d.posterId, mediaUrl, thumbUrl: mediaUrl, title: d.title, body: d.body, postType: d.postType, ctaUrl: loc?.bookingUrl ?? null,
      channels: channelList(channels), status: "READY",
    },
  });
  const payload: PostAskPayload = {
    brief: intent.brief, postType: d.postType, title: d.title, body: d.body,
    posterId: d.posterId, posterUrl: d.posterId ? posterUrl(d.posterId) : null, ctaUrl: loc?.bookingUrl ?? null, toGoogle,
    version: 1, photosSent: d.photosSent, photosUsed: d.photosUsed, lowRes: d.lowRes,
    contentPostId: post.id, channels, missing, mediaKind: d.posterId ? "POSTER" : "NONE", mediaUrl,
  };
  const { ask } = await createAsk(business.id, "GOOGLE_POST", payload, now);
  await prisma.contentPost.update({ where: { id: post.id }, data: { askId: ask.id } });
  if (photos.length) await clearPhotos(business.id, now);
  await presentAsk(business, ctx.location, ctx.from, ask, lang, now);
}

/** Ask payload for a ContentPost (desk → owner, and AI posts when ready). */
function payloadFor(post: ContentPost, version = 1): PostAskPayload {
  const channels = parseChannelList(post.channels);
  return {
    brief: post.brief, postType: post.postType === "offer" ? "offer" : "update", title: post.title, body: post.body,
    posterId: post.posterId, posterUrl: post.posterId ? posterUrl(post.posterId) : null, ctaUrl: post.ctaUrl, toGoogle: channels.includes("GOOGLE"),
    contentPostId: post.id, channels, mediaKind: post.mediaKind as PostAskPayload["mediaKind"], mediaUrl: post.mediaUrl, thumbUrl: post.thumbUrl, hashtags: post.hashtags, version,
  };
}

/** Dashboard → Posts: "Send to owner" — the owner gets the post on WhatsApp with Haan / Badlo / Na. */
export async function askOwnerAboutPost(postId: string): Promise<{ ok: boolean; error?: string }> {
  const post = await prisma.contentPost.findUniqueOrThrow({ where: { id: postId } });
  const business = await loadBiz(post.businessId);
  const to = await ownerTarget(business);
  if (!to) return { ok: false, error: "No owner WhatsApp number (Growth AI → Settings, or the owner's login mobile)." };
  const lang = await langFor(business);
  const now = new Date();
  const { ask } = await createAsk(business.id, "GOOGLE_POST", payloadFor(post), now);
  await prisma.contentPost.update({ where: { id: post.id }, data: { askId: ask.id, ownerPhone: waDigits(to) } });
  const sent = await presentAsk(business, business.locations[0] ?? null, waDigits(to), ask, lang, now);
  // Outside the owner's 24-hour WhatsApp window only templates go through.
  return sent ? { ok: true } : { ok: false, error: "The owner hasn't written on WhatsApp in the last 24 hours, so WhatsApp won't deliver it. Ask them to send \"hi\" first, or publish from here." };
}

/** Dashboard → Posts: "Run an ad" — Ads Manager drafts it from the post and checks with the owner on WhatsApp. */
export async function startAdForPost(postId: string, p: { dailyBudget: number | null; area: string | null }): Promise<{ ok: boolean; error?: string }> {
  const post = await prisma.contentPost.findUniqueOrThrow({ where: { id: postId } });
  const business = await loadBiz(post.businessId);
  if (!hasAds(business)) return { ok: false, error: "Facebook/Instagram ads (Ads Manager) aren't in this plan." };
  const to = await ownerTarget(business);
  if (!to) return { ok: false, error: "No owner WhatsApp number to confirm the ad with." };
  const video = post.mediaKind === "AI_VIDEO";
  const pin = business.brandLat != null && business.brandLng != null ? { lat: business.brandLat, lng: business.brandLng, label: business.brandAddress ?? business.name } : null;
  try {
    await adFromPost(business.id, {
      ownerPhone: waDigits(to), text: captionFor("FACEBOOK", { body: post.body, hashtags: post.hashtags, ctaUrl: null }).slice(0, 3000), headline: post.title || null, offer: post.title || null,
      imageUrl: video ? post.thumbUrl : post.mediaUrl, videoUrl: video ? post.mediaUrl : null, dailyBudget: p.dailyBudget, area: p.area, location: pin,
    });
    await prisma.ownerChat.upsert({ where: { businessId: business.id }, create: { businessId: business.id, phone: waDigits(to), adsUntil: new Date(Date.now() + 2 * 60 * 60 * 1000) }, update: { adsUntil: new Date(Date.now() + 2 * 60 * 60 * 1000) } });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof AdsError ? err.message : "Ads Manager didn't answer." };
  }
}

/**
 * "Google post banao" while Google Profile isn't connected: ask first
 * (poster only, or not now) instead of making it and saying so at the end.
 */
async function askGmbMissing(ctx: OwnerCtx, intent: Extract<Intent, { kind: "google_post" }>, lang: OwnerLang) {
  const { business, now } = ctx;
  await prisma.ownerChat.update({ where: { businessId: business.id }, data: { pendingPost: JSON.stringify(intent), pendingPostAt: now } });
  const hint = say(lang, "\n\n(Facebook / Instagram jodne ke liye \"connections\" likhiye.)", "\n\n(To connect Facebook / Instagram, write \"connections\".)");
  await reply(ctx, gmbMissingText(lang, liveTools(business).includes("GMB")) + hint, { buttons: gmbMissingButtons(lang) });
}

/** The owner's answer to the Google-not-connected question (button or "haan"/"na"). true = handled. */
async function answerGmbMissing(ctx: OwnerCtx, yes: boolean, lang: OwnerLang) {
  const { business, now } = ctx;
  const chat = await prisma.ownerChat.findUnique({ where: { businessId: business.id } });
  const fresh = chat?.pendingPost && chat.pendingPostAt && now.getTime() - chat.pendingPostAt.getTime() < PENDING_POST_MS;
  await prisma.ownerChat.update({ where: { businessId: business.id }, data: { pendingPost: null, pendingPostAt: null } });
  if (!fresh) { await reply(ctx, say(lang, "Ye sawaal purana ho gaya. Dobara likhiye, jaise \"poster banao: weekend offer\".", "That question has expired. Just ask again, e.g. \"make a poster: weekend offer\".")); return true; }
  if (!yes) { await reply(ctx, say(lang, "Theek hai, kuch nahi banaya. Google Profile judte hi \"Google post banao …\" likhiye.", "OK, nothing made. Once Google Profile is connected, write \"make a Google post …\".")); return true; }
  const intent = json<Extract<Intent, { kind: "google_post" }>>(chat!.pendingPost!);
  await makePost(ctx, { ...intent, poster: true }, lang, { posterOnly: true });
  return true;
}

/** The owner's latest video (this batch, at most an hour old), for an AI video made from it. */
async function ownerVideo(businessId: string, now: Date) {
  const chat = await prisma.ownerChat.findUnique({ where: { businessId } });
  const since = new Date(Math.max(now.getTime() - PHOTO_TTL_MS, chat?.photosSince?.getTime() ?? 0));
  return prisma.offerMedia.findFirst({ where: { businessId, fromOwnerChat: true, kind: "VIDEO", createdAt: { gt: since } }, orderBy: { createdAt: "desc" }, select: { id: true } });
}

/** "post banao: …" / "video banao: …" → AI Video Studio, with the brand kit and the owner's photos / video. */
async function makeStudioPost(ctx: OwnerCtx, media: "AI_PHOTO" | "AI_VIDEO", brief: string, lang: OwnerLang) {
  const { business, now } = ctx;
  const { conns, studio } = await socialSetup(business);
  if (!studio) {
    await reply(ctx, media === "AI_VIDEO"
      ? say(lang, "AI Video Studio aapke package mein nahi hai (ya abhi setup nahi hua). Tab tak poster bana sakta hoon: \"poster banao: …\".", "AI Video Studio isn't in your package (or isn't set up yet). I can make a poster meanwhile: \"make a poster: …\".")
      : say(lang, "AI Video Studio aapke package mein nahi hai, isliye poster bana raha hoon.", "AI Video Studio isn't in your package, so I'm making a poster instead."));
    if (media === "AI_PHOTO") await makePost(ctx, { kind: "google_post", brief, poster: true, offer: /\b(offer|discount|off)\b|%/i.test(brief) }, lang);
    return;
  }
  const wish = channelWish(ctx.text);
  const channels = pickChannels(conns.channels, wish);
  const missing = missingWished(conns.channels, wish);
  const photos = await photoBatch(business.id, now);
  const video = media === "AI_VIDEO" ? await ownerVideo(business.id, now) : null;
  await reply(ctx, studioStartedText(lang, media, photos.length, !!video) + (missing.length ? say(lang, `\n⚠️ ${missing.join(", ")} abhi juda nahi hai ("connections" likhiye).`, `\n⚠️ ${missing.join(", ")} isn't connected yet (write "connections").`) : ""));
  try {
    await startStudioPost({ business, kind: media, brief, photoIds: photos.map((ph) => ph.id), videoMediaId: video?.id ?? null, channels, source: "WHATSAPP", ownerPhone: ctx.from });
    if (photos.length || video) await clearPhotos(business.id, now);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await logEvent({ businessId: business.id, source: "SOCIAL", level: "ERROR", message: "Owner assistant: AI Video Studio job failed to start", meta: { error: msg } });
    await reply(ctx, say(lang, `⚠️ AI Studio shuru nahi ho paaya: ${msg.slice(0, 160)}. "poster banao: ${brief.slice(0, 40)}" likh ke poster bana sakte hain.`, `⚠️ AI Studio couldn't start: ${msg.slice(0, 160)}. Write "make a poster: ${brief.slice(0, 40)}" for a poster instead.`));
  }
}

/** "connections": what's connected, and a link to connect Facebook + Instagram. */
async function showConnections(ctx: OwnerCtx, lang: OwnerLang) {
  const { conns } = await socialSetup(ctx.business);
  const needMeta = !conns.facebook.connected || !conns.instagram.connected || !!conns.error;
  const url = needMeta && metaLoginConfigured() ? connectPageUrl(await signConnect({ b: ctx.business.id, by: "owner:whatsapp", ret: "whatsapp" })) : null;
  await reply(ctx, connectionsText(lang, conns, url));
}

/** "address: …", "website: …", "phone: …", "maps: <link>", "tagline: …" from the owner. */
async function setBrand(ctx: OwnerCtx, intent: Extract<Intent, { kind: "set_brand" }>, lang: OwnerLang) {
  const v = intent.value.trim();
  const data: Record<string, string | number | null> = {};
  if (intent.field === "address") data.brandAddress = v.slice(0, 200);
  if (intent.field === "phone") data.brandPhone = v.slice(0, 30);
  if (intent.field === "website") data.brandWebsite = v.replace(/^https?:\/\//i, "").replace(/\/$/, "").slice(0, 120);
  if (intent.field === "tagline") data.brandTagline = v.slice(0, 120);
  if (intent.field === "maps") {
    const pin = latLngFromMapsUrl(v);
    data.brandMapsUrl = v.slice(0, 500);
    data.brandLat = pin?.lat ?? null;
    data.brandLng = pin?.lng ?? null;
  }
  await prisma.business.update({ where: { id: ctx.business.id }, data });
  const label = { address: "Address", phone: "Phone", website: "Website", tagline: "Tagline", maps: "Google Maps location" }[intent.field];
  const pinNote = intent.field === "maps" && data.brandLat == null ? say(lang, " (link se location pin nahi mila; Google Maps mein \"Share\" wala link bhejiye)", " (couldn't read a pin from that link; send the Google Maps \"Share\" link)") : "";
  await reply(ctx, say(lang, `✅ ${label} save ho gaya${pinNote}. Naye posters, AI posts aur videos pe lagega.`, `✅ ${label} saved${pinNote}. New posters, AI posts and videos will use it.`));
}

async function makeOffer(ctx: OwnerCtx, intent: Extract<Intent, { kind: "create_offer" }>, lang: OwnerLang) {
  const { business, now } = ctx;
  const s = await getSettings(business);
  const rw = await rewriteOffer(business.id, {
    businessName: business.name, sector: business.sector, language: s.messageLanguage,
    draft: intent.brief, discountPercent: intent.discountPercent, freebie: intent.freebie, segments: intent.segments,
  });
  const message = rw.ok ? rw.message : cleanOfferText(intent.brief);
  const title = rw.ok && rw.title ? rw.title : cleanOfferText(intent.discountPercent ? `${intent.discountPercent}% off` : intent.brief, 50);
  const audience = await countAudience(business, intent.segments, now);
  const photoId = (await photoBatch(business.id, now))[0]?.id ?? null;
  const payload: OfferAskPayload = { brief: intent.brief, title, message, discountPercent: intent.discountPercent, freebie: intent.freebie, segments: intent.segments, audience, photoId };
  const { ask } = await createAsk(business.id, "OFFER", payload, now);
  if (photoId) await clearPhotos(business.id, now);
  await presentAsk(business, ctx.location, ctx.from, ask, lang, now);
}

async function adFromLastPost(ctx: OwnerCtx, dailyBudget: number | null, lang: OwnerLang, area: string | null = null) {
  const { business, now } = ctx;
  if (!hasAds(business)) {
    await reply(ctx, say(lang, "Facebook/Instagram ads (Ads Manager) aapke package mein nahi hai. Wayne E Solutions team se baat karein.", "Facebook/Instagram ads (Ads Manager) aren't in your package. Talk to the Wayne E Solutions team."));
    return;
  }
  const chat = await prisma.ownerChat.findUnique({ where: { businessId: business.id } });
  const post = chat?.lastPostAskId ? await prisma.ownerAsk.findUnique({ where: { id: chat.lastPostAskId } }) : null;
  const latest = post && now.getTime() - post.createdAt.getTime() < POST_FOR_AD_MS ? post
    : await prisma.ownerAsk.findFirst({ where: { businessId: business.id, kind: "GOOGLE_POST", status: { in: ["DONE", "PENDING"] }, createdAt: { gt: new Date(now.getTime() - POST_FOR_AD_MS) } }, orderBy: { createdAt: "desc" } });
  if (!latest) {
    await reply(ctx, say(lang, "Pehle ek post/poster banaiye (jaise \"poster banao: weekend 20% off\"), phir likhiye \"iska ad banao ₹500 roz\". Ya seedha likhiye kya advertise karna hai, area aur budget.", "First make a post/poster (e.g. \"make a poster: weekend 20% off\"), then write \"make an ad from this, ₹500 a day\". Or just tell me what to advertise, the area and budget."));
    return;
  }
  const p = json<PostAskPayload>(latest.payload);
  const poster = p.posterId ? await prisma.poster.findUnique({ where: { id: p.posterId } }) : null;
  try {
    const video = p.mediaKind === "AI_VIDEO";
    const pin = business.brandLat != null && business.brandLng != null ? { lat: business.brandLat, lng: business.brandLng, label: business.brandAddress ?? business.name } : null;
    await adFromPost(business.id, {
      ownerPhone: ctx.from, text: p.body.slice(0, 3000), headline: poster?.headline ?? p.title, offer: poster?.badge ? `${poster.badge} — ${poster.headline}` : p.title,
      imageUrl: video ? p.thumbUrl ?? null : p.mediaUrl ?? p.posterUrl, videoUrl: video ? p.mediaUrl ?? null : null, dailyBudget,
      // So Ads Manager doesn't ask again: the area the owner named (Ads Manager geocodes it), and the business's own pin as the fallback.
      area: area ?? null, location: pin,
    });
    // Ads Manager now asks its questions on this chat; the owner's answers go to it.
    await prisma.ownerChat.update({ where: { businessId: business.id }, data: { adsUntil: new Date(now.getTime() + 2 * 60 * 60 * 1000) } });
  } catch (err) {
    const msg = err instanceof AdsError ? err.message : "Ads Manager se baat nahi ho paayi";
    await logEvent({ businessId: business.id, source: "GROWTH", level: "WARN", message: "Owner assistant: ad from post failed", meta: { error: err instanceof Error ? err.message : String(err) } });
    await reply(ctx, say(lang, `⚠️ Ad shuru nahi ho paaya: ${msg}`, `⚠️ Couldn't start the ad: ${msg}`));
  }
}

async function startAdChat(ctx: OwnerCtx, lang: OwnerLang) {
  const { business, now } = ctx;
  if (!hasAds(business)) {
    await reply(ctx, say(lang, "Facebook/Instagram ads (Ads Manager) aapke package mein nahi hai.", "Facebook/Instagram ads (Ads Manager) aren't in your package."));
    return;
  }
  await prisma.ownerChat.update({ where: { businessId: business.id }, data: { adsUntil: new Date(now.getTime() + 2 * 60 * 60 * 1000) } });
  await forwardInbound("WAYNE_ADS", business.id, { from: ctx.from, text: ctx.text, id: String(ctx.raw.id ?? "") }, ctx.raw, ctx.viaLocationId);
}

/** The command list, with only what this business has. */
async function helpFor(business: Biz, lang: OwnerLang) {
  const { conns, studio } = await socialSetup(business);
  return helpText(lang, { gmb: await gmbReady(business), ads: hasAds(business), studio, social: conns.channels.length > 0 });
}

// ── Numbers ───────────────────────────────────────────────────────────────

export async function ownerStats(business: Biz, topic: "customers" | "offers" | "ads" | "reviews" | "all", days: number, now: Date): Promise<StatsNumbers> {
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const st: StatsNumbers = { days };
  if (topic === "customers" || topic === "all") {
    const [total, reachable, newInPeriod, visitsInPeriod, groups] = await Promise.all([
      prisma.customer.count({ where: { businessId: business.id } }),
      prisma.customer.count({ where: { businessId: business.id, optedOut: false, ...marketingConsentFilter(business.country, now) } }),
      prisma.customer.count({ where: { businessId: business.id, firstSeenAt: { gte: since } } }),
      prisma.visit.count({ where: { businessId: business.id, occurredAt: { gte: since } } }),
      prisma.customer.groupBy({ by: ["segment"], where: { businessId: business.id }, _count: { _all: true } }),
    ]);
    st.customers = { total, reachable, newInPeriod, visitsInPeriod, bySegment: Object.fromEntries(groups.map((g) => [g.segment as Segment, g._count._all])) };
  }
  if (topic === "offers" || topic === "all") {
    const offers = await prisma.offer.findMany({ where: { businessId: business.id, sentAt: { gte: since } }, select: { id: true, sentCount: true } });
    const msgs = await prisma.message.findMany({ where: { businessId: business.id, purpose: "OFFER", direction: "OUTBOUND", status: { not: "FAILED" }, createdAt: { gte: since } }, select: { customerId: true, createdAt: true } });
    const firstMsg = new Map<string, Date>();
    for (const m of msgs) if (!firstMsg.has(m.customerId) || m.createdAt < firstMsg.get(m.customerId)!) firstMsg.set(m.customerId, m.createdAt);
    const visits = firstMsg.size ? await prisma.visit.findMany({ where: { businessId: business.id, customerId: { in: Array.from(firstMsg.keys()) }, occurredAt: { gte: since } }, select: { customerId: true, occurredAt: true, amount: true }, orderBy: { occurredAt: "asc" } }) : [];
    const back = new Map<string, number>();
    for (const v of visits) {
      const sent = firstMsg.get(v.customerId)!;
      if (v.occurredAt > sent && v.occurredAt.getTime() - sent.getTime() <= 14 * 24 * 60 * 60 * 1000 && !back.has(v.customerId)) back.set(v.customerId, v.amount ?? 0);
    }
    st.offers = { offers: offers.length, sent: offers.reduce((n, o) => n + o.sentCount, 0), cameBack: back.size, revenue: Array.from(back.values()).reduce((a, b) => a + b, 0) };
  }
  if (topic === "reviews" || topic === "all") {
    const rated = await prisma.visit.aggregate({ where: { businessId: business.id, ratedAt: { gte: since }, rating: { not: null } }, _count: { rating: true }, _avg: { rating: true } });
    let googleWaiting: number | null = null;
    if (await gmbReady(business)) googleWaiting = await gmb.unrepliedReviews(await getSettings(business)).then((r) => r.length).catch(() => null);
    st.reviews = { googleWaiting, ratings: rated._count.rating, avgRating: rated._avg.rating };
  }
  if (topic === "ads" || topic === "all") {
    if (!hasAds(business)) st.ads = topic === "ads" ? null : undefined;
    else st.ads = await adsSummary(business.id, days).then((a) => ({ spend: a.spend, leads: a.leads, cpl: a.cpl, won: a.won, activeCampaigns: a.activeCampaigns })).catch((e) => ({ error: e instanceof Error ? e.message.slice(0, 80) : "error" }));
  }
  return st;
}

// ── Photos the owner sends ────────────────────────────────────────────────

type SavedPhoto = { id: string; createdAt: Date; width: number | null; height: number | null; mime: string; bytes: Uint8Array };

async function saveOwnerPhoto(ctx: OwnerCtx, mediaId: string, opts: { forBatch: boolean }): Promise<SavedPhoto | null> {
  const sender = ownerWhatsAppSender(ctx.location, ctx.business);
  if (!sender) return null;
  const graph = `https://graph.facebook.com/${process.env.WHATSAPP_GRAPH_VERSION || "v21.0"}`;
  try {
    const meta = await fetch(`${graph}/${mediaId}`, { headers: { authorization: `Bearer ${sender.accessToken}` } });
    const info = (await meta.json().catch(() => ({}))) as { url?: string };
    if (!meta.ok || !info.url) return null;
    const file = await fetch(info.url, { headers: { authorization: `Bearer ${sender.accessToken}` } });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = sniffMime(bytes);
    const ok = mime ? checkMedia(mime, bytes.length) : null;
    if (!mime || !ok?.ok || ok.kind !== "IMAGE") return null;
    const size = imageSize(bytes);
    const m = await prisma.offerMedia.create({
      data: { businessId: ctx.business.id, kind: "IMAGE", mimeType: mime, size: bytes.length, data: Buffer.from(bytes), fromOwnerChat: opts.forBatch, width: size?.width ?? null, height: size?.height ?? null },
      select: { id: true, createdAt: true },
    });
    if (opts.forBatch) await prisma.ownerChat.update({ where: { businessId: ctx.business.id }, data: { lastPhotoId: m.id, lastPhotoAt: ctx.now } });
    return { id: m.id, createdAt: m.createdAt, width: size?.width ?? null, height: size?.height ?? null, mime, bytes };
  } catch (err) {
    await logEvent({ businessId: ctx.business.id, source: "WHATSAPP", level: "WARN", message: "Owner assistant: could not save the owner's photo", meta: { error: err instanceof Error ? err.message : String(err) } });
    return null;
  }
}

/**
 * Where the faces are, so the poster crops around them and never puts words
 * on them (bug: groom's head cut, badge on the bride's face). Claude reads
 * the photo; without an AI key the poster keeps the upper part (DEFAULT_FOCUS).
 */
async function detectFocus(businessId: string, photo: SavedPhoto) {
  const r = await askClaudeImage(businessId, [
    "Find every human face in this photo.",
    'Reply ONLY with JSON: {"faces":[{"x":0.41,"y":0.18,"w":0.12,"h":0.15}]} where x,y is the top-left corner and w,h the size of each face box, as fractions (0–1) of the photo width and height.',
    'If there is no face, reply {"faces":[]}.',
  ].join("\n"), { mime: photo.mime, data: photo.bytes }, 300);
  const focus = r.ok ? focusFromFaces(parseJsonObject(r.text)) : null;
  if (focus) await prisma.offerMedia.update({ where: { id: photo.id }, data: { focus: JSON.stringify(focus) } });
}

/** A photo (or an image sent as a Document) from the owner. true = handled. */
async function handleOwnerPhoto(ctx: OwnerCtx, mediaId: string | undefined, lang: OwnerLang): Promise<boolean> {
  const { business, text } = ctx;
  if (isLogoCaption(text)) {
    const logo = mediaId ? await saveOwnerPhoto(ctx, mediaId, { forBatch: false }) : null;
    if (!logo) { await reply(ctx, say(lang, "Logo save nahi ho paaya (PNG/JPG, 5 MB tak bhejiye).", "Couldn't save the logo (send a PNG/JPG up to 5 MB).")); return true; }
    await prisma.business.update({ where: { id: business.id }, data: { brandLogoMediaId: logo.id } });
    await reply(ctx, say(lang, "✅ Logo save ho gaya. Ab har naye poster pe lagega.", "✅ Logo saved. It goes on every new poster."));
    return true;
  }
  const saved = mediaId ? await saveOwnerPhoto(ctx, mediaId, { forBatch: true }) : null;
  if (!saved) { await reply(ctx, say(lang, "Photo save nahi ho paayi (JPG/PNG, 5 MB tak bhejiye).", "Couldn't save that photo (send a JPG/PNG up to 5 MB).")); return true; }
  // An album puts its caption on one photo only: keep it for the batch's single answer.
  if (text) await prisma.ownerChat.update({ where: { businessId: business.id }, data: { pendingCaption: text.slice(0, 1000) } });
  if (ctx.morePhotosFollow) { await detectFocus(business.id, saved).catch(() => undefined); return true; }
  // Find the faces while the rest of the album arrives.
  await Promise.all([detectFocus(business.id, saved).catch(() => undefined), sleep(PHOTO_DEBOUNCE_MS)]);
  const newer = await prisma.offerMedia.count({ where: { businessId: business.id, fromOwnerChat: true, createdAt: { gt: saved.createdAt } } });
  if (newer) return true; // a later photo of this batch answers for all of them
  const chat = await prisma.ownerChat.findUnique({ where: { businessId: business.id } });
  const caption = chat?.pendingCaption ?? null;
  if (caption) await prisma.ownerChat.update({ where: { businessId: business.id }, data: { pendingCaption: null } });
  const batchCtx = { ...ctx, text: caption, now: new Date() };
  const intent = caption ? await classify(batchCtx, caption) : null;
  if (intent && intent.kind !== "unknown" && (await runIntent(batchCtx, intent, lang))) return true;
  const photos = await photoBatch(business.id, batchCtx.now);
  const n = Math.max(1, photos.length);
  const small = photos.find((ph) => isLowRes(ph.width, ph.height));
  const lines = [
    n === 1
      ? say(lang, "Photo mil gayi 👍", "Got the photo 👍")
      : say(lang, `${n} photos mil gayi 👍${n > POSTER_MAX_PHOTOS ? ` (poster pe pehli ${POSTER_MAX_PHOTOS} lagengi)` : " Dono poster pe lagengi."}`, `Got ${n} photos 👍${n > POSTER_MAX_PHOTOS ? ` (the poster uses the first ${POSTER_MAX_PHOTOS})` : " Both will go on the poster."}`),
    ...(small ? [lowResLine(lang, `${small.width}×${small.height}`)] : []),
    say(lang, "Inse kya banaun? Likhiye: \"poster banao: <kya likhna hai>\" ya \"offer bhejo: <offer>\".", "What should I make? Write: \"make a poster: <what to say>\" or \"send an offer: <offer>\"."),
  ];
  await sendOwner(business, ctx.location, ctx.from, { body: lines.join("\n") }, batchCtx.now);
  return true;
}

/** A video from the owner: kept for the next "video banao" (AI Video Studio uses it with its own sound). */
async function handleOwnerVideo(ctx: OwnerCtx, mediaId: string | undefined, lang: OwnerLang): Promise<boolean> {
  const { business } = ctx;
  const sender = ownerWhatsAppSender(ctx.location, business);
  let saved = false;
  if (sender && mediaId) {
    try {
      const graph = `https://graph.facebook.com/${process.env.WHATSAPP_GRAPH_VERSION || "v21.0"}`;
      const meta = await fetch(`${graph}/${mediaId}`, { headers: { authorization: `Bearer ${sender.accessToken}` } });
      const info = (await meta.json().catch(() => ({}))) as { url?: string };
      if (meta.ok && info.url) {
        const bytes = new Uint8Array(await (await fetch(info.url, { headers: { authorization: `Bearer ${sender.accessToken}` } })).arrayBuffer());
        const mime = sniffMime(bytes);
        const ok = mime ? checkMedia(mime, bytes.length) : null;
        if (mime && ok?.ok && ok.kind === "VIDEO") {
          await prisma.offerMedia.create({ data: { businessId: business.id, kind: "VIDEO", mimeType: mime, size: bytes.length, data: Buffer.from(bytes), fromOwnerChat: true } });
          saved = true;
        }
      }
    } catch (err) {
      await logEvent({ businessId: business.id, source: "WHATSAPP", level: "WARN", message: "Owner assistant: could not save the owner's video", meta: { error: err instanceof Error ? err.message : String(err) } });
    }
  }
  if (!saved) { await reply(ctx, say(lang, "Video save nahi ho paaya (MP4, 16 MB tak bhejiye).", "Couldn't save that video (send an MP4 up to 16 MB).")); return true; }
  const intent = ctx.text ? await classify(ctx, ctx.text) : null;
  if (intent && intent.kind !== "unknown" && (await runIntent(ctx, intent, lang))) return true;
  await reply(ctx, say(lang, "Video mil gaya 👍 Isse kya banaun? Likhiye: \"video banao: <kya dikhana hai>\" (logo, text aur music ke saath Reel banegi).", "Got the video 👍 What should I make? Write: \"make a video: <what to show>\" (a Reel with your logo, text and music)."));
  return true;
}

// ── The router ────────────────────────────────────────────────────────────

async function classify(ctx: OwnerCtx, text: string): Promise<Intent> {
  const rule = ruleIntent(text);
  if (rule) return rule;
  if (text.trim().length < 6) return { kind: "unknown" };
  const r = await askClaude(ctx.business.id, intentPrompt(text, ctx.business.name, ctx.business.sector), 250);
  return r.ok ? parseIntent(parseJsonObject(r.text), text) : { kind: "unknown" };
}

async function runIntent(ctx: OwnerCtx, intent: Intent, lang: OwnerLang): Promise<boolean> {
  const { business, now } = ctx;
  switch (intent.kind) {
    case "help":
      await reply(ctx, await helpFor(business, lang));
      return true;
    case "stats": {
      const s = await getSettings(business);
      await reply(ctx, statsText(lang, await ownerStats(business, intent.topic, intent.days, now), s.currency));
      return true;
    }
    case "create_offer": await makeOffer(ctx, intent, lang); return true;
    case "google_post": {
      const { conns, studio } = await socialSetup(business);
      // "post banao" / "photo banao" → AI Video Studio's designed post; "poster banao" (or no Studio) → our poster.
      if (studio && intent.poster && !/\bposter\b/i.test(ctx.text ?? "")) { await makeStudioPost(ctx, "AI_PHOTO", intent.brief, lang); return true; }
      if (wantsGoogle(ctx.text) && !conns.channels.length) await askGmbMissing(ctx, intent, lang);
      else await makePost(ctx, intent, lang);
      return true;
    }
    case "make_media": await makeStudioPost(ctx, intent.media, intent.brief, lang); return true;
    case "connections": await showConnections(ctx, lang); return true;
    case "set_brand": await setBrand(ctx, intent, lang); return true;
    case "ad_from_post": await adFromLastPost(ctx, intent.dailyBudget, lang, intent.area ?? null); return true;
    case "create_ad": await startAdChat(ctx, lang); return true;
    case "reviews": {
      const waiting = (await pendingAsks(business.id, now)).filter((a) => a.kind === "REVIEW_REPLY");
      if (!waiting.length) { await reply(ctx, say(lang, "Koi Google review jawab ka intezaar nahi kar raha. Naya review aate hi main bhej dunga.", "No Google reviews are waiting. I'll send new ones as they come in.")); return true; }
      for (const a of waiting.slice(0, 3)) await presentAsk(business, ctx.location, ctx.from, a, lang, now);
      return true;
    }
    default: return false;
  }
}

/**
 * Before the morning-plan replies ("1 3", ALL, SKIP): buttons, an open ad chat,
 * "Badlo" follow-ups and Haan / Na / Badlo for an ask.
 * After them: the owner's commands. Returns true when handled.
 */
export async function handleOwnerMessage(ctx: OwnerCtx, phase: "before-brief" | "after-brief"): Promise<boolean> {
  const { business, now, text, buttonId } = ctx;
  const lang = await langFor(business);

  if (phase === "before-brief") {
    const chat = await touchOwnerChat(business.id, ctx.from, now);
    const adsLive = hasAds(business);
    // 1. Ads Manager's own buttons (ad preview, alerts).
    if (isAdsButton(buttonId)) {
      if (!adsLive) return false;
      await forwardInbound("WAYNE_ADS", business.id, { from: ctx.from, text, id: String(ctx.raw.id ?? "") }, ctx.raw, ctx.viaLocationId);
      return true;
    }
    // 2. Our buttons.
    if (buttonId === "ld:gmb:poster" || buttonId === "ld:gmb:cancel") return answerGmbMissing(ctx, buttonId === "ld:gmb:poster", lang);
    const btn = askFromButton(buttonId);
    if (btn) {
      const ask = await prisma.ownerAsk.findFirst({ where: { id: btn.askId, businessId: business.id } });
      if (ask) await decide(ctx, ask, btn.decision, null, lang);
      return true;
    }
    // 3. An open ad chat: the owner's answers go to Ads Manager (clear commands and "menu" stay here).
    if (adsLive && chat.adsUntil && chat.adsUntil > now) {
      if (isAdsEscape(text)) {
        await prisma.ownerChat.update({ where: { businessId: business.id }, data: { adsUntil: null } });
        await reply(ctx, await helpFor(business, lang));
        return true;
      }
      const rule = ruleIntent(text);
      const ask = parseAskReply(text);
      const ownCommand = rule && ["stats", "create_offer", "google_post", "help", "reviews"].includes(rule.kind);
      if (!ownCommand && !(ask && ask.no != null)) {
        await forwardInbound("WAYNE_ADS", business.id, { from: ctx.from, text, id: String(ctx.raw.id ?? "") }, ctx.raw, ctx.viaLocationId);
        return true;
      }
    }
    // 4. A photo (or an image sent as a Document, uncompressed): keep it for the next post / offer.
    const type = String(ctx.raw.type ?? "");
    const doc = ctx.raw.document as { id?: string; mime_type?: string } | undefined;
    if (type === "image" || (type === "document" && /^image\//i.test(doc?.mime_type ?? ""))) {
      const mediaId = type === "image" ? (ctx.raw.image as { id?: string } | undefined)?.id : doc?.id;
      return handleOwnerPhoto(ctx, mediaId, lang);
    }
    if (type === "video" || (type === "document" && /^video\//i.test(doc?.mime_type ?? ""))) {
      const mediaId = type === "video" ? (ctx.raw.video as { id?: string } | undefined)?.id : doc?.id;
      return handleOwnerVideo(ctx, mediaId, lang);
    }
    // Typed answer to the Google-not-connected question.
    if (chat.pendingPost && chat.pendingPostAt && now.getTime() - chat.pendingPostAt.getTime() < PENDING_POST_MS && text) {
      const a = parseAskReply(text);
      if ((a && a.no == null && a.decision !== "EDIT") || /^(sirf )?poster( banao| bana do)?$/i.test(text.trim())) return answerGmbMissing(ctx, !a || a.decision === "YES", lang);
    }
    // 5. "Badlo" was pressed: this message is the change.
    if (chat.editingAskId && text && !parseAskReply(text)) {
      const ask = await prisma.ownerAsk.findFirst({ where: { id: chat.editingAskId, businessId: business.id } });
      await prisma.ownerChat.update({ where: { businessId: business.id }, data: { editingAskId: null } });
      if (ask) { await decide(ctx, ask, "EDIT", text, lang); return true; }
    }
    // 6. Haan / Na / Badlo for an ask.
    const ar = parseAskReply(text);
    if (ar) {
      const pending = await pendingAsks(business.id, now);
      const target = ar.no != null ? await prisma.ownerAsk.findUnique({ where: { businessId_no: { businessId: business.id, no: ar.no } } }) : pending[0] ?? null;
      if (!target) return false; // maybe the morning plan's "no" / nothing waiting
      // A bare "na" right after the morning plan is the plan's SKIP, not an old ask's.
      if (ar.no == null && ar.decision === "NO" && now.getTime() - target.createdAt.getTime() > FRESH_ASK_MS) return false;
      await decide(ctx, target, ar.decision, ar.text, lang);
      if (ar.no == null && pending.length > 1) {
        const rest = pending.filter((a) => a.id !== target.id).slice(0, 5).map((a) => `#${a.no}`).join(", ");
        await reply(ctx, say(lang, `Ye #${target.no} ke liye tha. Abhi bhi pending: ${rest} (jaise "haan ${pending.find((a) => a.id !== target.id)!.no}").`, `That was for #${target.no}. Still waiting: ${rest} (e.g. "yes ${pending.find((a) => a.id !== target.id)!.no}").`));
      }
      return true;
    }
    return false;
  }

  // after-brief: commands
  if (!text) return false;
  const intent = await classify(ctx, text);
  return runIntent(ctx, intent, lang);
}

/**
 * The owner's chat row, safe when two messages arrive at once (an album of
 * photos): the losing upsert hits the unique key, so it retries as an update
 * (bug 10 Dec 2026: that error sent the owner the "Inbox" explanation).
 */
async function touchOwnerChat(businessId: string, phone: string, now: Date) {
  try {
    return await prisma.ownerChat.upsert({ where: { businessId }, create: { businessId, phone, lastInboundAt: now }, update: { phone, lastInboundAt: now } });
  } catch (err) {
    if (String((err as { code?: string })?.code) !== "P2002") throw err;
    return prisma.ownerChat.update({ where: { businessId }, data: { phone, lastInboundAt: now } });
  }
}

/**
 * The owner wrote something the assistant didn't get (and no tool claimed
 * it). Help, instead of the "your messages don't show in the Inbox" note,
 * which confused owners (bug 10 Dec 2026).
 */
export async function replyNotUnderstood(ctx: OwnerCtx) {
  const lang = await langFor(ctx.business);
  const type = String(ctx.raw.type ?? "text");
  const head = type === "text" || type === "interactive" || type === "button"
    ? say(lang, "Ye samajh nahi aaya. Aap aise likh sakte hain:", "I didn't get that. You can write things like:")
    : say(lang, "Abhi main photos aur text messages hi samajh sakta hoon. Aap aise likh sakte hain:", "For now I understand photos and text messages. You can write things like:");
  const help = (await helpFor(ctx.business, lang)).split("\n").slice(1).join("\n");
  return reply(ctx, `${head}\n${help}`);
}

/** Owner phone check + context for the webhook. null = not the owner. */
export async function ownerCtxFor(
  location: Location & { business: Business }, from: string, text: string | null, buttonId: string | null, raw: Record<string, unknown>, viaLocationId: string | null, now = new Date(),
): Promise<OwnerCtx | null> {
  const business = await prisma.business.findUnique({ where: { id: location.businessId }, include: { locations: { orderBy: { createdAt: "asc" } } } });
  if (!business || business.status === "SUSPENDED") return null;
  if (!(await isOwnerPhone(business, from))) return null;
  return { business, location, from: waDigits(normalizePhone(from, business.country) ?? from), text, buttonId, raw, viaLocationId, now };
}

/**
 * An AI photo / video the owner asked for on WhatsApp is ready (or failed):
 * show it with Haan / Badlo / Na. A remake ("Badlo") updates the same ask.
 */
setStudioDoneHandler(async (post, ok) => {
  if (post.source !== "WHATSAPP" || !post.ownerPhone) return;
  const business = await loadBiz(post.businessId);
  const lang = await langFor(business);
  const loc = business.locations[0] ?? null;
  const now = new Date();
  const video = post.mediaKind === "AI_VIDEO";
  if (!ok) {
    if (post.askId) await prisma.ownerAsk.updateMany({ where: { id: post.askId, status: "PENDING" }, data: { status: "FAILED", result: post.error?.slice(0, 500) ?? null } });
    await sendOwner(business, loc, post.ownerPhone, {
      body: say(lang, `⚠️ AI ${video ? "video" : "post"} nahi ban paaya: ${(post.error ?? "").slice(0, 160)}. Dobara likhiye, ya "poster banao: ${post.brief.slice(0, 40)}" se poster bana sakte hain.`,
        `⚠️ The AI ${video ? "video" : "post"} couldn't be made: ${(post.error ?? "").slice(0, 160)}. Try again, or write "make a poster: ${post.brief.slice(0, 40)}".`),
    }, now);
    return;
  }
  const base = payloadFor(post);
  const existing = post.askId ? await prisma.ownerAsk.findUnique({ where: { id: post.askId } }) : null;
  let ask: OwnerAsk;
  if (existing && existing.status === "PENDING") {
    const prev = json<PostAskPayload>(existing.payload);
    ask = await prisma.ownerAsk.update({ where: { id: existing.id }, data: { payload: JSON.stringify({ ...base, missing: prev.missing, version: (prev.version ?? 1) + 1 }), expiresAt: new Date(now.getTime() + ASK_TTL_MS) } });
  } else {
    ({ ask } = await createAsk(business.id, "GOOGLE_POST", base, now));
    await prisma.contentPost.update({ where: { id: post.id }, data: { askId: ask.id } });
  }
  await prisma.ownerChat.updateMany({ where: { businessId: business.id }, data: { lastPostAskId: ask.id } });
  await presentAsk(business, loc, post.ownerPhone, ask, lang, now);
});
