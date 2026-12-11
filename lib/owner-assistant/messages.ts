/**
 * What the owner reads on WhatsApp (pure, unit-tested). Every action is shown
 * in full before it happens, with Haan / Badlo / Na.
 */
import type { Segment } from "@/lib/types";
import { say, type OwnerLang } from "@/lib/owner-assistant/intent";
import { CHANNEL_LABEL, channelWords, type Channel } from "@/lib/social/channels";

export type ReviewAskPayload = { reviewId: string; reviewer: string | null; stars: number | null; comment: string; reply: string };
export type PostAskPayload = {
  brief: string; postType: "update" | "offer"; title: string; body: string;
  posterId: string | null; posterUrl: string | null; ctaUrl: string | null; toGoogle: boolean;
  /** 1 on the first preview, +1 on every "Badlo" (bug: still "#1" after a change). */
  version?: number;
  /** Photos the owner sent / put on the poster (bug: 2 sent, 1 used, no word about it). */
  photosSent?: number; photosUsed?: number;
  /** "640×480" when a photo is too small for a sharp poster. */
  lowRes?: string | null;
  // ── Social posting (Dec 2026). Old asks have none of these: Google only. ──
  /** The ContentPost behind this ask (lib/social/posts.ts). */
  contentPostId?: string;
  /** Where it goes on Haan. */
  channels?: Channel[];
  /** Channels the owner asked for that aren't connected yet. */
  missing?: Channel[];
  mediaKind?: "POSTER" | "AI_PHOTO" | "AI_VIDEO" | "NONE";
  /** The finished picture (JPEG) or video (MP4). */
  mediaUrl?: string | null;
  thumbUrl?: string | null;
  hashtags?: string;
};

/** Where an ask's post goes (old asks: Google if toGoogle). */
export const askChannels = (p: Pick<PostAskPayload, "channels" | "toGoogle">): Channel[] => p.channels ?? (p.toGoogle ? ["GOOGLE"] : []);
export type OfferAskPayload = { brief: string; title: string; message: string; discountPercent: number | null; freebie: boolean; segments: Segment[]; audience: number; photoId: string | null };

export const ASK_KINDS = ["REVIEW_REPLY", "GOOGLE_POST", "OFFER"] as const;
export type AskKind = (typeof ASK_KINDS)[number];

const SEG_LABEL: Record<Segment, [string, string]> = {
  NEW: ["naye customers", "new customers"],
  REGULAR: ["regular customers", "regular customers"],
  AT_RISK: ["jo kuch hafton se nahi aaye", "customers who haven't come for a few weeks"],
  DORMANT: ["jo 2 mahine se nahi aaye", "customers who haven't come in 2 months"],
  HIGH_SPENDER: ["sabse zyada kharch karne wale", "your top spenders"],
};

export function audienceLabel(lang: OwnerLang, segments: Segment[], count: number) {
  const who = segments.length ? segments.map((s) => SEG_LABEL[s][lang === "hinglish" ? 0 : 1]).join(" + ") : say(lang, "sab customers jinhe offer bhej sakte hain", "everyone who has agreed to get offers");
  return say(lang, `${who} (${count} log)`, `${who} (${count} people)`);
}

const stars = (n: number | null) => (n && n >= 1 && n <= 5 ? "⭐".repeat(n) : "⭐?");

export function reviewAskText(lang: OwnerLang, no: number, p: ReviewAskPayload) {
  return [
    say(lang, `*Naya Google review* (#${no}) ${stars(p.stars)}`, `*New Google review* (#${no}) ${stars(p.stars)}`),
    `${p.reviewer || say(lang, "Ek customer", "A customer")}: "${p.comment || say(lang, "(sirf rating, koi text nahi)", "(rating only, no text)")}"`,
    "",
    say(lang, "*AI ka jawab:*", "*Suggested reply:*"),
    p.reply,
    "",
    p.stars && p.stars <= 3
      ? say(lang, "Kam rating hai, jaldi jawab dena achha rahega.", "It's a low rating, so a quick reply helps.")
      : say(lang, "Haan dabaiye toh ye jawab Google pe post ho jaayega.", "Tap Yes and this reply is posted on Google."),
  ].join("\n");
}

/** "(#3)" on the first preview, "(#3 · version 2)" after a change. */
export const askNo = (lang: OwnerLang, no: number, version?: number) => (version && version > 1 ? `(#${no} · ${say(lang, "version", "version")} ${version})` : `(#${no})`);

export function lowResLine(lang: OwnerLang, size: string) {
  return say(lang,
    `⚠️ Photo chhoti hai (${size}), poster pe thodi blurry lag sakti hai. Saaf poster ke liye photo *Document* ki tarah bhejiye (WhatsApp tab compress nahi karta).`,
    `⚠️ The photo is small (${size}), so it may look soft on the poster. For a sharp poster, send it as a *Document* (WhatsApp won't compress it).`);
}

export function postAskText(lang: OwnerLang, no: number, p: PostAskPayload) {
  if (p.channels) return socialAskText(lang, no, p);
  const sent = p.photosSent ?? 0, used = p.photosUsed ?? 0;
  return [
    p.toGoogle ? say(lang, `*Google post ready hai* ${askNo(lang, no, p.version)}`, `*Your Google post is ready* ${askNo(lang, no, p.version)}`) : say(lang, `*Poster ready hai* ${askNo(lang, no, p.version)}`, `*Your poster is ready* ${askNo(lang, no, p.version)}`),
    ...(sent > used && used ? [say(lang, `Aapki ${sent} photos mein se ${used} poster pe lagi hain (ek poster pe 2 tak aati hain).`, `${used} of your ${sent} photos are on the poster (it fits up to 2).`)] : []),
    ...(p.lowRes ? [lowResLine(lang, p.lowRes)] : []),
    "",
    ...(p.title ? [`*${p.title}*`] : []),
    p.body,
    "",
    p.toGoogle
      ? say(lang, "Haan = Google pe post (poster ke saath). Badlo = jo badalna ho likhiye (jaise \"blue colour\", \"20% likho\"). Na = cancel.", "Yes = post on Google (with the poster). Change = tell me what to change (e.g. \"blue colours\"). No = cancel.")
      : say(lang, "Haan = poster save ho jaayega, phir ise ad ya offer mein use kar sakte hain. Google pe kuch post *nahi* hoga. Badlo = jo badalna ho likhiye. Na = cancel.", "Yes = the poster is saved for an ad or offer. Nothing is posted on Google. Change = tell me what to change. No = cancel."),
  ].join("\n");
}

/** A post for Google / Facebook / Instagram (poster, AI photo or AI video), shown before it goes anywhere. */
function socialAskText(lang: OwnerLang, no: number, p: PostAskPayload) {
  const cs = p.channels ?? [];
  const sent = p.photosSent ?? 0, used = p.photosUsed ?? 0;
  const what = p.mediaKind === "AI_VIDEO" ? say(lang, "Video", "Your video") : cs.length ? say(lang, "Post", "Your post") : say(lang, "Poster", "Your poster");
  const head = cs.length === 1 && cs[0] === "GOOGLE" && p.mediaKind !== "AI_VIDEO"
    ? say(lang, `*Google post ready hai* ${askNo(lang, no, p.version)}`, `*Your Google post is ready* ${askNo(lang, no, p.version)}`)
    : say(lang, `*${what} ready hai* ${askNo(lang, no, p.version)}`, `*${what} is ready* ${askNo(lang, no, p.version)}`);
  const tags = (p.hashtags ?? "").trim();
  return [
    head,
    ...(p.mediaKind === "POSTER" && sent > used && used ? [say(lang, `Aapki ${sent} photos mein se ${used} poster pe lagi hain (ek poster pe 2 tak aati hain).`, `${used} of your ${sent} photos are on the poster (it fits up to 2).`)] : []),
    ...(p.lowRes ? [lowResLine(lang, p.lowRes)] : []),
    "",
    ...(p.title ? [`*${p.title}*`] : []),
    p.body,
    ...(tags ? ["", tags] : []),
    "",
    cs.length
      ? say(lang, `📍 Kahan jaayega: ${channelWords(cs, "hinglish")}`, `📍 Goes to: ${channelWords(cs, "en")}`)
      : say(lang, "📍 Abhi koi channel (Google / Facebook / Instagram) juda nahi hai, isliye sirf save hoga.", "📍 No channel (Google / Facebook / Instagram) is connected yet, so it will only be saved."),
    ...(p.missing?.length ? [say(lang, `⚠️ ${channelWords(p.missing, "hinglish")} abhi juda nahi hai. Jodne ke liye "connections" likhiye.`, `⚠️ ${channelWords(p.missing, "en")} isn't connected yet. Write "connections" to connect it.`)] : []),
    "",
    cs.length
      ? say(lang, `Haan = ${channelWords(cs, "hinglish")} pe post. Badlo = jo badalna ho likhiye (jaise "chhota likho", "sirf Instagram pe"). Na = cancel.`, `Yes = post on ${channelWords(cs, "en")}. Change = tell me what to change (e.g. "shorter", "only Instagram"). No = cancel.`)
      : say(lang, "Haan = save ho jaayega, phir ise ad ya offer mein use kar sakte hain. Badlo = jo badalna ho likhiye. Na = cancel.", "Yes = it's saved for an ad or offer. Change = tell me what to change. No = cancel."),
  ].join("\n");
}

/** After Haan on a post: it's on its way (Instagram videos take a few minutes). */
export function publishingText(lang: OwnerLang, no: number, cs: Channel[], video: boolean) {
  if (!cs.length) return say(lang, `✅ #${no}: save ho gaya.`, `✅ #${no}: saved.`);
  return say(lang,
    `⏳ #${no}: ${channelWords(cs, "hinglish")} pe post ho raha hai…${video && cs.includes("INSTAGRAM") ? " Instagram video mein 2–5 minute lagte hain." : ""} Ho jaate hi bataunga.`,
    `⏳ #${no}: posting on ${channelWords(cs, "en")}…${video && cs.includes("INSTAGRAM") ? " Instagram videos take 2–5 minutes." : ""} I'll tell you when it's done.`);
}

/** The outcome per channel, with links. */
export function publishResultText(lang: OwnerLang, no: number, cs: Channel[], results: Partial<Record<Channel, { ok: boolean; url?: string | null; error?: string }>>) {
  const ok = cs.filter((c) => results[c]?.ok);
  const bad = cs.filter((c) => !results[c]?.ok);
  const lines = [
    ok.length === cs.length
      ? say(lang, `✅ #${no}: post live ho gaya — ${channelWords(ok, "hinglish")}.`, `✅ #${no}: your post is live on ${channelWords(ok, "en")}.`)
      : ok.length
        ? say(lang, `⚠️ #${no}: ${channelWords(ok, "hinglish")} pe live, lekin ${channelWords(bad, "hinglish")} pe nahi gaya.`, `⚠️ #${no}: live on ${channelWords(ok, "en")}, but not on ${channelWords(bad, "en")}.`)
        : say(lang, `⚠️ #${no}: post kahin nahi gaya.`, `⚠️ #${no}: the post didn't go anywhere.`),
    ...ok.filter((c) => results[c]?.url).map((c) => `${CHANNEL_LABEL[c]}: ${results[c]!.url}`),
    ...bad.map((c) => `${CHANNEL_LABEL[c]}: ${(results[c]?.error ?? say(lang, "pata nahi kyun", "unknown reason")).slice(0, 160)}`),
  ];
  if (bad.length) lines.push(say(lang, `Dobara try karne ke liye "haan ${no}" likhiye (sirf jo reh gaye wahi jaayenge), ya dashboard → Posts.`, `To retry, write "yes ${no}" (only the missing ones go), or dashboard → Posts.`));
  return lines.join("\n");
}

/** "Bana raha hoon" for AI Video Studio. */
export function studioStartedText(lang: OwnerLang, media: "AI_PHOTO" | "AI_VIDEO", photos: number, ownVideo: boolean) {
  const uses = ownVideo ? say(lang, " Aapki video use ho rahi hai.", " Using your video.") : photos ? say(lang, ` Aapki ${photos} photo${photos === 1 ? "" : "s"} use ho rahi hain.`, ` Using your ${photos} photo${photos === 1 ? "" : "s"}.`) : "";
  return media === "AI_VIDEO"
    ? say(lang, `🎬 AI video bana raha hoon (logo, colours aur contact ke saath).${uses} Isme 3–10 minute lagte hain, ready hote hi yahin bhejunga.`, `🎬 Making your AI video (with your logo, colours and contact).${uses} It takes 3–10 minutes; I'll send it here when it's ready.`)
    : say(lang, `🎨 AI post bana raha hoon (logo, colours aur contact ke saath).${uses} 1–3 minute lagenge, ready hote hi yahin bhejunga.`, `🎨 Making your AI post (with your logo, colours and contact).${uses} About 1–3 minutes; I'll send it here when it's ready.`);
}

/**
 * The owner asked for a Google post but Google Profile isn't connected:
 * say so BEFORE making anything (bug: told only at the end), and offer the poster.
 */
export function gmbMissingText(lang: OwnerLang, inBundle: boolean) {
  return [
    say(lang, "Google Profile abhi Loopdesk se *juda nahi hai*, isliye Google pe post nahi ho sakta.", "Your Google Profile *isn't connected* to Loopdesk yet, so I can't post on Google."),
    inBundle
      ? say(lang, "Ye aapke package mein hai, bas connect karna baaki hai. Loopdesk team ko bataiye, woh jod denge.", "It's in your package; it just needs connecting. Ask the Loopdesk team and they'll set it up.")
      : say(lang, "Google Profile aapke package mein nahi hai. Jodna ho toh Loopdesk team se baat kijiye.", "Google Profile isn't in your package. Talk to the Loopdesk team to add it."),
    "",
    say(lang, "Tab tak poster aur caption bana doon? Aap khud Google, Instagram ya WhatsApp pe daal sakte hain.", "Shall I make the poster and caption for now? You can put them on Google, Instagram or WhatsApp yourself."),
  ].join("\n");
}

export const gmbMissingButtons = (lang: OwnerLang) => [
  { id: "ld:gmb:poster", title: say(lang, "Haan, poster banao", "Yes, make poster") },
  { id: "ld:gmb:cancel", title: say(lang, "Rehne do", "Not now") },
];

export function offerAskText(lang: OwnerLang, no: number, p: OfferAskPayload) {
  return [
    say(lang, `*Offer ready hai* (#${no})`, `*Your offer is ready* (#${no})`),
    "",
    `*${p.title}*`,
    p.message,
    "",
    say(lang, `Kisko: ${audienceLabel(lang, p.segments, p.audience)}`, `To: ${audienceLabel(lang, p.segments, p.audience)}`),
    say(lang, "Kab: aapke contact hours mein (customers ko raat ko message nahi jaata).", "When: in your contact hours (never late at night)."),
    "",
    p.audience
      ? say(lang, "Haan = bhej do. Badlo = jo badalna ho likhiye. Na = cancel.", "Yes = send it. Change = tell me what to change. No = cancel.")
      : say(lang, "Abhi koi customer nahi hai jise ye offer jaa sake (sabne YES nahi bola ya list khaali hai).", "Nobody can get this offer yet (no one has agreed to offers, or the list is empty)."),
  ].join("\n");
}

/** Buttons under an ask (WhatsApp: max 3, title max 20 characters). */
export function askButtons(lang: OwnerLang, askId: string, kind: AskKind, toGoogle = true) {
  // A poster that can't go on Google is saved, not "posted" (bug: misleading "Haan, post karo").
  const yes = kind === "REVIEW_REPLY" ? say(lang, "Haan, post karo", "Yes, post it")
    : kind === "OFFER" ? say(lang, "Haan, bhej do", "Yes, send it")
    : toGoogle ? say(lang, "Haan, post karo", "Yes, post it") : say(lang, "Haan, save karo", "Yes, save it");
  return [
    { id: `ld:ask:${askId}:yes`, title: yes },
    { id: `ld:ask:${askId}:edit`, title: say(lang, "Badlo", "Change") },
    { id: `ld:ask:${askId}:no`, title: say(lang, "Na", "No") },
  ];
}

/** Template params for owner_review_reply (outside the 24-hour window). */
export function reviewTemplateParams(businessName: string, no: number, p: ReviewAskPayload) {
  return [businessName, String(p.stars ?? "?"), p.reviewer || "a customer", (p.comment || "(rating only)").slice(0, 300), p.reply.slice(0, 500), String(no)];
}

export type OfferResult = { offers: number; sent: number; cameBack: number; revenue: number };
export type StatsNumbers = {
  days: number;
  customers?: { total: number; reachable: number; newInPeriod: number; visitsInPeriod: number; bySegment: Partial<Record<Segment, number>> };
  offers?: OfferResult;
  reviews?: { googleWaiting: number | null; ratings: number; avgRating: number | null };
  ads?: { spend: number; leads: number; cpl: number | null; won: number; activeCampaigns: number } | { error: string } | null;
};

const periodLabel = (lang: OwnerLang, days: number) => (days === 1 ? say(lang, "aaj", "today") : days === 30 ? say(lang, "pichhle 30 din", "the last 30 days") : say(lang, "pichhle 7 din", "the last 7 days"));
export const inr = (n: number, currency = "INR") => (currency === "INR" ? `₹${Math.round(n).toLocaleString("en-IN")}` : `C$${Math.round(n).toLocaleString("en-CA")}`);

export function statsText(lang: OwnerLang, st: StatsNumbers, currency = "INR") {
  const out = [say(lang, `*Aapka hisaab, ${periodLabel(lang, st.days)}*`, `*Your numbers, ${periodLabel(lang, st.days)}*`)];
  if (st.customers) {
    const c = st.customers;
    out.push("", say(lang, "👥 *Customers*", "👥 *Customers*"),
      say(lang, `Kul ${c.total} customers, jinme ${c.reachable} ko offer bhej sakte hain.`, `${c.total} customers in total; ${c.reachable} can get offers.`),
      say(lang, `${c.newInPeriod} naye jude, ${c.visitsInPeriod} visits/bills.`, `${c.newInPeriod} new, ${c.visitsInPeriod} visits/bills.`));
    const seg = c.bySegment;
    const parts = [
      seg.REGULAR ? say(lang, `${seg.REGULAR} regular`, `${seg.REGULAR} regulars`) : null,
      seg.AT_RISK ? say(lang, `${seg.AT_RISK} log kuch hafton se nahi aaye`, `${seg.AT_RISK} slipping away`) : null,
      seg.DORMANT ? say(lang, `${seg.DORMANT} log 2 mahine se nahi aaye`, `${seg.DORMANT} not seen in 2 months`) : null,
    ].filter(Boolean);
    if (parts.length) out.push(parts.join(", ") + ".");
  }
  if (st.offers) {
    const o = st.offers;
    out.push("", say(lang, "🎁 *Offers*", "🎁 *Offers*"));
    if (!o.offers) out.push(say(lang, "Is dauraan koi offer nahi gaya. Likhiye \"offer banao …\".", "No offers went out. Write \"make an offer …\"."));
    else out.push(
      say(lang, `${o.offers} offer, ${o.sent} customers ko gaye.`, `${o.offers} offer${o.offers === 1 ? "" : "s"}, sent to ${o.sent} customers.`),
      o.cameBack
        ? say(lang, `${o.cameBack} customer offer ke baad 14 din mein wapas aaye${o.revenue ? `, ${inr(o.revenue, currency)} ka bill` : ""}.`, `${o.cameBack} came back within 14 days${o.revenue ? `, ${inr(o.revenue, currency)} in bills` : ""}.`)
        : say(lang, "Abhi tak koi offer ke baad wapas nahi aaya (bill record hone pe dikhega).", "Nobody has come back after it yet (shows once bills are recorded)."),
    );
  }
  if (st.reviews) {
    const r = st.reviews;
    out.push("", "⭐ *Reviews*");
    if (r.ratings) out.push(say(lang, `${r.ratings} customers ne rating di, average ${r.avgRating?.toFixed(1)}.`, `${r.ratings} ratings, average ${r.avgRating?.toFixed(1)}.`));
    if (r.googleWaiting != null) out.push(r.googleWaiting ? say(lang, `${r.googleWaiting} Google review jawab ka intezaar kar rahe hain. Likhiye "pending reviews".`, `${r.googleWaiting} Google reviews are waiting for a reply. Write "pending reviews".`) : say(lang, "Sab Google reviews ka jawab ho chuka hai.", "Every Google review has a reply."));
    if (!r.ratings && r.googleWaiting == null) out.push(say(lang, "Abhi koi rating nahi.", "No ratings yet."));
  }
  if (st.ads !== undefined) {
    out.push("", say(lang, "📣 *Facebook/Instagram ads*", "📣 *Facebook/Instagram ads*"));
    const a = st.ads;
    if (!a) out.push(say(lang, "Ads Manager aapke package mein nahi hai.", "Ads Manager isn't in your package."));
    else if ("error" in a) out.push(say(lang, `Ads ke numbers abhi nahi mil paaye (${a.error}).`, `Couldn't get ad numbers just now (${a.error}).`));
    else if (!a.spend && !a.leads) out.push(say(lang, `Is dauraan koi ad nahi chala. ${a.activeCampaigns ? "" : "Post banake likhiye \"iska ad banao\"."}`.trim(), `No ad spend in this period.${a.activeCampaigns ? "" : " Make a post, then write \"make an ad from this\"."}`));
    else out.push(
      say(lang, `${inr(a.spend)} kharch, ${a.leads} leads${a.cpl ? ` (${inr(a.cpl)} per lead)` : ""}.`, `${inr(a.spend)} spent, ${a.leads} leads${a.cpl ? ` (${inr(a.cpl)} per lead)` : ""}.`),
      ...(a.won ? [say(lang, `${a.won} leads customer bane.`, `${a.won} leads became customers.`)] : []),
      say(lang, `${a.activeCampaigns} ad abhi chal rahe hain.`, `${a.activeCampaigns} ad${a.activeCampaigns === 1 ? "" : "s"} running now.`),
    );
  }
  return out.join("\n");
}
