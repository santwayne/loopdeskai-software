// Dogra Photography bug list (Loopdesk + Regulars, 9 Dec 2026).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { businessPickQuestion, distinctBusinesses, isSwitchCommand, parseBusinessPick } from "../lib/staff-routing";
import { showPlanPicker } from "../lib/hub/customer-plans";
import { computeSegment, DEFAULT_THRESHOLDS } from "../lib/segmentation";
import { toolsForSector, productFitsSector } from "../lib/hub/catalog-rules";
import { sectorDefaults, sectorLabel, sectorProfile } from "../lib/sector-profile";
import { offerTemplatesFor, termsForSector } from "../lib/restaurant";
import { SECTORS } from "../lib/types";
import type { Tool } from "../lib/hub/plans";

// ── 1. Cross-business leak in the WhatsApp "add" command ─────────────────
test("bug 1: a phone that is staff of several businesses is asked which one", () => {
  const q = businessPickQuestion(["Dogra Photography Studio Una", "Wayne E Solutions"]);
  assert.match(q, /1\) Dogra Photography Studio Una/);
  assert.match(q, /2\) Wayne E Solutions/);
  assert.equal(parseBusinessPick("1", 2), 0);
  assert.equal(parseBusinessPick(" 2. ", 2), 1);
  assert.equal(parseBusinessPick("#2", 2), 1);
  assert.equal(parseBusinessPick("3", 2), null);
  assert.equal(parseBusinessPick("1 3", 2), null, "a morning-plan reply is not a pick");
  assert.equal(parseBusinessPick("add Office 8725837692", 2), null);
  assert.ok(isSwitchCommand("switch"));
  assert.ok(isSwitchCommand("Business badlo"));
  assert.ok(!isSwitchCommand("add switch 98765"));
});

test("bug 1: one entry per business, suspended businesses left out", () => {
  const locs = [
    { businessId: "a", business: { status: "ACTIVE" } },
    { businessId: "a", business: { status: "ACTIVE" } },
    { businessId: "b", business: { status: "SUSPENDED" } },
    { businessId: "c", business: { status: "ACTIVE" } },
  ];
  assert.deepEqual(distinctBusinesses(locs).map((l) => l.businessId), ["a", "c"]);
});

test("bug 1: the webhook never routes a multi-business staff phone by guessing", () => {
  const src = readFileSync("app/api/webhook/whatsapp/route.ts", "utf8");
  assert.match(src, /staffLocationsFor\(phones\)/);
  assert.match(src, /resolveStaffBusiness\(/);
  assert.doesNotMatch(src, /prisma\.user\.findFirst\(\{\s*where: \{ role: "MANAGER"/, "the old first-match manager lookup is gone");
});

// ── 2. Billing shows only the client's own plan ──────────────────────────
test("bug 2: no plan list or Change plan once a plan is set", () => {
  assert.equal(showPlanPicker({ customBundleId: "bun_1", frontDeskPlan: null }), false);
  assert.equal(showPlanPicker({ customBundleId: null, frontDeskPlan: "GROW" }), false);
  assert.equal(showPlanPicker({ customBundleId: null, frontDeskPlan: null }), true);
  const page = readFileSync("app/dashboard/billing/page.tsx", "utf8");
  assert.doesNotMatch(page, /Change plan/);
});

// ── 3/5. Tiles by bundle and the photographer category ───────────────────
test("bug 3: the calls tile is only for plans with Calls", () => {
  const home = readFileSync("components/hub-home.tsx", "utf8");
  assert.match(home, /plan\.tools\.includes\("WAYNERING"\)\s*\n?\s*\? <StatCard label="Calls answered, 7 days"/);
});

test("bug 5: Photographer / studio is a category, and it keeps Loyvexa but never Korvo", () => {
  assert.ok(SECTORS.includes("PHOTOGRAPHER"));
  assert.equal(sectorLabel("PHOTOGRAPHER"), "Photographer / studio");
  const all: Tool[] = ["GMB", "VIDEO", "LOYVEXA", "KORVO", "WAYNE_ADS"];
  assert.deepEqual(toolsForSector(all, "PHOTOGRAPHER"), ["GMB", "VIDEO", "LOYVEXA", "WAYNE_ADS"]);
  assert.equal(productFitsSector("korvo", "PHOTOGRAPHER"), false);
  assert.equal(productFitsSector("loyvexa", "PHOTOGRAPHER"), true);
  // Other sectors unchanged.
  assert.deepEqual(toolsForSector(all, "SALON"), ["GMB", "VIDEO", "WAYNE_ADS"]);
  assert.deepEqual(toolsForSector(all, "MANUFACTURER"), all);
});

test("bug 5: photographer offer ideas and reel idea", () => {
  const t = offerTemplatesFor("PHOTOGRAPHER");
  assert.ok(t.length >= 4);
  assert.ok(t.every((x) => !/dish|dessert|table/i.test(x.message)));
  const reel = sectorProfile("PHOTOGRAPHER").reel("Dogra Photography");
  assert.match(reel.brief, /wedding/i);
  assert.equal(reel.overlay, "Book your shoot");
});

// ── 6. High spender from one big booking; photographer tiers ─────────────
test("bug 6: one ₹12,500 booking makes a photographer's customer a High Spender", () => {
  const now = new Date("2026-12-09T10:00:00Z");
  const stats = { visitCount: 1, totalSpend: 12_500, lastSeenAt: now, firstSeenAt: now };
  // Old rule: no percentile (fewer than 5 paying customers) → NEW.
  assert.equal(computeSegment(stats, null, DEFAULT_THRESHOLDS, now), "NEW");
  const photo = { ...DEFAULT_THRESHOLDS, highSpenderSpend: sectorProfile("PHOTOGRAPHER").highSpenderSpend };
  assert.equal(computeSegment(stats, null, photo, now), "HIGH_SPENDER");
  assert.equal(computeSegment({ ...stats, totalSpend: 8_000 }, null, photo, now), "NEW");
  // Dormant still wins.
  assert.equal(computeSegment({ ...stats, lastSeenAt: new Date("2026-08-01") }, null, photo, now), "DORMANT");
});

test("bug 6: photographer loyalty defaults (Gold ₹50,000 / VIP ₹1,50,000)", () => {
  assert.deepEqual(
    { gold: sectorDefaults("PHOTOGRAPHER").tierGoldSpend, vip: sectorDefaults("PHOTOGRAPHER").tierVipSpend },
    { gold: 50_000, vip: 150_000 },
  );
  assert.deepEqual(sectorDefaults("RESTAURANT"), {});
});

// ── 7. Restaurant words ───────────────────────────────────────────────────
test("bug 7: no restaurant words for a photographer", () => {
  const p = sectorProfile("PHOTOGRAPHER");
  assert.equal(p.bill, "booking");
  assert.equal(p.zomato, false);
  assert.doesNotMatch(p.qrWhere, /table|bill/);
  assert.equal(termsForSector("PHOTOGRAPHER").visits, "Bookings");
  assert.match(sectorProfile("RESTAURANT").qrWhere, /tables/);
  const settings = readFileSync("components/front-desk-settings.tsx", "utf8");
  assert.match(settings, /restaurant && field\("zomatoUrl"/);
  assert.doesNotMatch(settings, /SMS \(Canada\)<\/option>/);
});
