import { test } from "node:test";
import assert from "node:assert/strict";
import type { GrowthAction, GrowthSettings } from "@prisma/client";
import { inBriefWindow, localParts, ownerQuietHour, ownerTimezone } from "../lib/growth/settings";
import { briefItems, briefLang, composeBrief } from "../lib/growth/brief";
import { renderTemplate, resolveLang, templateName } from "../lib/whatsapp-templates";
import { cleanPostText, fixHinglish, posterLanguage, stripEmoji } from "../lib/owner-assistant/copy";
import { brandKit, cleanPosterWords, contactLine, parsePhotoIds, prettyPhone, textOn, wishTheme } from "../lib/owner-assistant/poster";
import { askButtons, gmbMissingButtons, gmbMissingText, postAskText } from "../lib/owner-assistant/messages";
import { coverCrop, DEFAULT_FOCUS, focusFromFaces, imageSize, isLowRes, parseFocus } from "../lib/owner-assistant/image";
import { isLogoCaption, wantsGoogle } from "../lib/owner-assistant/assistant";

/** Loopdesk bug list, 10 Dec 2026 (Dogra Photography test on WhatsApp). */

const settings = { timezone: "America/Toronto", currency: "INR", briefHour: 8 } as unknown as GrowthSettings;

test("brief time: an Indian owner's morning, never at night", () => {
  // 1:33 AM IST = 20:03 UTC; the old code used America/Toronto (15:03, after 8) and sent it.
  const night = new Date("2026-12-09T20:03:00Z");
  assert.equal(ownerTimezone(settings, "+919041436801", "IN"), "Asia/Kolkata");
  assert.equal(ownerTimezone(settings, "919876543210", "CA"), "Asia/Kolkata"); // the owner's phone decides
  assert.equal(ownerTimezone(settings, "+14165550100", "CA"), "America/Toronto");
  const ist = localParts(night, "Asia/Kolkata");
  assert.equal(ist.hour, 1);
  assert.equal(inBriefWindow(ist.hour, 8), false);
  assert.equal(ownerQuietHour(1), true);
  // 8:30 IST is inside, 11:30 (window over) and 22:00 are not.
  assert.equal(inBriefWindow(localParts(new Date("2026-12-10T03:00:00Z"), "Asia/Kolkata").hour, 8), true);
  assert.equal(inBriefWindow(11, 8), false);
  assert.equal(inBriefWindow(22, 21), false);
});

const action = (type: string, priority = 1) => ({ id: type + priority, type, priority, title: "Win back Ravi", reason: "Hasn't come in 40 days. Offer ready." }) as unknown as GrowthAction;

test("morning plan: one language, and no 'reply with numbers' without numbers", () => {
  const items = briefItems([action("WIN_BACK"), action("WIN_BACK", 2), action("REVIEW_REQUEST")], "hinglish");
  assert.equal(items[0].label, "2 door hote customers ko wapas bulana");
  const hi = composeBrief({ name: "Dogra Studio", weekday: "Guruvaar", items, autoCount: 1, stats: { wins: 0, value: 0 }, s: settings, lang: "hinglish" });
  assert.match(hi, /Jo karna hai uske number likhiye \(1, 2\)/);
  assert.doesNotMatch(hi, /Reply|Today/);
  // Nothing to approve: no contradictory "Nothing needs your OK … reply with numbers".
  const empty = composeBrief({ name: "Dogra Studio", weekday: "Thu", items: [], autoCount: 0, stats: { wins: 0, value: 0 }, s: settings, lang: "en" });
  assert.doesNotMatch(empty, /Reply|ALL|SKIP|Nothing needs/);
  assert.equal(briefLang("IN", "hinglish"), "hinglish");
  assert.equal(briefLang("CA", "en"), "en");
  // The Hinglish template is a new name (the old one is MARKETING) and has no "Good morning".
  assert.equal(resolveLang("owner_brief", "hinglish"), "hinglish");
  assert.match(templateName("owner_brief", "hinglish"), /_owner_brief_v2_hinglish$/);
  assert.doesNotMatch(renderTemplate("owner_brief", "hinglish", ["Dogra", "Guruvaar", "1) x"]), /Good morning|Reply with/);
});

test("Hinglish caption: spelling and polite aap forms", () => {
  assert.equal(fixHinglish("Aago, apna booking confirm karwao"), "Aaiye, apni booking confirm karwaiye");
  assert.equal(fixHinglish("humara studio, humare packages"), "hamara studio, hamare packages");
  assert.equal(fixHinglish("Agar aap shaadi yaadgar banana chahte ho toh offer ka fayda uthaao"), "Agar aap shaadi yaadgar banana chahte hain toh offer ka fayda uthaiye");
  assert.equal(fixHinglish("Abhi book karo"), "Abhi book kijiye");
});

test("Google post: short and direct, no greeting, welcome line, emojis or phone", () => {
  const raw = "Namaste everyone! 📽️\nWayne E Solutions mein aapka swagat hai.\nDecember mein wedding shoot pe 20% off. Aago, apna booking confirm karwao!\n📞 98765 43210\nUpar poster hai.";
  const out = cleanPostText(raw, "hinglish");
  assert.doesNotMatch(out, /Namaste|swagat|📽|📞|98765|Upar poster/);
  assert.match(out, /^December mein wedding shoot pe 20% off\. Aaiye, apni booking confirm karwaiye!$/);
  assert.equal(stripEmoji("Book now 🎉"), "Book now ");
  assert.ok(cleanPostText("a. ".repeat(500), "en").length <= 750);
});

test("poster words: one language, no empty 'Contact us'", () => {
  const en = cleanPosterWords({ headline: "December Offer", subline: "Aaj hi book karo", badge: "20% off", footer: "Book your slot aaj hi - Contact us" }, "x", "en");
  assert.equal(en.subline, ""); // Hinglish line dropped from an English poster
  assert.equal(en.footer, "Book your date today");
  assert.equal(en.badge, "20% OFF");
  const hi = cleanPosterWords({ headline: "December offer", subline: "Apna booking abhi karwao", badge: "", footer: "" }, "x", "hinglish");
  assert.equal(hi.subline, "Apni booking abhi karwaiye");
  assert.equal(hi.footer, "Aaj hi book kijiye");
  assert.equal(posterLanguage("badlo: Hinglish mein likho", "en"), "hinglish");
  assert.equal(posterLanguage("thoda bada font", "hinglish"), "hinglish");
  assert.equal(posterLanguage(null, null), "en");
});

test("brand kit: colours, logo and contact line on every poster", () => {
  const kit = brandKit({ sector: "PHOTOGRAPHER", brandPrimary: "d32b31", brandSecondary: null, brandLogoMediaId: "logo1", brandPhone: "+919876543210", brandWebsite: "https://www.dograstudio.in/about", brandInstagram: "@dogra_studio" });
  assert.equal(kit.primary, "#D32B31");
  assert.equal(kit.secondary, "#2B2B2B"); // charcoal
  assert.equal(kit.onPrimary, "#FFFFFF");
  assert.equal(kit.logoMediaId, "logo1");
  assert.equal(kit.contact, "+91 98765 43210  ·  dograstudio.in  ·  @dogra_studio");
  // No kit: outlet phone / Instagram fall back; a cal.com booking link is not a website.
  assert.equal(contactLine({}, { pickupPhone: "+911234567890", bookingUrl: "https://cal.com/x", instagramUsername: "studio" }), "+91 12345 67890  ·  @studio");
  assert.equal(prettyPhone("+1 416 555 0100"), "+1 416 555 0100");
  assert.equal(textOn("#FFE14D"), "#1F1F1F");
  assert.equal(wishTheme("badlo: blue colour"), "OCEAN");
  assert.equal(wishTheme("thoda formal karo"), null); // no colour asked → brand kit colours
  assert.deepEqual(parsePhotoIds('["a","b"]', "a"), ["a", "b"]);
  assert.deepEqual(parsePhotoIds("[]", "old"), ["old"]);
});

test("photos: faces stay in the frame (no cut heads), low-res is flagged", () => {
  // Portrait 1200×1600 photo into the 1080×560 frame; the couple's faces are at 15–30% height.
  const focus = focusFromFaces({ faces: [{ x: 0.3, y: 0.15, w: 0.15, h: 0.12 }, { x: 0.55, y: 0.18, w: 0.14, h: 0.12 }] })!;
  const c = coverCrop(1200, 1600, 1080, 560, focus);
  const faceTopPx = focus.top * c.height + c.top, faceBottomPx = focus.bottom * c.height + c.top;
  assert.ok(faceTopPx >= 0, "head not cut");
  assert.ok(faceBottomPx <= 560, "chin not cut");
  assert.ok(c.width >= 1080 && c.height >= 560 && c.left <= 0 && c.top <= 0 && c.top >= 560 - c.height);
  // Without face data the upper part is kept (not the centre).
  const d = coverCrop(1200, 1600, 1080, 560, DEFAULT_FOCUS);
  assert.ok(DEFAULT_FOCUS.top * d.height + d.top >= 0);
  assert.equal(focusFromFaces({ faces: [] }), null);
  assert.deepEqual(parseFocus("not json"), DEFAULT_FOCUS);
  assert.equal(isLowRes(640, 480), true);
  assert.equal(isLowRes(1600, 1200), false);
  // PNG header
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 2, 128, 0, 0, 1, 224, 8, 2, 0, 0, 0]);
  assert.deepEqual(imageSize(png), { width: 640, height: 480 });
  // JPEG with an APP0 segment before SOF0
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 1, 224, 2, 128, 3]);
  assert.deepEqual(imageSize(jpg), { width: 640, height: 480 });
});

test("poster preview: version number, photos used, honest buttons when Google isn't connected", () => {
  const base = { brief: "x", postType: "update" as const, title: "", body: "b", posterId: "p", posterUrl: "https://a/p.png", ctaUrl: null };
  const v2 = postAskText("hinglish", 1, { ...base, toGoogle: false, version: 2, photosSent: 3, photosUsed: 2, lowRes: "640×480" });
  assert.match(v2, /Poster ready hai\* \(#1 · version 2\)/);
  assert.match(v2, /3 photos mein se 2 poster pe/);
  assert.match(v2, /640×480/);
  assert.match(v2, /Google pe kuch post \*nahi\* hoga/);
  assert.doesNotMatch(v2, /Upar poster hai/);
  assert.equal(askButtons("hinglish", "abc12345", "GOOGLE_POST", false)[0].title, "Haan, save karo");
  assert.equal(askButtons("hinglish", "abc12345", "GOOGLE_POST", true)[0].title, "Haan, post karo");
  assert.match(postAskText("hinglish", 1, { ...base, toGoogle: true }), /\(#1\)/);
  // Asked BEFORE making anything.
  assert.match(gmbMissingText("hinglish", true), /juda nahi hai/);
  assert.ok(gmbMissingButtons("hinglish").every((b) => b.title.length <= 20));
  assert.equal(wantsGoogle("Google post banao: December offer"), true);
  assert.equal(wantsGoogle("poster banao: December offer"), false);
  assert.equal(isLogoCaption("logo"), true);
  assert.equal(isLogoCaption("logo wala poster banao"), false);
});
