/**
 * Where a post goes (pure, unit-tested in test/social-posting.test.ts).
 *
 * Channels: Google (Business Profile post via GMB Manager), Facebook (Page
 * photo / video), Instagram (feed photo / Reel). The owner can narrow it in
 * plain words: "sirf Instagram pe", "Facebook pe mat daalo", "sab jagah".
 */

export const CHANNELS = ["GOOGLE", "FACEBOOK", "INSTAGRAM"] as const;
export type Channel = (typeof CHANNELS)[number];

export const CHANNEL_LABEL: Record<Channel, string> = { GOOGLE: "Google", FACEBOOK: "Facebook", INSTAGRAM: "Instagram" };

const WORD_SRC: Record<Channel, string> = {
  GOOGLE: "google|gmb|google profile|maps",
  FACEBOOK: "facebook|fb|fesbuk|face book",
  INSTAGRAM: "instagram|insta|ig|reels?",
};
const WORDS = Object.fromEntries(CHANNELS.map((c) => [c, new RegExp(`\\b(?:${WORD_SRC[c]})\\b`, "i")])) as Record<Channel, RegExp>;
/** "facebook pe mat daalo", "google pe nahi", "no facebook", "without insta", "facebook chhod ke". */
const NEG = Object.fromEntries(CHANNELS.map((c) => [c, new RegExp(
  `\\b(?:no|not|without|bina|except|siwa|sivay)\\s+(?:on\\s+)?(?:${WORD_SRC[c]})\\b|\\b(?:${WORD_SRC[c]})\\s*(?:pe|par|per|on|me|mein)?\\s*(?:mat|nahi|nahin|na|not|no|chhod|chod|skip)\\b`, "i")])) as Record<Channel, RegExp>;

/** "GOOGLE,FACEBOOK" ⇄ ["GOOGLE","FACEBOOK"] (unknown names dropped, order kept, no repeats). */
export function parseChannelList(s: string | null | undefined): Channel[] {
  const out: Channel[] = [];
  for (const raw of String(s ?? "").split(/[,\s]+/)) {
    const c = raw.trim().toUpperCase() as Channel;
    if ((CHANNELS as readonly string[]).includes(c) && !out.includes(c)) out.push(c);
  }
  return out;
}
export const channelList = (cs: readonly Channel[]) => CHANNELS.filter((c) => cs.includes(c)).join(",");

/**
 * What the owner said about channels.
 *  only: "sirf Instagram pe", "only on facebook and insta", "instagram pe daalo"
 *  not:  "facebook pe mat daalo", "google pe nahi", "without google"
 *  null: nothing said → every connected channel.
 */
export function channelWish(text: string | null | undefined): { only: Channel[] | null; not: Channel[] } {
  const t = String(text ?? "").toLowerCase();
  const not: Channel[] = [];
  const named: Channel[] = [];
  for (const c of CHANNELS) {
    if (!WORDS[c].test(t)) continue;
    if (NEG[c].test(t)) not.push(c); else named.push(c);
  }
  // A Reel is an Instagram (and Facebook) video, not a narrowing on its own.
  const onlyReel = named.length === 1 && named[0] === "INSTAGRAM" && /\breels?\b/.test(t) && !/\b(instagram|insta|ig)\b/.test(t);
  const sayOnly = /\b(sirf|only|bas|just|keval|kewal)\b/.test(t) || /\b(pe|par|per|on)\s+(daalo|dalo|daal do|post|lagao|chalao|bhejo|share)/.test(t);
  if (/\b(sab jagah|har jagah|everywhere|all channels|sab pe|sabhi pe)\b/.test(t)) return { only: null, not };
  return { only: named.length && !onlyReel && sayOnly ? named : null, not };
}

/** Channels for a post: what is connected, narrowed by the owner's wish. */
export function pickChannels(connected: readonly Channel[], wish: { only: Channel[] | null; not: Channel[] }): Channel[] {
  const base = wish.only ? wish.only.filter((c) => connected.includes(c)) : [...connected];
  return CHANNELS.filter((c) => base.includes(c) && !wish.not.includes(c));
}

/** Wished channels that aren't connected yet ("sirf Instagram pe" while Instagram isn't connected). */
export const missingWished = (connected: readonly Channel[], wish: { only: Channel[] | null }) => (wish.only ?? []).filter((c) => !connected.includes(c));

/** "Google, Facebook aur Instagram" / "Google, Facebook and Instagram". */
export function channelWords(cs: readonly Channel[], lang: "hinglish" | "en") {
  const names = CHANNELS.filter((c) => cs.includes(c)).map((c) => CHANNEL_LABEL[c]);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} ${lang === "hinglish" ? "aur" : "and"} ${names[names.length - 1]}`;
}

const tag = (h: string) => `#${h.replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "")}`;

/** "#a #b" / ["a","#b"] → ["#a","#b"] (max 30 — Instagram's limit, no repeats, no empty). */
export function cleanHashtags(raw: string | readonly string[] | null | undefined): string[] {
  const parts = Array.isArray(raw) ? raw : String(raw ?? "").split(/[\s,]+/);
  const out: string[] = [];
  for (const p of parts) {
    const t = tag(String(p));
    if (t.length > 1 && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out.slice(0, 30);
}

/**
 * The text each channel gets.
 *  Google:    the post, no hashtags (Google rejects phone numbers in posts, so the GMB writer already leaves them out).
 *  Facebook:  the post + hashtags + the booking link.
 *  Instagram: the post + hashtags (links aren't clickable there), max 2,200 characters.
 */
export function captionFor(channel: Channel, p: { title?: string | null; body: string; hashtags?: string | null; ctaUrl?: string | null }): string {
  const body = p.body.trim();
  const tags = cleanHashtags(p.hashtags).join(" ");
  if (channel === "GOOGLE") return body.slice(0, 1500);
  const link = channel === "FACEBOOK" && p.ctaUrl && !body.includes(p.ctaUrl) ? `\n\n${p.ctaUrl}` : "";
  const withTags = tags && !/#\w/.test(body) ? `${body}${link}\n\n${tags}` : `${body}${link}`;
  return withTags.slice(0, channel === "INSTAGRAM" ? 2200 : 5000);
}

/** lat/lng from a Google Maps link ("…/@30.90,75.85,17z", "?q=30.90,75.85", "ll=…"). null = not in the link. */
export function latLngFromMapsUrl(url: string | null | undefined): { lat: number; lng: number } | null {
  const u = String(url ?? "");
  const m = /@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/.exec(u)
    ?? /[?&](?:q|ll|query|center|destination)=(-?\d{1,2}\.\d+)(?:%2C|,)\s*(-?\d{1,3}\.\d+)/i.exec(u)
    ?? /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/.exec(u);
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

const FILLER = /\b(sirf|only|bas|just|keval|kewal|pe|par|per|on|me|mein|daalo|dalo|daal do|post|karo|kar do|mat|nahi|nahin|na|not|no|without|bina|and|aur|bhi|also|sab|jagah|har|everywhere|channels?|skip|chhod|chod|do|ke|ki|ka|se|to|it|isko|ise|please|plz|ji)\b/gi;

/** "sirf Instagram pe", "facebook pe mat daalo": only the channels change (no remake of the picture/video). */
export function isChannelOnlyChange(text: string | null | undefined): boolean {
  const t = String(text ?? "").toLowerCase();
  if (!CHANNELS.some((c) => WORDS[c].test(t)) && !/\b(sab jagah|har jagah|everywhere)\b/.test(t)) return false;
  let rest = t;
  for (const c of CHANNELS) rest = rest.replace(new RegExp(`\\b(?:${WORD_SRC[c]})\\b`, "gi"), " ");
  rest = rest.replace(FILLER, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return rest.length < 3;
}

/** New channels after the owner's change: "sirf X" → X; "X pe mat" → current minus X; "sab jagah" → all connected. */
export function changeChannels(current: readonly Channel[], connected: readonly Channel[], text: string): Channel[] {
  const wish = channelWish(text);
  if (/\b(sab jagah|har jagah|everywhere|sab pe|sabhi pe)\b/i.test(text)) return CHANNELS.filter((c) => connected.includes(c) && !wish.not.includes(c));
  if (wish.only) return CHANNELS.filter((c) => wish.only!.includes(c) && connected.includes(c));
  // "Instagram pe bhi daalo": add it.
  const added = CHANNELS.filter((c) => WORDS[c].test(text) && !wish.not.includes(c) && connected.includes(c) && /\b(bhi|also|add|too)\b/i.test(text));
  return CHANNELS.filter((c) => (current.includes(c) || added.includes(c)) && !wish.not.includes(c));
}
