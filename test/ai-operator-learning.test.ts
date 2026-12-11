import { test } from "node:test";
import assert from "node:assert/strict";
import type { GrowthAction } from "@prisma/client";
import {
  SKIP_ALL_NOTE, acceptance, activeCooldowns, demotionReason, isAutoReply, ownerDecisionOf, preferenceWeight,
  promotionAskText, promotionCandidate, shouldCooldown, summarizeFeedback, type TypeFeedback,
} from "../lib/growth/learning";

/** AI operator v2: the Growth Manager learns from what the owner does with its ideas. */

type A = Pick<GrowthAction, "type" | "status" | "autonomy" | "error" | "payload">;
const act = (status: string, o: Partial<A> = {}): A => ({ type: "WIN_BACK", status, autonomy: "APPROVE", error: null, payload: "{}", ...o });

test("what counts as the owner's decision", () => {
  assert.equal(ownerDecisionOf(act("DONE")), "APPROVED");
  assert.equal(ownerDecisionOf(act("FAILED")), "APPROVED"); // the owner said yes; the tool failed
  assert.equal(ownerDecisionOf(act("DONE", { payload: JSON.stringify({ ownerEdited: true }) })), "EDITED");
  assert.equal(ownerDecisionOf(act("SKIPPED")), "SKIPPED");
  assert.equal(ownerDecisionOf(act("EXPIRED")), "IGNORED");
  assert.equal(ownerDecisionOf(act("SKIPPED", { error: SKIP_ALL_NOTE })), "IGNORED"); // "SKIP" for the whole day is a soft no
  // Not the owner's decision: still waiting, ran by itself, or the system skipped it (opt-out / no consent).
  assert.equal(ownerDecisionOf(act("PROPOSED")), null);
  assert.equal(ownerDecisionOf(act("DONE", { autonomy: "AUTO" })), null);
  assert.equal(ownerDecisionOf(act("SKIPPED", { error: "Customer opted out or removed" })), null);
});

const fb = (recent: TypeFeedback["recent"]): TypeFeedback => ({
  approved: recent.filter((d) => d === "APPROVED").length, edited: recent.filter((d) => d === "EDITED").length,
  skipped: recent.filter((d) => d === "SKIPPED").length, ignored: recent.filter((d) => d === "IGNORED").length, recent,
});

test("ranking weight: smoothed, so two skips don't bury a kind", () => {
  assert.equal(preferenceWeight(fb([])), 1); // no history = neutral
  const twoSkips = preferenceWeight(fb(["SKIPPED", "SKIPPED"]));
  assert.ok(twoSkips < 1 && twoSkips > 0.6, `two skips: ${twoSkips}`);
  assert.ok(preferenceWeight(fb(Array(12).fill("APPROVED"))) > 1.2);
  assert.equal(preferenceWeight(fb(Array(30).fill("SKIPPED"))), 0.3); // floor, never zero
  assert.equal(acceptance(fb([])), null);
  assert.equal(acceptance(fb(["APPROVED", "SKIPPED"])), 0.5);
});

test("cooldown only after a clear, recent no", () => {
  assert.equal(shouldCooldown(fb(["SKIPPED", "SKIPPED", "SKIPPED"])), false); // too few decisions
  assert.equal(shouldCooldown(fb(["SKIPPED", "IGNORED", "SKIPPED", "SKIPPED", "SKIPPED", "IGNORED"])), true);
  // The owner just said yes again: not a cooldown even with many old skips.
  assert.equal(shouldCooldown(fb(["APPROVED", "SKIPPED", "SKIPPED", "SKIPPED", "SKIPPED", "SKIPPED", "SKIPPED"])), false);
  // Mostly yes in the past keeps acceptance above 15%.
  assert.equal(shouldCooldown(fb(["SKIPPED", "SKIPPED", "SKIPPED", "SKIPPED", "APPROVED", "APPROVED", "APPROVED"])), false);
  const until = { cooldownUntil: { WIN_BACK: "2026-12-20", SERVICE_DUE: "2026-12-01" } };
  assert.deepEqual([...activeCooldowns(until, "2026-12-11")], ["WIN_BACK"]);
});

test("earned autonomy: 10 yeses in a row, at most one edit, no failures — and only ever asked", () => {
  const ten = Array(10).fill("APPROVED") as TypeFeedback["recent"];
  assert.equal(promotionCandidate(fb(ten), "APPROVE", 0), true);
  assert.equal(promotionCandidate(fb(ten), "APPROVE", 1), false); // something failed
  assert.equal(promotionCandidate(fb(ten), "AUTO", 0), false); // already automatic
  assert.equal(promotionCandidate(fb(ten), "SUGGEST", 0), false); // dashboard-only kinds stay put
  assert.equal(promotionCandidate(fb(ten.slice(0, 9)), "APPROVE", 0), false);
  assert.equal(promotionCandidate(fb(["EDITED", "EDITED", ...ten.slice(2)]), "APPROVE", 0), false); // likes the idea, not the words
  assert.equal(promotionCandidate(fb(["SKIPPED", ...ten]), "APPROVE", 0), false); // newest decision was a no
  assert.match(promotionAskText("WIN_BACK", "hinglish"), /AUTO likhiye/);
  assert.match(promotionAskText("WIN_BACK", "en"), /Reply AUTO/);
  assert.equal(isAutoReply("AUTO"), true);
  assert.equal(isAutoReply("haan auto."), true);
  assert.equal(isAutoReply("auto rickshaw"), false);
  assert.equal(isAutoReply("1 2"), false);
});

test("safety demotion: failures or opt-outs send an AUTO kind back to 'ask me first'", () => {
  assert.equal(demotionReason("WIN_BACK", { done: 20, failed: 1, optOutsAfter: 0 }), null);
  assert.match(demotionReason("WIN_BACK", { done: 5, failed: 3, optOutsAfter: 0 }) ?? "", /3 of the last 8/);
  assert.match(demotionReason("WIN_BACK", { done: 9, failed: 0, optOutsAfter: 2 }) ?? "", /opted out/);
  assert.match(demotionReason("WIN_BACK", { done: 5, failed: 3, optOutsAfter: 0 }, "hinglish") ?? "", /fail hue/);
  // A Google post can't make a customer opt out; only failures count there.
  assert.equal(demotionReason("GOOGLE_POST", { done: 4, failed: 0, optOutsAfter: 2 }), null);
});

test("summary groups decisions per kind, newest first", () => {
  const s = summarizeFeedback([
    act("SKIPPED"), act("DONE"), act("EXPIRED", { type: "SERVICE_DUE" }), act("DONE", { autonomy: "AUTO" }), act("PROPOSED"),
  ]);
  assert.deepEqual(s.WIN_BACK.recent, ["SKIPPED", "APPROVED"]);
  assert.equal(s.SERVICE_DUE.ignored, 1);
  assert.equal(s.REVIEW_REPLY.recent.length, 0);
});
