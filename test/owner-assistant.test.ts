import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  askFromButton, briefFrom, budgetFrom, discountFrom, isAdsButton, isAdsEscape, ownerLang, parseAskReply, parseIntent, ruleIntent, segmentsFrom,
} from "../lib/owner-assistant/intent";
import { askButtons, offerAskText, postAskText, reviewAskText, reviewTemplateParams, statsText } from "../lib/owner-assistant/messages";
import { cleanPosterWords, headlineSize, pickTheme, posterUrl } from "../lib/owner-assistant/poster";
import { reviewsToAsk } from "../lib/owner-assistant/reviews";
import { EVERYONE } from "../lib/owner-assistant/assistant";
import { WA_TOOLS, checkToolMessage, contactTools, ownerSendCheck, pickOwnerToolRoute } from "../lib/hub/tool-whatsapp";
import { TOOL_TEMPLATE_DEFS, lintToolTemplates, toolMetaTemplates } from "../lib/hub/tool-templates";
import { WA_TEMPLATE_DEFS, allMetaTemplates } from "../lib/whatsapp-templates";

/**
 * Owner's WhatsApp assistant (Nov 2026): the owner runs the business from
 * WhatsApp; every action waits for their Haan; Wayne Ads Manager talks to them
 * on the same Loopdesk number.
 */

test("owner's commands are understood without AI (Hinglish and English)", () => {
  assert.deepEqual(ruleIntent("is hafte kitne customers aaye?"), { kind: "stats", topic: "customers", days: 7 });
  assert.deepEqual(ruleIntent("offers ka result batao"), { kind: "stats", topic: "offers", days: 7 });
  assert.deepEqual(ruleIntent("is mahine ads ka report"), { kind: "stats", topic: "ads", days: 30 });
  assert.deepEqual(ruleIntent("How did we do today?"), null); // no number word: the AI decides
  assert.equal(ruleIntent("aaj ka hisaab")?.kind, "stats");

  const offer = ruleIntent("purane customers ko 20% off ka offer bhejo");
  assert.equal(offer?.kind, "create_offer");
  if (offer?.kind === "create_offer") { assert.equal(offer.discountPercent, 20); assert.deepEqual(offer.segments, ["AT_RISK", "DORMANT"]); }

  const post = ruleIntent("Google post banao: weekend pe live music");
  assert.equal(post?.kind, "google_post");
  if (post?.kind === "google_post") { assert.equal(post.poster, true); assert.equal(post.offer, false); }
  if (post?.kind === "google_post") assert.equal(post.brief, "weekend pe live music");
  assert.equal(briefFrom("Google post banao poster ke saath, Saturday raat live music"), "Saturday raat live music");
  const plain = ruleIntent("google post banao bina poster");
  assert.equal(plain?.kind === "google_post" && plain.poster, false);

  assert.deepEqual(ruleIntent("iska ad banao ₹500 roz"), { kind: "ad_from_post", dailyBudget: 500 });
  assert.deepEqual(ruleIntent("is post ka ad chalao"), { kind: "ad_from_post", dailyBudget: null });
  assert.equal(ruleIntent("IELTS coaching ka ad banao Model Town 15000")?.kind, "create_ad");
  assert.equal(ruleIntent("help")?.kind, "help");
  // Things that are not commands stay with the old flow (Loyvexa dealer bot, inbox).
  for (const t of ["hi", "points", "STOP", "START", "order status", "1 3", "ALL"]) assert.equal(ruleIntent(t), null, t);
});

test("Haan / Na / Badlo, with or without the ask number, and the buttons", () => {
  assert.deepEqual(parseAskReply("haan"), { decision: "YES", no: null, text: null });
  assert.deepEqual(parseAskReply("Haan 3"), { decision: "YES", no: 3, text: null });
  assert.deepEqual(parseAskReply("yes #12"), { decision: "YES", no: 12, text: null });
  assert.deepEqual(parseAskReply("na 4"), { decision: "NO", no: 4, text: null });
  assert.deepEqual(parseAskReply("badlo 3: thoda formal karo"), { decision: "EDIT", no: 3, text: "thoda formal karo" });
  assert.deepEqual(parseAskReply("Badlo blue colour"), { decision: "EDIT", no: null, text: "blue colour" });
  assert.equal(parseAskReply("skip"), null); // the morning plan's SKIP
  assert.equal(parseAskReply("1 3"), null); // the morning plan's items
  assert.equal(parseAskReply("haan bhai kal milte"), null);

  const id = "ckabcdefghij1234";
  assert.deepEqual(askFromButton(`ld:ask:${id}:yes`), { askId: id, decision: "YES" });
  assert.deepEqual(askFromButton(`ld:ask:${id}:edit`), { askId: id, decision: "EDIT" });
  assert.equal(askFromButton("draft:12:launch"), null);
  assert.equal(isAdsButton("draft:12:launch"), true);
  assert.equal(isAdsButton("alert:7:yes"), true);
  assert.equal(isAdsButton(`ld:ask:${id}:yes`), false);
  assert.equal(isAdsEscape("menu"), true);
  assert.equal(isAdsEscape("Model Town"), false);

  const b = askButtons("hinglish", id, "OFFER");
  assert.equal(b.length, 3);
  assert.ok(b.every((x) => x.title.length <= 20));
  assert.deepEqual(b.map((x) => x.id), [`ld:ask:${id}:yes`, `ld:ask:${id}:edit`, `ld:ask:${id}:no`]);
});

test("the AI's answer is used only within what the owner said", () => {
  assert.deepEqual(parseIntent({ intent: "stats", topic: "ads", days: 30 }, "ads ka haal?"), { kind: "stats", topic: "ads", days: 30 });
  // The AI added a 25% the owner never wrote: dropped.
  const o = parseIntent({ intent: "create_offer", brief: "weekend offer", discountPercent: 25, segments: ["REGULAR", "HACKER"] }, "regulars ko weekend offer");
  assert.equal(o.kind === "create_offer" && o.discountPercent, null);
  assert.deepEqual(o.kind === "create_offer" && o.segments, ["REGULAR"]);
  assert.equal(parseIntent({ intent: "ad_from_post", dailyBudget: 900 }, "iska ad banao 500").kind === "ad_from_post" && (parseIntent({ intent: "ad_from_post", dailyBudget: 900 }, "iska ad banao 500") as { dailyBudget: number | null }).dailyBudget, null);
  assert.deepEqual(parseIntent({ intent: "rm -rf" }, "x"), { kind: "unknown" });
  assert.deepEqual(parseIntent(null, "x"), { kind: "unknown" });

  assert.equal(discountFrom("15 percent off"), 15);
  assert.equal(discountFrom("2 for 1"), null);
  assert.equal(budgetFrom("₹1,200 roz"), 1200);
  assert.equal(budgetFrom("800 per day"), 800);
  assert.equal(budgetFrom("5 km"), null);
  assert.deepEqual(segmentsFrom("sabko"), []);
  for (const t of ["sabko bhejo", "sab customers ko", "everyone"]) assert.ok(EVERYONE.test(t), t);
  assert.ok(!EVERYONE.test("purane customers"));
  assert.equal(ownerLang("IN"), "hinglish");
  assert.equal(ownerLang("CA", "en"), "en");
  assert.equal(ownerLang("CA", "pa"), "hinglish");
});

test("previews show exactly what will happen, before it happens", () => {
  const review = { reviewId: "r1", reviewer: "Priya", stars: 2, comment: "Waited 40 minutes", reply: "Sorry Priya, we'll fix the wait." };
  const rt = reviewAskText("hinglish", 3, review);
  assert.match(rt, /#3/); assert.match(rt, /⭐⭐/); assert.match(rt, /Waited 40 minutes/); assert.match(rt, /Sorry Priya/); assert.match(rt, /Kam rating/);
  const params = reviewTemplateParams("Glow Salon", 3, review);
  assert.equal(params.length, WA_TEMPLATE_DEFS.find((d) => d.key === "owner_review_reply")!.vars.length);

  const pt = postAskText("hinglish", 4, { brief: "x", postType: "update", title: "Live music", body: "Is Saturday live music!", posterId: "p", posterUrl: "https://a/p.png", ctaUrl: null, toGoogle: true });
  assert.match(pt, /Google post ready/); assert.match(pt, /Is Saturday live music!/);
  assert.match(postAskText("en", 4, { brief: "x", postType: "update", title: "", body: "b", posterId: null, posterUrl: null, ctaUrl: null, toGoogle: false }), /Nothing is posted on Google/);

  const ot = offerAskText("hinglish", 5, { brief: "x", title: "20% off", message: "Aapke liye 20% off!", discountPercent: 20, freebie: false, segments: ["AT_RISK", "DORMANT"], audience: 124, photoId: null });
  assert.match(ot, /124 log/); assert.match(ot, /contact hours/); assert.match(ot, /Haan = bhej do/);
  assert.match(offerAskText("en", 5, { brief: "x", title: "t", message: "m", discountPercent: null, freebie: false, segments: [], audience: 0, photoId: null }), /Nobody can get this offer/);
});

test("numbers the owner asks for, in plain words", () => {
  const t = statsText("hinglish", {
    days: 7,
    customers: { total: 640, reachable: 410, newInPeriod: 23, visitsInPeriod: 180, bySegment: { REGULAR: 120, AT_RISK: 60, DORMANT: 90 } },
    offers: { offers: 2, sent: 300, cameBack: 41, revenue: 28500 },
    reviews: { googleWaiting: 2, ratings: 35, avgRating: 4.6 },
    ads: { spend: 3500, leads: 14, cpl: 250, won: 3, activeCampaigns: 1 },
  });
  assert.match(t, /Kul 640 customers/); assert.match(t, /410 ko offer/); assert.match(t, /23 naye/);
  assert.match(t, /41 customer offer ke baad 14 din mein wapas aaye, ₹28,500/);
  assert.match(t, /2 Google review/); assert.match(t, /average 4\.6/);
  assert.match(t, /₹3,500 kharch, 14 leads \(₹250 per lead\)/);
  assert.match(statsText("en", { days: 30, ads: null }), /isn't in your package/);
  assert.match(statsText("en", { days: 7, ads: { error: "timeout" } }), /Couldn't get ad numbers/);
});

test("posters: readable words, nothing invented, a theme per sector or colour wish", () => {
  const w = cleanPosterWords({ headline: "  **Weekend Live Music at UJOY Model Town Ludhiana Punjab**  ", subline: "x".repeat(200), badge: "free mocktail", footer: "Aaj hi aaiye" }, "fallback");
  assert.ok(w.headline.length <= 42 && !w.headline.includes("*"));
  assert.equal(w.subline.length, 90);
  assert.equal(w.badge, "FREE MOCKTAIL");
  assert.equal(cleanPosterWords(null, "").headline, "Special this week");
  assert.ok(headlineSize("Short") > headlineSize("A much much longer headline here"));
  assert.equal(pickTheme("SALON"), "ROSE");
  assert.equal(pickTheme("RESTAURANT", "blue colour karo"), "OCEAN");
  assert.equal(posterUrl("abc123", "https://app.x/"), "https://app.x/api/media/posters/abc123.png");
});

test("new Google reviews: recent, not asked before, newest first, a few at a time", () => {
  const now = new Date("2026-11-29T12:00:00Z");
  const r = (id: string, daysAgo: number, reply: string | null = null) => ({ id, posted_at: new Date(now.getTime() - daysAgo * 864e5).toISOString(), reply_text: reply, star_rating: 5 });
  const out = reviewsToAsk([r("old", 20), r("a", 1), r("b", 0.1), r("c", 2), r("d", 3), r("done", 0.5), r("replied", 0.2, "thanks")], new Set(["gmb:done"]), now);
  assert.deepEqual(out.map((x) => x.id), ["b", "a", "c"]);
});

test("Wayne Ads Manager sends on the Loopdesk number: owner only, buttons allowed, 24h window", () => {
  assert.equal(WA_TOOLS["wayne-ads"], "WAYNE_ADS");
  const buttons = {
    to: "919800000077",
    message: { type: "interactive", interactive: { type: "button", header: { type: "image", image: { link: "https://cdn.example/p.jpg" } }, body: { text: "Aapka ad ready hai" }, action: { buttons: [{ type: "reply", reply: { id: "draft:12:launch", title: "Haan, launch karo" } }, { type: "reply", reply: { id: "draft:12:change", title: "Badlo" } }] } } },
  };
  const ok = checkToolMessage(buttons, "WAYNE_ADS");
  assert.equal(ok.kind, "interactive");
  assert.equal((ok.message.interactive as { action: { buttons: unknown[] } }).action.buttons.length, 2);
  // Only owner-only tools may send buttons, and never links.
  assert.throws(() => checkToolMessage(buttons, "LOYVEXA"), /catalog_message/);
  assert.throws(() => checkToolMessage({ ...buttons, message: { ...buttons.message, interactive: { ...buttons.message.interactive, header: { type: "image", image: { link: "http://evil" } } } } }, "WAYNE_ADS"), /https/);
  assert.throws(() => checkToolMessage({ ...buttons, message: { type: "interactive", interactive: { type: "button", body: { text: "x" }, action: { buttons: [1, 2, 3, 4] } } } }, "WAYNE_ADS"), /1-3 buttons/);

  const now = new Date("2026-11-29T12:00:00Z");
  const owner = ["919800000077"];
  assert.equal(ownerSendCheck({ to: "919811111111", ownerDigits: owner, kind: "text", lastInboundAt: now, now })?.code, "NOT_OWNER");
  const closed = ownerSendCheck({ to: owner[0], ownerDigits: owner, kind: "interactive", lastInboundAt: new Date(now.getTime() - 25 * 3600e3), now });
  assert.equal(closed?.code, "OUTSIDE_WINDOW"); assert.equal(closed?.metaCode, 131047); assert.equal(closed?.status, 409);
  assert.equal(ownerSendCheck({ to: owner[0], ownerDigits: owner, kind: "template", lastInboundAt: null, now }), null);
  assert.equal(ownerSendCheck({ to: owner[0], ownerDigits: owner, kind: "text", lastInboundAt: new Date(now.getTime() - 3600e3), now }), null);

  // Ads Manager never takes customers' / dealers' messages, and never the owner's free chat.
  assert.deepEqual(contactTools(["WAYNE_ADS", "LOYVEXA", "GMB"]), ["LOYVEXA", "GMB"]);
  assert.equal(pickOwnerToolRoute("b1", null, null, false), null);
});

test("Wayne Ads templates are submitted with ours, with their quick-reply buttons", () => {
  const ads = TOOL_TEMPLATE_DEFS.filter((d) => d.tool === "WAYNE_ADS").map((d) => d.name).sort();
  assert.deepEqual(ads, ["loopdesk_ads_alert", "loopdesk_ads_preview", "loopdesk_ads_report", "loopdesk_ads_update"]);
  const preview = toolMetaTemplates().find((t) => t.name === "loopdesk_ads_preview")!;
  assert.deepEqual(preview.components[1], { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Haan, launch karo" }, { type: "QUICK_REPLY", text: "Badlo" }] });
  assert.deepEqual(lintToolTemplates(), []);
  // Our own template names never clash with the tool ones.
  const ours = new Set(allMetaTemplates().map((t) => t.name));
  assert.ok(!ads.some((n) => ours.has(n)));
  assert.ok(allMetaTemplates().some((t) => t.name.endsWith("owner_review_reply")));
});

test("webhook: the assistant runs for the owner before and after the morning-plan replies", () => {
  const src = readFileSync("app/api/webhook/whatsapp/route.ts", "utf8");
  const staff = src.indexOf("handleStaffMessage(location");
  const before = src.indexOf('handleOwnerMessage(ownerCtx, "before-brief")');
  const brief = src.indexOf("handleOwnerReply(location");
  const after = src.indexOf('handleOwnerMessage(ownerCtx, "after-brief")');
  const notInbox = src.indexOf("text: OWNER_NOT_INBOX");
  assert.ok(staff > 0 && staff < before && before < brief && brief < after && after < notInbox);
  // The planner doesn't repeat a review the owner already got on WhatsApp.
  assert.match(readFileSync("lib/growth/planner.ts", "utf8"), /asked\.has\(`gmb:\$\{r\.id\}`\)/);
});
