/**
 * Posters the AI designs for the owner (pure rules, unit-tested). The AI
 * writes the words; the layout and colours are ours, so every poster is
 * readable and on-brand, and nothing is invented that the owner didn't say.
 * Rendered as a 1080×1080 PNG by app/api/media/posters/[id]/route.tsx.
 */
export const POSTER_SIZE = 1080;

export type PosterTheme = "SUNSET" | "OCEAN" | "FOREST" | "NIGHT" | "ROSE";
export const THEMES: Record<PosterTheme, { from: string; to: string; text: string; badgeBg: string; badgeText: string }> = {
  SUNSET: { from: "#ff7a18", to: "#af002d", text: "#ffffff", badgeBg: "#ffe14d", badgeText: "#3b0a0a" },
  OCEAN: { from: "#0f4c81", to: "#00a6a6", text: "#ffffff", badgeBg: "#ffd166", badgeText: "#0b2545" },
  FOREST: { from: "#134e3a", to: "#3c9d5d", text: "#ffffff", badgeBg: "#f9e79f", badgeText: "#0b3d2e" },
  NIGHT: { from: "#141e30", to: "#243b55", text: "#ffffff", badgeBg: "#f72585", badgeText: "#ffffff" },
  ROSE: { from: "#c9184a", to: "#ff8fab", text: "#ffffff", badgeBg: "#ffffff", badgeText: "#c9184a" },
};

const SECTOR_THEME: Record<string, PosterTheme> = { RESTAURANT: "SUNSET", SALON: "ROSE", GYM: "NIGHT", CLINIC: "OCEAN", RETAIL: "FOREST" };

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

const one = (s: unknown, max: number) => String(s ?? "").replace(/\s+/g, " ").replace(/[*_~`#]/g, "").trim().slice(0, max).trim();

/** The AI's poster words, cut to what fits the layout. */
export function cleanPosterWords(j: Record<string, unknown> | null, fallbackHeadline: string): PosterWords {
  const headline = one(j?.headline, 42) || one(fallbackHeadline, 42) || "Special this week";
  return { headline, subline: one(j?.subline, 90), badge: one(j?.badge, 14).toUpperCase(), footer: one(j?.footer, 60) };
}

/** Headline size so long words still fit two or three lines. */
export function headlineSize(headline: string) {
  const n = headline.length;
  return n <= 14 ? 132 : n <= 22 ? 112 : n <= 32 ? 92 : 78;
}

export function posterPrompt(p: { businessName: string; sector: string; brief: string; postText?: string | null; language: string; change?: string | null; current?: PosterWords | null }) {
  return [
    `Design the words for a square social-media poster for "${p.businessName}", a local ${p.sector.toLowerCase().replace(/_/g, " ")}.`,
    `Language: ${p.language === "en" ? "simple English" : "Hinglish in Roman letters (or simple English words people use)"}.`,
    "Rules:",
    "- headline: max 42 characters, punchy, no emoji.",
    "- subline: max 90 characters, one line about what to do or why now.",
    "- badge: max 14 characters, ONLY a discount/price/free item the owner actually said (e.g. \"20% OFF\", \"FREE DESSERT\"), else empty.",
    "- footer: max 60 characters, e.g. \"Aaj hi aaiye\" or \"Book on WhatsApp\". Do not invent an address or phone number.",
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
