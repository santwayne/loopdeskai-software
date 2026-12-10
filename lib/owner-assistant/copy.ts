/**
 * Clean-up of the words the AI writes for the owner (pure, unit-tested).
 * Bug list 10 Dec 2026: Hinglish typos ("Aago", "humara", "apna booking"),
 * "Formal karo" still half informal, a Google post that read like a WhatsApp
 * broadcast ("Namaste everyone! 📽️", "… mein aapka swagat hai", 📞), and a
 * Hinglish CTA on an English poster.
 */

export type CopyLang = "en" | "hinglish";

/** Whole-word fixes, case kept on the first letter. Order matters (longer phrases first). */
const HINGLISH_FIXES: Array<[RegExp, string]> = [
  // spelling
  [/\bhumar(a|e|i)\b/gi, "hamar$1"],
  [/\bhumein\b/gi, "hamein"],
  [/\bhume\b/gi, "hamein"],
  [/\baago\b/gi, "aaiye"],
  [/\bapna (booking|slot|appointment|date|seat|table|order)\b/gi, "apni $1"],
  // "aap" forms: a business talks to customers with respect (also what "formal karo" asks for)
  [/\bchahte ho\b/gi, "chahte hain"],
  [/\bsakte ho\b/gi, "sakte hain"],
  [/\brahe ho\b/gi, "rahe hain"],
  [/\bkar lo\b/gi, "kar lijiye"],
  [/\ble lo\b/gi, "le lijiye"],
  [/\bho jao\b/gi, "ho jaiye"],
  [/\bkarwao\b/gi, "karwaiye"],
  [/\bkarao\b/gi, "karaiye"],
  [/\buth?aa?o\b/gi, "uthaiye"],
  [/\bkaro\b/gi, "kijiye"],
  [/\bbhejo\b/gi, "bhejiye"],
  [/\bdekho\b/gi, "dekhiye"],
  [/\baao\b/gi, "aaiye"],
  [/\bbatao\b/gi, "bataiye"],
  [/\bmilo\b/gi, "miliye"],
  [/\bchuno\b/gi, "chuniye"],
  [/\bpaa?o\b/gi, "paaiye"],
  [/\btumhar(a|e|i)\b/gi, "aapk$1"],
  [/\btum\b/gi, "aap"],
];

const keepCase = (orig: string, rep: string) => (orig[0] && orig[0] === orig[0].toUpperCase() && orig[0] !== orig[0].toLowerCase() ? rep.charAt(0).toUpperCase() + rep.slice(1) : rep);

/** Spelling + respectful ("aap") forms for Hinglish text. English text is returned as is. */
export function fixHinglish(text: string): string {
  let out = text;
  for (const [re, rep] of HINGLISH_FIXES) out = out.replace(re, (m, ...g) => keepCase(m, rep.replace(/\$(\d)/g, (_, n) => String(g[Number(n) - 1] ?? ""))));
  return out;
}

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}]/gu;
export const stripEmoji = (t: string) => t.replace(EMOJI, "").replace(/[ \t]{2,}/g, " ");

/** Lines a Google post never needs: greetings, "welcome to", "poster is above", phone lines. */
const DROP_LINE = [
  /^(namaste|namaskar|hello|hi|hey|dear)\b[^.!?\n]{0,30}(everyone|sabhi|sab|dosto|friends|all|ji)?\s*[!.,]*$/i,
  /\b(swagat hai|aapka swagat|welcome to)\b/i,
  /\b(upar poster|poster upar|poster is above|see the poster)\b/i,
];
const PHONE = /(?:\+?\d[\d\s-]{8,}\d)/;

/**
 * A Google Business post: short, direct, one call to action, no emojis and
 * no phone numbers (Google rejects posts with phone numbers; the call
 * button carries the number). Also used for the poster's caption.
 */
export function cleanPostText(text: string, lang: CopyLang, max = 750): string {
  let lines = stripEmoji(text).split(/\r?\n/).map((l) => l.trim());
  // Greeting / welcome lines (and a leading greeting inside the first sentence).
  lines = lines.filter((l) => !DROP_LINE.some((re) => re.test(l)) && !PHONE.test(l));
  let out = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  out = out.replace(/^(namaste|namaskar|hello|hi|hey)( everyone| sabhi| dosto| friends| ji)?[!,.]\s*/i, "");
  if (lang === "hinglish") out = fixHinglish(out);
  if (out.length > max) {
    const cut = out.slice(0, max);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("\n"));
    out = (end > max * 0.5 ? cut.slice(0, end + 1) : cut).trim();
  }
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** Rules for every Google post / caption prompt. */
export function postStyleRules(lang: CopyLang) {
  return [
    "Style of a Google Business Profile post (not a WhatsApp broadcast):",
    "- 2 to 4 short sentences, max 600 characters. First sentence says the news or offer straight away.",
    "- No greeting (no \"Namaste everyone\", \"Hello\"), no \"welcome to …\", no emojis, no hashtags, no phone numbers.",
    "- End with ONE clear call to action (e.g. \"Book your date today.\").",
    lang === "hinglish"
      ? "- Hinglish in Roman letters, polite \"aap\" form (kijiye, karwaiye, aaiye, chahte hain — never karo, karwao, chahte ho). Spell: hamara/hamare (not humara), apni booking (not apna booking), aaiye (not aago)."
      : "- Simple English.",
  ].join("\n");
}

/** Words that mark Hinglish in a short line (for "one language per poster"). */
const HINGLISH_WORDS = /\b(aaj|abhi|hi|karo|kijiye|karwaiye|aaiye|aaye|apna|apni|apne|hai|hain|ke|ka|ki|mein|se|liye|wala|wali|jaldi|sirf|aur|saath)\b/i;
export const looksHinglish = (t: string) => HINGLISH_WORDS.test(t);

export const DEFAULT_CTA: Record<CopyLang, string> = { en: "Book your date today", hinglish: "Aaj hi book kijiye" };

/** Poster language from the owner's words ("Hinglish mein", "in English"); else the current one, else English. */
export function posterLanguage(wish: string | null | undefined, current?: string | null): CopyLang {
  const w = (wish ?? "").toLowerCase();
  if (/\b(hinglish|hindi)\b/.test(w)) return "hinglish";
  if (/\benglish\b/.test(w)) return "en";
  return current === "hinglish" ? "hinglish" : "en";
}
