import { test } from "node:test";
import assert from "node:assert/strict";
import type { Business } from "@prisma/client";
import {
  captionFor, changeChannels, channelList, channelWish, channelWords, cleanHashtags, isChannelOnlyChange, latLngFromMapsUrl, missingWished, parseChannelList, pickChannels,
} from "../lib/social/channels";
import { connectionsOf, connectionsText } from "../lib/social/connections";
import { areaFrom, brandFieldFrom, helpText, parseIntent, ruleIntent } from "../lib/owner-assistant/intent";
import { askButtons, askChannels, postAskText, publishingText, publishResultText, studioStartedText, type PostAskPayload } from "../lib/owner-assistant/messages";
import { mediaOf, statusFrom, studioLanguage, usableChannels } from "../lib/social/posts";
import { publishInstagram, publishFacebook, MetaError, metaLoginUrl } from "../lib/social/meta";

/** Social posting flow, Dec 2026: WhatsApp → AI Studio → owner's Haan → Google + Facebook + Instagram → ad. */

const ALL = ["GOOGLE", "FACEBOOK", "INSTAGRAM"] as const;

test("channels: the owner's words narrow where a post goes", () => {
  assert.deepEqual(channelWish("post banao: weekend offer"), { only: null, not: [] });
  assert.deepEqual(channelWish("sirf Instagram pe daalo"), { only: ["INSTAGRAM"], not: [] });
  assert.deepEqual(channelWish("only on facebook and insta"), { only: ["FACEBOOK", "INSTAGRAM"], not: [] });
  assert.deepEqual(channelWish("facebook pe mat daalo"), { only: null, not: ["FACEBOOK"] });
  assert.deepEqual(channelWish("google pe nahi"), { only: null, not: ["GOOGLE"] });
  assert.deepEqual(channelWish("reel banao weekend"), { only: null, not: [] }, "a Reel isn't 'only Instagram'");
  assert.deepEqual(pickChannels(["GOOGLE", "FACEBOOK"], { only: null, not: [] }), ["GOOGLE", "FACEBOOK"]);
  assert.deepEqual(pickChannels(["GOOGLE", "FACEBOOK"], { only: ["INSTAGRAM"], not: [] }), [], "not connected → nowhere");
  assert.deepEqual(missingWished(["GOOGLE", "FACEBOOK"], { only: ["INSTAGRAM"] }), ["INSTAGRAM"]);
  assert.deepEqual(pickChannels([...ALL], { only: null, not: ["GOOGLE"] }), ["FACEBOOK", "INSTAGRAM"]);
  assert.deepEqual(parseChannelList("instagram, GOOGLE,foo,GOOGLE"), ["INSTAGRAM", "GOOGLE"]);
  assert.equal(channelList(["INSTAGRAM", "GOOGLE"]), "GOOGLE,INSTAGRAM");
  assert.equal(channelWords([...ALL], "hinglish"), "Google, Facebook aur Instagram");
  assert.equal(channelWords(["FACEBOOK"], "en"), "Facebook");
  assert.deepEqual(usableChannels([...ALL], ["FACEBOOK"]), ["FACEBOOK"]);
});

test("Badlo: a channel-only change doesn't remake the picture", () => {
  assert.equal(isChannelOnlyChange("sirf instagram pe"), true);
  assert.equal(isChannelOnlyChange("facebook pe mat daalo"), true);
  assert.equal(isChannelOnlyChange("sab jagah daalo"), true);
  assert.equal(isChannelOnlyChange("thoda chhota karo"), false);
  assert.equal(isChannelOnlyChange("sirf insta pe aur text bada karo"), false, "a content change too → remake");
  const cur = ["GOOGLE", "FACEBOOK"] as const, conn = [...ALL];
  assert.deepEqual(changeChannels([...cur], conn, "sirf instagram pe"), ["INSTAGRAM"]);
  assert.deepEqual(changeChannels([...cur], conn, "facebook pe mat daalo"), ["GOOGLE"]);
  assert.deepEqual(changeChannels([...cur], conn, "instagram pe bhi daalo"), [...ALL]);
  assert.deepEqual(changeChannels([...cur], conn, "sab jagah daalo"), [...ALL]);
});

test("captions per channel: Google plain, Facebook with link + tags, Instagram tags ≤ 2,200", () => {
  const p = { body: "Weekend special on pre-wedding shoots.", hashtags: "#wedding photography, prewedding", ctaUrl: "https://wa.me/919041436801" };
  assert.equal(captionFor("GOOGLE", p), "Weekend special on pre-wedding shoots.");
  assert.equal(captionFor("FACEBOOK", p), "Weekend special on pre-wedding shoots.\n\nhttps://wa.me/919041436801\n\n#wedding #photography #prewedding");
  assert.equal(captionFor("INSTAGRAM", p), "Weekend special on pre-wedding shoots.\n\n#wedding #photography #prewedding");
  assert.equal(captionFor("INSTAGRAM", { body: "x".repeat(3000) }).length, 2200);
  assert.equal(captionFor("INSTAGRAM", { body: "Already tagged #wedding", hashtags: "#more" }), "Already tagged #wedding", "no second set of tags");
  assert.equal(cleanHashtags(Array.from({ length: 40 }, (_, i) => `t${i}`)).length, 30, "Instagram allows 30");
  assert.deepEqual(cleanHashtags(["#A", "a", "#", "b c"]), ["#A", "#bc"], "a list item is one tag");
});

test("Google Maps link → ad location pin", () => {
  assert.deepEqual(latLngFromMapsUrl("https://www.google.com/maps/place/Dogra+Studio/@31.4685,76.2708,17z/data=!3m1"), { lat: 31.4685, lng: 76.2708 });
  assert.deepEqual(latLngFromMapsUrl("https://maps.google.com/?q=30.9010,75.8573"), { lat: 30.901, lng: 75.8573 });
  assert.deepEqual(latLngFromMapsUrl("https://www.google.com/maps/place/x/data=!4m6!3m5!1s0x0:0x0!8m2!3d30.88!4d75.79"), { lat: 30.88, lng: 75.79 });
  assert.equal(latLngFromMapsUrl("https://maps.app.goo.gl/AbC123"), null, "short links carry no pin");
});

const biz = (over: Partial<Business> = {}) => ({
  name: "Dogra Studio", brandLogoMediaId: null, brandPhone: null, brandWebsite: null, brandInstagram: null, brandAddress: null, brandLat: null, brandLng: null,
  fbPageId: null, fbPageName: null, fbPageToken: null, igUserId: null, igUsername: null, metaError: null, ...over,
}) as Business;

test("connections: what's connected and what's missing, for the home card and WhatsApp", () => {
  const none = connectionsOf(biz(), { gmbConnected: false, gmbInPlan: true });
  assert.deepEqual(none.channels, []);
  assert.deepEqual(none.missing, ["logo", "address", "phone", "website", "google", "facebook", "instagram"]);
  const full = connectionsOf(biz({ brandLogoMediaId: "m1", brandAddress: "Una", brandPhone: "98", brandWebsite: "d.in", fbPageId: "1", fbPageToken: "t", fbPageName: "Dogra", igUserId: "17", igUsername: "dogra" }), { gmbConnected: true, gmbInPlan: true });
  assert.deepEqual(full.channels, [...ALL]);
  assert.deepEqual(full.missing, []);
  const fbOnly = connectionsOf(biz({ fbPageId: "1", fbPageToken: "t" }), { gmbConnected: false, gmbInPlan: false, firstLocation: { address: "Outlet road", pickupPhone: "+91 9", bookingUrl: null } });
  assert.deepEqual(fbOnly.channels, ["FACEBOOK"]);
  assert.equal(fbOnly.address, "Outlet road", "falls back to the outlet");
  assert.ok(!fbOnly.missing.includes("google"), "Google not in plan isn't 'missing'");
  const txt = connectionsText("hinglish", none, "https://portal.loopdeskai.com/connect/meta?t=abc");
  assert.match(txt, /❌ Facebook/);
  assert.match(txt, /address: Model Town/);
  assert.match(txt, /connect\/meta\?t=abc/);
  assert.match(connectionsText("en", full, null), /Everything is connected/);
});

test("WhatsApp commands: video / AI photo / connections / branding", () => {
  assert.deepEqual(ruleIntent("video banao: weekend special"), { kind: "make_media", media: "AI_VIDEO", brief: "weekend special" });
  assert.deepEqual(ruleIntent("reel bana do diwali offer"), { kind: "make_media", media: "AI_VIDEO", brief: "diwali offer" });
  assert.deepEqual(ruleIntent("AI photo banao: new menu"), { kind: "make_media", media: "AI_PHOTO", brief: "new menu" });
  assert.equal(ruleIntent("post banao: weekend offer")?.kind, "google_post");
  assert.equal(ruleIntent("photo banao new arrivals")?.kind, "google_post");
  assert.equal(ruleIntent("connections batao")?.kind, "connections");
  assert.equal(ruleIntent("facebook connect karo")?.kind, "connections");
  assert.equal(ruleIntent("instagram jodo")?.kind, "connections");
  assert.deepEqual(ruleIntent("address: Model Town, Ludhiana"), { kind: "set_brand", field: "address", value: "Model Town, Ludhiana" });
  assert.deepEqual(ruleIntent("website: dogra.in"), { kind: "set_brand", field: "website", value: "dogra.in" });
  assert.equal(ruleIntent("phone: 12")?.kind ?? null, null, "too short to be a phone");
  assert.deepEqual(brandFieldFrom("maps: Model Town"), { kind: "set_brand", field: "address", value: "Model Town" }, "maps without a link = address");
  // Old commands are unchanged.
  assert.equal(ruleIntent("purane customers ko 20% off ka offer photo ke saath bhejo")?.kind, "create_offer");
  assert.equal(ruleIntent("facebook ads ka result")?.kind, "stats");
  assert.deepEqual(ruleIntent("iska ad banao ₹500 roz"), { kind: "ad_from_post", dailyBudget: 500 });
  // The AI's answer: never an address the owner didn't write.
  assert.deepEqual(parseIntent({ intent: "set_brand", field: "address", value: "Sector 17, Chandigarh" }, "hamara address model town hai"), { kind: "unknown" });
  assert.deepEqual(parseIntent({ intent: "make_media", media: "AI_VIDEO", brief: "sale" }, "sale ki video"), { kind: "make_media", media: "AI_VIDEO", brief: "sale" });
  assert.match(helpText("hinglish", { gmb: true, ads: true, studio: true, social: true }), /video banao/);
  assert.doesNotMatch(helpText("hinglish", { gmb: true, ads: true }), /video banao/);
});

test("ad in one message: budget + area, so Ads Manager doesn't ask the location", () => {
  assert.deepEqual(ruleIntent("iska ad chalao ₹500 roz Model Town Ludhiana"), { kind: "ad_from_post", dailyBudget: 500, area: "Model Town Ludhiana" });
  assert.deepEqual(ruleIntent("is video ka ad chalao 300 daily in Sarabha Nagar"), { kind: "ad_from_post", dailyBudget: 300, area: "Sarabha Nagar" });
  assert.equal(areaFrom("is post ka ad chalao"), null);
  assert.equal(areaFrom("iska ad facebook pe chalao 1000 roz"), null);
});

const post = (over: Partial<PostAskPayload> = {}): PostAskPayload => ({
  brief: "weekend", postType: "update", title: "Weekend special", body: "20% off this weekend.", posterId: null, posterUrl: null, ctaUrl: null, toGoogle: true,
  contentPostId: "cp1", channels: [...ALL], mediaKind: "AI_PHOTO", mediaUrl: "https://a/x.jpg", hashtags: "#sale", ...over,
});

test("the owner's preview says where it goes, and Haan posts there", () => {
  const t = postAskText("hinglish", 7, post());
  assert.match(t, /\*Post ready hai\* \(#7\)/);
  assert.match(t, /Kahan jaayega: Google, Facebook aur Instagram/);
  assert.match(t, /#sale/);
  assert.match(t, /Haan = Google, Facebook aur Instagram pe post/);
  assert.match(postAskText("en", 7, post({ mediaKind: "AI_VIDEO", version: 2 })), /\*Your video is ready\* \(#7 · version 2\)/);
  assert.match(postAskText("hinglish", 7, post({ channels: ["FACEBOOK"], missing: ["INSTAGRAM"] })), /Instagram abhi juda nahi hai/);
  assert.match(postAskText("hinglish", 7, post({ channels: [] })), /sirf save hoga/);
  assert.match(postAskText("hinglish", 7, post({ channels: ["GOOGLE"], mediaKind: "POSTER" })), /Google post ready hai/);
  assert.deepEqual(askChannels({ toGoogle: true }), ["GOOGLE"], "old asks: Google");
  assert.deepEqual(askChannels({ toGoogle: false, channels: ["INSTAGRAM"] }), ["INSTAGRAM"]);
  assert.equal(askButtons("hinglish", "abc12345", "GOOGLE_POST", true)[0].title, "Haan, post karo");
  assert.match(publishingText("hinglish", 7, [...ALL], true), /Instagram video mein 2–5 minute/);
  assert.match(studioStartedText("hinglish", "AI_VIDEO", 2, false), /2 photos use ho rahi hain/);
});

test("result per channel, with links and what failed", () => {
  const ok = { ok: true, url: "https://www.instagram.com/p/abc" };
  assert.match(publishResultText("hinglish", 7, ["FACEBOOK", "INSTAGRAM"], { FACEBOOK: { ok: true }, INSTAGRAM: ok }), /✅ #7: post live ho gaya — Facebook aur Instagram/);
  const partial = publishResultText("en", 7, ["GOOGLE", "INSTAGRAM"], { GOOGLE: { ok: false, error: "Google Profile isn't connected" }, INSTAGRAM: ok });
  assert.match(partial, /live on Instagram, but not on Google/);
  assert.match(partial, /Google: Google Profile isn't connected/);
  assert.match(partial, /write "yes 7"/);
  assert.equal(statusFrom(["GOOGLE", "INSTAGRAM"], { GOOGLE: { ok: true, at: "" }, INSTAGRAM: { ok: true, at: "" } }), "PUBLISHED");
  assert.equal(statusFrom(["GOOGLE", "INSTAGRAM"], { GOOGLE: { ok: true, at: "" }, INSTAGRAM: { ok: false, at: "" } }), "PARTIAL");
  assert.equal(statusFrom(["GOOGLE"], {}), "FAILED");
});

test("media per channel: a video's picture goes to Google", () => {
  assert.deepEqual(mediaOf({ mediaKind: "AI_VIDEO", mediaUrl: "https://s/v.mp4", thumbUrl: "https://a/t.jpg" }), { media: { kind: "VIDEO", url: "https://s/v.mp4" }, photo: "https://a/t.jpg" });
  assert.deepEqual(mediaOf({ mediaKind: "POSTER", mediaUrl: "https://a/p.jpg", thumbUrl: null }), { media: { kind: "IMAGE", url: "https://a/p.jpg" }, photo: "https://a/p.jpg" });
  assert.deepEqual(mediaOf({ mediaKind: "NONE", mediaUrl: null, thumbUrl: null }), { media: null, photo: null });
  assert.equal(studioLanguage("hinglish", "IN"), "Hinglish (Hindi in Roman script)");
  assert.equal(studioLanguage("en", "CA"), "English");
});

type Call = { url: string; body: string | null };
function fakeFetch(answers: Array<Record<string, unknown>>) {
  const calls: Call[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), body: typeof init?.body === "string" ? init.body : null });
    const a = answers.shift() ?? {};
    return new Response(JSON.stringify(a), { status: a.error ? 400 : 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = real; } };
}

test("Instagram: container → wait until FINISHED → publish → permalink", async () => {
  const f = fakeFetch([{ id: "C1" }, { status_code: "IN_PROGRESS" }, { status_code: "FINISHED" }, { id: "M1" }, { permalink: "https://www.instagram.com/reel/M1" }]);
  try {
    const r = await publishInstagram({ id: "17841", token: "tok" }, { kind: "VIDEO", url: "https://s/v.mp4" }, "Hello #sale", { pollMs: 1 });
    assert.deepEqual(r, { id: "M1", url: "https://www.instagram.com/reel/M1" });
    assert.match(f.calls[0].url, /\/17841\/media$/);
    assert.match(f.calls[0].body ?? "", /media_type=REELS/);
    assert.match(f.calls[0].body ?? "", /video_url=https%3A%2F%2Fs%2Fv.mp4/);
    assert.match(f.calls[3].url, /\/17841\/media_publish$/);
    assert.match(f.calls[3].body ?? "", /creation_id=C1/);
  } finally { f.restore(); }
});

test("Instagram: a processing error is reported, not published", async () => {
  const f = fakeFetch([{ id: "C1" }, { status_code: "ERROR", status: "Unsupported format" }]);
  try {
    await assert.rejects(publishInstagram({ id: "1", token: "t" }, { kind: "IMAGE", url: "https://a/x.png" }, "c", { pollMs: 1 }), /Unsupported format/);
    assert.equal(f.calls.length, 2);
  } finally { f.restore(); }
});

test("Facebook: photo with message; an expired token asks to reconnect", async () => {
  const f = fakeFetch([{ id: "P1", post_id: "123_456" }, { error: { message: "Session has expired", code: 190 } }]);
  try {
    const r = await publishFacebook({ id: "123", token: "t" }, { kind: "IMAGE", url: "https://a/x.jpg" }, "Hi");
    assert.deepEqual(r, { id: "123_456", url: "https://www.facebook.com/123_456" });
    assert.match(f.calls[0].url, /\/123\/photos$/);
    assert.match(f.calls[0].body ?? "", /message=Hi/);
    const err = await publishFacebook({ id: "123", token: "t" }, { kind: "VIDEO", url: "https://s/v.mp4" }, "Hi").catch((e) => e);
    assert.ok(err instanceof MetaError && err.needsReconnect);
  } finally { f.restore(); }
});

test("Facebook Login link and the signed WhatsApp connect link", async () => {
  process.env.META_APP_ID = "123"; process.env.SESSION_SECRET = "test-secret-1234567890";
  const url = new URL(metaLoginUrl("STATE", "https://portal.loopdeskai.com"));
  assert.equal(url.searchParams.get("redirect_uri"), "https://portal.loopdeskai.com/api/social/meta/callback");
  assert.match(url.searchParams.get("scope") ?? "", /instagram_content_publish/);
  const { signConnect, verifyConnect, sealUserToken, openUserToken } = await import("../lib/social/link-token");
  const t = await signConnect({ b: "biz1", by: "owner:whatsapp", ret: "whatsapp" });
  assert.deepEqual(await verifyConnect(t), { b: "biz1", by: "owner:whatsapp", ret: "whatsapp" });
  assert.equal(await verifyConnect(`${t}x`), null, "tampered");
  const sealed = await sealUserToken({ b: "biz1", by: "u", ret: "dashboard" }, "EAAG-user-token");
  assert.doesNotMatch(sealed, /EAAG/, "the token isn't readable in the URL");
  assert.equal((await openUserToken(sealed))?.t, "EAAG-user-token");
});
