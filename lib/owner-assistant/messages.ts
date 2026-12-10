/**
 * What the owner reads on WhatsApp (pure, unit-tested). Every action is shown
 * in full before it happens, with Haan / Badlo / Na.
 */
import type { Segment } from "@/lib/types";
import { say, type OwnerLang } from "@/lib/owner-assistant/intent";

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
};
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
