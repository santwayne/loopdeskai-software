/**
 * Posters the AI designs for the owner (pure rules, unit-tested). The AI
 * writes the words; the layout and colours are ours, so every poster is
 * readable and on-brand, and nothing is invented that the owner didn't say.
 * Rendered as a 1080×1080 PNG by app/api/media/posters/[id]/route.tsx.
 */
import { DEFAULT_CTA, fixHinglish, looksHinglish, type CopyLang } from "@/lib/owner-assistant/copy";

export const POSTER_SIZE = 1080;
/** A poster holds up to this many of the owner's photos (side by side). */
export const POSTER_MAX_PHOTOS = 2;

/** Poster.photoIds (JSON) → ids; old posters only have photoId. */
export function parsePhotoIds(json: string | null | undefined, first?: string | null): string[] {
  let ids: string[] = [];
  try { const v = JSON.parse(json || "[]"); if (Array.isArray(v)) ids = v.filter((x): x is string => typeof x === "string"); } catch { /* none */ }
  if (!ids.length && first) ids = [first];
  return ids;
}

export type PosterTheme = "SUNSET" | "OCEAN" | "FOREST" | "NIGHT" | "ROSE";
export const THEMES: Record<PosterTheme, { from: string; to: string; text: string; badgeBg: string; badgeText: string }> = {
  SUNSET: { from: "#ff7a18", to: "#af002d", text: "#ffffff", badgeBg: "#ffe14d", badgeText: "#3b0a0a" },
  OCEAN: { from: "#0f4c81", to: "#00a6a6", text: "#ffffff", badgeBg: "#ffd166", badgeText: "#0b2545" },
  FOREST: { from: "#134e3a", to: "#3c9d5d", text: "#ffffff", badgeBg: "#f9e79f", badgeText: "#0b3d2e" },
  NIGHT: { from: "#141e30", to: "#243b55", text: "#ffffff", badgeBg: "#f72585", badgeText: "#ffffff" },
  ROSE: { from: "#c9184a", to: "#ff8fab", text: "#ffffff", badgeBg: "#ffffff", badgeText: "#c9184a" },
};

const SECTOR_THEME: Record<string, PosterTheme> = { RESTAURANT: "SUNSET", SALON: "ROSE", GYM: "NIGHT", CLINIC: "OCEAN", RETAIL: "FOREST" };

/** A colour the owner asked for ("badlo: blue colour"), else null (= brand kit colours). */
export function wishTheme(wish?: string | null): PosterTheme | null {
  const w = (wish ?? "").toLowerCase();
  if (/\b(blue|neela|sea|ocean)\b/.test(w)) return "OCEAN";
  if (/\b(green|hara|nature)\b/.test(w)) return "FOREST";
  if (/\b(dark|black|kala|night)\b/.test(w)) return "NIGHT";
  if (/\b(pink|gulabi|rose)\b/.test(w)) return "ROSE";
  if (/\b(orange|red|laal|sunset)\b/.test(w)) return "SUNSET";
  return null;
}

/** Stored on a poster that uses the business's brand kit colours. */
export const BRAND_THEME = "BRAND";

/** A theme for this business; the owner's "badlo: blue colour" can pick another. */
export function pickTheme(sector: string | null | undefined, wish?: string | null): PosterTheme {
  const w = (wish ?? "").toLowerCase();
  if (/\b(blue|neela|sea|ocean)\b/.test(w)) return "OCEAN";
  if (/\b(green|hara|nature)\b/.test(w)) return "FOREST";
  if (/\b(dark|black|kala|night)\b/.test(w)) return "NIGHT";
  if (/\b(pink|gulabi|rose)\b/.test(w)) return "ROSE";
  if (/\b(orange|red|laal|sunset)\b/.test(w)) return "SUNSET";
  return SECTOR_THEME[String(sector ?? "").toUpperCase()] ?? "SUNSET";
}

export type PosterWords = { headline: string; subline: string; badge: string; footer: string };

// ── Brand kit (bug list 10 Dec 2026: no logo, random yellow badge, no contact) ──

const HEX = /^#?([0-9a-f]{6})$/i;
export const validHex = (v: string | null | undefined) => { const m = HEX.exec(String(v ?? "").trim()); return m ? `#${m[1].toUpperCase()}` : null; };

export type BrandKit = { primary: string; secondary: string; onPrimary: string; logoMediaId: string | null; contact: string; fromKit: boolean };

/** Readable text colour on a background (white on dark, charcoal on light). */
export function textOn(hex: string) {
  const n = parseInt(hex.slice(1), 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 165 ? "#1F1F1F" : "#FFFFFF";
}

/** "+919876543210" → "+91 98765 43210"; other numbers as typed. */
export function prettyPhone(p: string | null | undefined) {
  const d = String(p ?? "").replace(/[^\d+]/g, "");
  const m = /^\+?91(\d{5})(\d{5})$/.exec(d);
  return m ? `+91 ${m[1]} ${m[2]}` : String(p ?? "").trim();
}

const host = (u: string | null | undefined) => {
  const t = String(u ?? "").trim();
  if (!t) return "";
  try { return new URL(/^https?:/i.test(t) ? t : `https://${t}`).hostname.replace(/^www\./, ""); } catch { return t.replace(/^https?:\/\//i, "").replace(/\/.*$/, ""); }
};

/** Phone · website · @instagram, from the brand kit (outlet phone / booking link / Instagram as fallbacks). */
export function contactLine(b: { brandPhone?: string | null; brandWebsite?: string | null; brandInstagram?: string | null }, loc?: { pickupPhone?: string | null; bookingUrl?: string | null; instagramUsername?: string | null } | null) {
  const phone = prettyPhone(b.brandPhone || loc?.pickupPhone || "");
  const site = host(b.brandWebsite || "") || (loc?.bookingUrl && !/cal\.com|calendly/i.test(loc.bookingUrl) ? host(loc.bookingUrl) : "");
  const ig = String(b.brandInstagram || loc?.instagramUsername || "").trim().replace(/^@/, "");
  return [phone, site, ig ? `@${ig}` : ""].filter(Boolean).join("  ·  ");
}

export function brandKit(
  b: { sector?: string | null; brandPrimary?: string | null; brandSecondary?: string | null; brandLogoMediaId?: string | null; brandPhone?: string | null; brandWebsite?: string | null; brandInstagram?: string | null },
  loc?: Parameters<typeof contactLine>[1],
  theme?: PosterTheme | null,
): BrandKit {
  const kitPrimary = validHex(b.brandPrimary);
  const t = THEMES[theme ?? pickTheme(b.sector)];
  const primary = kitPrimary ?? t.to;
  return {
    primary, secondary: validHex(b.brandSecondary) ?? "#2B2B2B", onPrimary: textOn(primary),
    logoMediaId: b.brandLogoMediaId ?? null, contact: contactLine(b, loc), fromKit: !!kitPrimary,
  };
}

const one = (s: unknown, max: number) => String(s ?? "").replace(/\s+/g, " ").replace(/[*_~`#]/g, "").trim().slice(0, max).trim();

/**
 * The AI's poster words, cut to what fits the layout, in ONE language
 * (bug: English poster with "Book your slot aaj hi - Contact us").
 */
export function cleanPosterWords(j: Record<string, unknown> | null, fallbackHeadline: string, language: CopyLang = "en"): PosterWords {
  const headline = one(j?.headline, 42) || one(fallbackHeadline, 42) || (language === "en" ? "Special this week" : "Is hafte ka special");
  const w: PosterWords = { headline, subline: one(j?.subline, 90), badge: one(j?.badge, 14).toUpperCase(), footer: one(j?.footer, 40) };
  if (language === "en") {
    if (looksHinglish(w.subline)) w.subline = "";
    if (!w.footer || looksHinglish(w.footer)) w.footer = DEFAULT_CTA.en;
  } else {
    w.headline = fixHinglish(w.headline); w.subline = fixHinglish(w.subline);
    w.footer = w.footer ? fixHinglish(w.footer) : DEFAULT_CTA.hinglish;
  }
  // "Contact us" with no contact is an empty promise: the contact line is ours (brand kit).
  w.footer = w.footer.replace(/\s*[-–·|]?\s*(contact us|call us|humse sampark karein)\s*$/i, "").trim() || DEFAULT_CTA[language];
  return w;
}

/** Headline size in the text panel under the photos (2 lines max). */
export function panelHeadlineSize(headline: string) {
  const n = headline.length;
  return n <= 18 ? 76 : n <= 26 ? 64 : n <= 34 ? 56 : 48;
}

/** Headline size so long words still fit two or three lines. */
export function headlineSize(headline: string) {
  const n = headline.length;
  return n <= 14 ? 132 : n <= 22 ? 112 : n <= 32 ? 92 : 78;
}

export function posterPrompt(p: { businessName: string; sector: string; brief: string; postText?: string | null; language: string; change?: string | null; current?: PosterWords | null }) {
  return [
    `Design the words for a square social-media poster for "${p.businessName}", a local ${p.sector.toLowerCase().replace(/_/g, " ")}.`,
    p.language === "en"
      ? "Language: simple English in EVERY field. Do not mix in Hindi/Hinglish words (no \"aaj hi\", \"karo\")."
      : "Language: Hinglish (Roman letters) in EVERY field, polite aap form (kijiye, aaiye). Do not switch to English sentences.",
    "Rules:",
    "- headline: max 42 characters, punchy, no emoji.",
    "- subline: max 90 characters, one line about what to do or why now.",
    "- badge: max 14 characters, ONLY a discount/price/free item the owner actually said (e.g. \"20% OFF\", \"FREE DESSERT\"), else empty.",
    `- footer: max 40 characters, one call to action in the same language, e.g. ${p.language === "en" ? "\"Book your date today\"" : "\"Aaj hi book kijiye\""}. No \"contact us\", no address, no phone number (we add the real contact details ourselves).`,
    "- Never invent numbers, prices, dates or offers that are not in the owner's words below.",
    'Reply ONLY with JSON: {"headline":"...","subline":"...","badge":"...","footer":"..."}',
    "",
    `Owner's words: ${p.brief.slice(0, 500)}`,
    ...(p.postText ? [`The Google post it goes with: ${p.postText.slice(0, 600)}`] : []),
    ...(p.current ? [`Current poster: ${JSON.stringify(p.current)}`] : []),
    ...(p.change ? [`The owner wants this change: ${p.change.slice(0, 300)}`] : []),
  ].join("\n");
}

/** Public address of a poster's PNG (Google and Facebook download it from here). */
export const posterUrl = (id: string, appUrl = process.env.APP_URL) => `${(appUrl ?? "").replace(/\/$/, "")}/api/media/posters/${id}.png`;
