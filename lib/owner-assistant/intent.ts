/**
 * Owner's WhatsApp assistant: what did the owner ask for? Pure (unit-tested
 * in test/owner-assistant.test.ts). The AI reads free Hinglish / English
 * (intentPrompt → parseIntent); simple rules (ruleIntent) work without an
 * API key and catch the obvious commands first.
 */
import type { Segment } from "@/lib/types";

export type StatsTopic = "customers" | "offers" | "ads" | "reviews" | "all";

export type Intent =
  | { kind: "stats"; topic: StatsTopic; days: number }
  | { kind: "create_offer"; brief: string; discountPercent: number | null; freebie: boolean; segments: Segment[] }
  | { kind: "google_post"; brief: string; poster: boolean; offer: boolean }
  | { kind: "ad_from_post"; dailyBudget: number | null }
  | { kind: "create_ad"; brief: string }
  | { kind: "reviews" }
  | { kind: "help" }
  | { kind: "unknown" };

export type AskReply = { decision: "YES" | "NO" | "EDIT"; no: number | null; text: string | null };

const clean = (t: string) => t.trim().toLowerCase().replace(/[.!?]+$/g, "").replace(/\s+/g, " ");

/**
 * "haan", "haan 3", "yes 3", "ok", "na", "nahi 3", "badlo 3 thoda formal karo",
 * "badlo: Thank you ji…" → a decision on an ask. null = not an ask reply.
 * Buttons send ids "ld:ask:<askId>:yes|no|edit" (askFromButton).
 */
export function parseAskReply(text: string | null | undefined): AskReply | null {
  if (!text) return null;
  const raw = text.trim();
  const t = clean(raw);
  const yes = /^(haan|han|ha|haa|haanji|haan ji|ji haan|yes|y|ok|okay|theek hai|thik hai|done|post karo|bhej do|bhejo|approve|chalao|launch)(?:\s*#?\s*(\d{1,4}))?$/.exec(t);
  if (yes) return { decision: "YES", no: yes[2] ? Number(yes[2]) : null, text: null };
  const no = /^(na|naa|nahi|nahin|no|n|mat karo|rehne do|cancel|reject)(?:\s*#?\s*(\d{1,4}))?$/.exec(t);
  if (no) return { decision: "NO", no: no[2] ? Number(no[2]) : null, text: null };
  const edit = /^(badlo|badal do|change|edit)\s*#?\s*(\d{1,4})?\s*[:\-–]?\s*([\s\S]*)$/i.exec(raw);
  if (edit) return { decision: "EDIT", no: edit[2] ? Number(edit[2]) : null, text: edit[3]?.trim() || null };
  return null;
}

/** "ld:ask:<id>:yes" → the ask and the decision. */
export function askFromButton(buttonId: string | null | undefined): { askId: string; decision: "YES" | "NO" | "EDIT" } | null {
  const m = /^ld:ask:([a-z0-9]{8,40}):(yes|no|edit)$/i.exec(buttonId ?? "");
  return m ? { askId: m[1], decision: m[2].toLowerCase() === "yes" ? "YES" : m[2].toLowerCase() === "no" ? "NO" : "EDIT" } : null;
}

/** Wayne Ads Manager's own buttons (ad preview, alerts): always Ads Manager's. */
export const isAdsButton = (buttonId: string | null | undefined) => /^(draft|alert):\d+:[a-z]+$/i.test(buttonId ?? "");

/** "menu", "cancel ad", "band karo": leave the ad chat and talk to the assistant again. */
export const isAdsEscape = (text: string | null | undefined) => /^(menu|help|assistant|ad band|ad cancel|cancel ad|band karo|chhodo|exit|stop ad)$/i.test(clean(text ?? ""));

const SEGMENT_RULES: Array<[RegExp, Segment[]]> = [
  [/\b(purane|old|lapsed|nahi aaye|wapas|win.?back|dormant|missing)\b/i, ["AT_RISK", "DORMANT"]],
  [/\b(regular|loyal|pakke|roz wale)\b/i, ["REGULAR"]],
  [/\b(naye|new|first time)\b/i, ["NEW"]],
  [/\b(vip|top|high.?spend|bade)\b/i, ["HIGH_SPENDER"]],
];

/** Who an offer is for, from the owner's words. [] = everyone who may get offers. */
export function segmentsFrom(text: string): Segment[] {
  const out = new Set<Segment>();
  for (const [re, segs] of SEGMENT_RULES) if (re.test(text)) segs.forEach((s) => out.add(s));
  return Array.from(out);
}

export function discountFrom(text: string): number | null {
  const m = /(\d{1,2})\s*(%|percent|pratishat|pc\b|off)/i.exec(text);
  const n = m ? Number(m[1]) : null;
  return n && n > 0 && n <= 90 ? n : null;
}

export function budgetFrom(text: string): number | null {
  const m = /(?:₹|rs\.?|inr)\s*([\d,]{2,7})|([\d,]{2,7})\s*(?:rs|rupees|rupaye|₹)?\s*(?:\/|per|roz|daily|din|a day|ka din)/i.exec(text);
  const n = m ? Number((m[1] ?? m[2]).replace(/,/g, "")) : null;
  return n && n >= 50 && n <= 1_000_000 ? n : null;
}

function daysFrom(t: string) {
  if (/\b(aaj|today)\b/.test(t)) return 1;
  if (/\b(mahin[ae]|month|30 din)\b/.test(t)) return 30;
  return 7;
}

/**
 * Commands that are clear without AI. Also used while the owner is in an ad
 * chat: only these clear commands leave the chat; everything else is an answer
 * to Ads Manager's question.
 */
export function ruleIntent(text: string | null | undefined): Intent | null {
  if (!text) return null;
  const t = clean(text);
  if (/^(help|menu|madad|commands|kya kar sakte ho|options)$/.test(t)) return { kind: "help" };
  const asksNumbers = /\b(kitne|kitni|how many|result|results|report|stats|hisab|hisaab|performance|kaisa chal|kya hua|summary)\b/.test(t);
  if (asksNumbers) {
    const topic: StatsTopic = /\b(ad|ads|facebook|instagram|campaign|leads?)\b/.test(t) ? "ads"
      : /\b(offers?|discount)\b/.test(t) ? "offers"
      : /\b(reviews?|rating|stars?)\b/.test(t) ? "reviews"
      : /\b(customers?|grahak|log|people)\b/.test(t) ? "customers" : "all";
    return { kind: "stats", topic, days: daysFrom(t) };
  }
  if (/\b(pending reviews?|reviews? (dikhao|batao|pending)|naye reviews?)\b/.test(t)) return { kind: "reviews" };
  const make = /\b(banao|bana do|bnao|create|make|bhejo|bhej do|send|daalo|dalo|chalao|run|lagao)\b/;
  if (/\b(ad|ads|advert)\b/.test(t) && make.test(t)) {
    if (/\b(is|isi|iska|iss|ye|yeh|this|same|post|poster)\b/.test(t)) return { kind: "ad_from_post", dailyBudget: budgetFrom(text) };
    return { kind: "create_ad", brief: text.trim() };
  }
  if (/\b(post|poster|google)\b/.test(t) && make.test(t)) {
    // A poster comes with every post unless the owner says no poster.
    return { kind: "google_post", brief: briefFrom(text), poster: !/\b(bina poster|no poster|without poster|sirf text|only text|text only)\b/.test(t), offer: /\b(offer|discount|off)\b|%/.test(t) };
  }
  if (/\b(offer|discount|% off)\b/.test(t) && make.test(t)) {
    return { kind: "create_offer", brief: text.trim(), discountPercent: discountFrom(text), freebie: /\b(free|muft|bonus)\b/.test(t), segments: segmentsFrom(text) };
  }
  return null;
}

/** "Google post banao poster ke saath: Saturday live music" → "Saturday live music" (what the post is about). */
export function briefFrom(text: string): string {
  const t = text.trim();
  const i = t.indexOf(":");
  if (i > 0 && t.slice(i + 1).trim().length >= 3) return t.slice(i + 1).trim();
  // Drop the command words at the start ("Google post banao poster ke saath, …").
  const cut = t.replace(/^(?:(?:google|gmb|post|poster|banao|bana do|bnao|create|make|daalo|dalo|aur|and|ke saath|with|a|ek|ka|ki|ke)\b[\s,.-]*)+/i, "").trim();
  return cut.length >= 3 ? cut : t;
}

/** The AI classifier's prompt (only when ruleIntent found nothing). */
export function intentPrompt(text: string, businessName: string, sector: string) {
  return [
    `You are the WhatsApp assistant of "${businessName}", a ${sector.toLowerCase().replace(/_/g, " ")}. The OWNER wrote to you (Hinglish, Hindi, Punjabi or English).`,
    "Decide what they want. Reply ONLY with JSON, one of:",
    '{"intent":"stats","topic":"customers|offers|ads|reviews|all","days":7}  — numbers, results, how many customers/offers/leads',
    '{"intent":"create_offer","brief":"<their offer in their words>","discountPercent":20 or null,"freebie":false,"segments":["REGULAR","AT_RISK","DORMANT","NEW","HIGH_SPENDER"] or []}  — send an offer/discount to customers on WhatsApp',
    '{"intent":"google_post","brief":"<what the post is about>","poster":true,"offer":false}  — a Google Business post and/or a poster design',
    '{"intent":"ad_from_post","dailyBudget":500 or null}  — make a Facebook/Instagram ad from the post or poster just made',
    '{"intent":"create_ad","brief":"<what to advertise, area, budget>"}  — a new Facebook/Instagram ad',
    '{"intent":"reviews"}  — show Google reviews waiting for a reply',
    '{"intent":"help"}  — they ask what you can do',
    '{"intent":"unknown"}  — greetings, chit-chat, a customer-style message, STOP/START, points, orders, or anything else',
    "Never invent a discount or budget the owner did not say.",
    "",
    `Owner: ${text.slice(0, 600)}`,
  ].join("\n");
}

const SEGS = new Set(["NEW", "REGULAR", "AT_RISK", "HIGH_SPENDER", "DORMANT"]);

/** The AI's JSON → an Intent (anything odd → unknown). Numbers only if the owner wrote them. */
export function parseIntent(j: Record<string, unknown> | null, ownerText: string): Intent {
  if (!j || typeof j.intent !== "string") return { kind: "unknown" };
  const said = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && ownerText.includes(String(Math.round(n))) ? Math.round(n) : null);
  switch (j.intent) {
    case "stats": {
      const topic = ["customers", "offers", "ads", "reviews", "all"].includes(String(j.topic)) ? (j.topic as StatsTopic) : "all";
      const days = [1, 7, 30].includes(Number(j.days)) ? Number(j.days) : 7;
      return { kind: "stats", topic, days };
    }
    case "create_offer": {
      const d = said(j.discountPercent);
      return {
        kind: "create_offer", brief: String(j.brief || ownerText).slice(0, 500), discountPercent: d && d <= 90 ? d : null, freebie: j.freebie === true,
        segments: Array.isArray(j.segments) ? (j.segments.filter((s) => SEGS.has(String(s))) as Segment[]) : [],
      };
    }
    case "google_post": return { kind: "google_post", brief: String(j.brief || ownerText).slice(0, 500), poster: j.poster !== false, offer: j.offer === true };
    case "ad_from_post": return { kind: "ad_from_post", dailyBudget: said(j.dailyBudget) };
    case "create_ad": return { kind: "create_ad", brief: String(j.brief || ownerText).slice(0, 500) };
    case "reviews": return { kind: "reviews" };
    case "help": return { kind: "help" };
    default: return { kind: "unknown" };
  }
}

/** Hinglish for Indian businesses (or when the owner's language is Hinglish/Hindi/Punjabi), else English. */
export type OwnerLang = "hinglish" | "en";
export const ownerLang = (country: string | null | undefined, messageLanguage?: string | null): OwnerLang =>
  messageLanguage && ["hinglish", "hi", "pa"].includes(messageLanguage) ? "hinglish" : messageLanguage === "en" && country !== "IN" ? "en" : country === "IN" ? "hinglish" : "en";
export const say = (lang: OwnerLang, hinglish: string, en: string) => (lang === "hinglish" ? hinglish : en);

export function helpText(lang: OwnerLang, has: { gmb: boolean; ads: boolean }) {
  const lines = lang === "hinglish"
    ? [
        "Main aapka Loopdesk assistant hoon. Yahin WhatsApp pe likhiye:",
        "• \"is hafte kitne customers aaye?\" / \"offers ka result?\"" + (has.ads ? " / \"ads ka result?\"" : ""),
        "• \"purane customers ko 20% off ka offer bhejo\"",
        ...(has.gmb ? ["• \"Google post banao poster ke saath: weekend special\" (photo bhi bhej sakte hain)"] : ["• \"poster banao: weekend special\""]),
        ...(has.ads ? ["• Post ke baad: \"iska ad banao ₹500 roz\""] : []),
        ...(has.gmb ? ["• Naya Google review aate hi main AI reply bhejunga, aap \"haan\" likho toh post ho jaayega"] : []),
        "Kuch bhi customers, Google ya Facebook tak aapki \"haan\" ke bina nahi jaata. Haan / Badlo / Na.",
      ]
    : [
        "I'm your Loopdesk assistant. Just write here on WhatsApp:",
        "• \"How many customers came this week?\" / \"How did my offers do?\"" + (has.ads ? " / \"How are my ads doing?\"" : ""),
        "• \"Send 20% off to customers who stopped coming\"",
        ...(has.gmb ? ["• \"Make a Google post with a poster: weekend special\" (you can send a photo too)"] : ["• \"Make a poster: weekend special\""]),
        ...(has.ads ? ["• After a post: \"make an ad from this, ₹500 a day\""] : []),
        ...(has.gmb ? ["• When a new Google review comes in, I'll send you an AI reply; say \"yes\" and it's posted"] : []),
        "Nothing reaches customers, Google or Facebook without your \"yes\". Yes / Change / No.",
      ];
  return lines.join("\n");
}
