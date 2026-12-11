import type { GrowthAction, GrowthSettings } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logEvent } from "@/lib/logger";
import { DAY, autonomyFor, localParts, parseJson } from "@/lib/growth/settings";
import { ACTION_LABEL, ACTION_LABEL_HI, ACTION_TYPES, CUSTOMER_CONTACT, type ActionType } from "@/lib/growth/types";

/**
 * LEARN (v2): the AI operator learns from the OWNER, not only from results.
 *
 * The planner already learns which actions win customers back (learnedWinRates).
 * This adds the second half of the loop — what the owner does with each idea:
 *
 *   approved as-is  → the owner trusts this kind of action
 *   edited          → the owner likes the idea, not the words
 *   skipped         → the owner doesn't want this kind of action
 *   ignored         → left to expire (a soft no)
 *
 * and turns it into four behaviours:
 *
 *  1. Ranking  — kinds the owner keeps approving move up the morning plan,
 *                kinds they keep skipping move down (preferenceWeight).
 *  2. Cooldown — a kind the owner has clearly said no to (6+ decisions, ≤15%
 *                accepted, last 4 all no) is not proposed for 21 days.
 *  3. Earned autonomy — after 10 approvals in a row (≤1 edit, no failures)
 *                the AI ASKS the owner once whether it may do that kind by
 *                itself. It never promotes itself: the owner replies AUTO.
 *  4. Safety demotion — an AUTO kind that starts failing (3+ failures in 14
 *                days) or makes customers opt out (2+ within 2 days of a
 *                message) goes back to "ask me first" on its own. Becoming
 *                more careful needs no permission; becoming less careful does.
 *
 * Every change is written to GrowthLearningLog with the plain reason and told
 * to the owner on their next WhatsApp/SMS reply (owner messages outside the
 * 24 h window need a template, so notices ride on the reply instead).
 *
 * The pure functions below hold all the rules (unit-tested in
 * test/ai-operator-learning.test.ts); the DB wrappers only load and save.
 */

export type OwnerDecision = "APPROVED" | "EDITED" | "SKIPPED" | "IGNORED";

/** Set on the payload when the owner changed the AI's text before approving. */
export const OWNER_EDITED = "ownerEdited";
/** error text on actions closed by "SKIP" for the whole day — a soft no, not a no to each kind. */
export const SKIP_ALL_NOTE = "Owner skipped the whole day";

export const LEARN_WINDOW_DAYS = 90;
export const COOLDOWN = { minDecisions: 6, maxAcceptance: 0.15, lastNo: 4, days: 21 } as const;
export const PROMOTE = { streak: 10, maxEdits: 1, declineDays: 30, askTtlDays: 3 } as const;
export const DEMOTE = { windowDays: 14, failures: 3, optOuts: 2, optOutHours: 48 } as const;

export type LearningState = {
  cooldownUntil?: Partial<Record<ActionType, string>>;
  declinedUntil?: Partial<Record<ActionType, string>>;
  pendingPromotion?: { type: ActionType; askedAt: string } | null;
  /** Plain-words notes for the owner (both languages), sent with the next reply and then cleared. */
  notices?: Notice[];
  /** A kind ready to be asked about on the owner's next reply (set by reflect). */
  promotionReady?: ActionType | null;
  lastReflectDate?: string;
  /** When the owner turned a paused kind back on: older decisions don't pause it again. */
  resumedAt?: Partial<Record<ActionType, string>>;
};

export type Notice = { en: string; hi: string };

export type TypeFeedback = {
  approved: number; edited: number; skipped: number; ignored: number;
  /** Newest first. */
  recent: OwnerDecision[];
};

export const emptyFeedback = (): TypeFeedback => ({ approved: 0, edited: 0, skipped: 0, ignored: 0, recent: [] });

export function readLearning(s: Pick<GrowthSettings, "learning"> | { learning?: string | null }): LearningState {
  return parseJson<LearningState>((s as { learning?: string | null }).learning ?? "{}", {});
}

/**
 * What the OWNER decided on one action, or null when the owner didn't decide
 * (it ran on AUTO, it's still waiting, or the system skipped it — opt-out, no consent).
 */
export function ownerDecisionOf(a: Pick<GrowthAction, "status" | "autonomy" | "error" | "payload">): OwnerDecision | null {
  if (a.autonomy === "AUTO") return null;
  switch (a.status) {
    case "PROPOSED": return null;
    case "EXPIRED": return "IGNORED";
    case "SKIPPED":
      if (!a.error) return "SKIPPED";
      return a.error === SKIP_ALL_NOTE ? "IGNORED" : null;
    case "APPROVED": case "EXECUTING": case "DONE": case "FAILED":
      return parseJson<Record<string, unknown>>(a.payload, {})[OWNER_EDITED] ? "EDITED" : "APPROVED";
    default: return null;
  }
}

/** Per action type, the owner's decisions. `actions` must be newest first. */
export function summarizeFeedback(actions: Pick<GrowthAction, "type" | "status" | "autonomy" | "error" | "payload">[]) {
  const out = {} as Record<ActionType, TypeFeedback>;
  for (const t of ACTION_TYPES) out[t] = emptyFeedback();
  for (const a of actions) {
    const f = out[a.type as ActionType];
    const d = f && ownerDecisionOf(a);
    if (!d) continue;
    if (d === "APPROVED") f.approved++; else if (d === "EDITED") f.edited++; else if (d === "SKIPPED") f.skipped++; else f.ignored++;
    f.recent.push(d);
  }
  return out;
}

export const decisionsOf = (f: TypeFeedback) => f.approved + f.edited + f.skipped + f.ignored;

/** Share of ideas the owner said yes to (an edit is a 0.8 yes, an expiry half a no). Null with no decisions. */
export function acceptance(f: TypeFeedback): number | null {
  const denom = f.approved + f.edited + f.skipped + 0.5 * f.ignored;
  return denom > 0 ? (f.approved + 0.8 * f.edited) / denom : null;
}

/**
 * Ranking multiplier for the planner, 0.3–1.3. Smoothed toward neutral (a
 * 70% acceptance prior worth 5 decisions) so two skips don't bury a kind.
 */
export function preferenceWeight(f: TypeFeedback): number {
  const prior = 0.7, k = 5;
  const yes = f.approved + 0.8 * f.edited;
  const denom = f.approved + f.edited + f.skipped + 0.5 * f.ignored;
  const smoothed = (yes + prior * k) / (denom + k);
  return Math.round(Math.min(1.3, Math.max(0.3, smoothed / prior)) * 100) / 100;
}

/** The owner has clearly said no to this kind of action. */
export function shouldCooldown(f: TypeFeedback): boolean {
  if (decisionsOf(f) < COOLDOWN.minDecisions) return false;
  const acc = acceptance(f);
  if (acc === null || acc > COOLDOWN.maxAcceptance) return false;
  const last = f.recent.slice(0, COOLDOWN.lastNo);
  return last.length === COOLDOWN.lastNo && last.every((d) => d === "SKIPPED" || d === "IGNORED");
}

/**
 * The owner approved this kind 10 times in a row (at most one edit) and none
 * of them failed: worth asking whether the AI may do it by itself.
 */
export function promotionCandidate(f: TypeFeedback, autonomy: string, failures30d: number): boolean {
  if (autonomy !== "APPROVE") return false;
  const streak = f.recent.slice(0, PROMOTE.streak);
  if (streak.length < PROMOTE.streak) return false;
  if (!streak.every((d) => d === "APPROVED" || d === "EDITED")) return false;
  if (streak.filter((d) => d === "EDITED").length > PROMOTE.maxEdits) return false;
  return failures30d === 0;
}

/** Why an AUTO kind should go back to "ask me first", or null if it's fine. */
export function demotionReason(type: ActionType, s: { done: number; failed: number; optOutsAfter: number }, lang: "hinglish" | "en" = "en"): string | null {
  const label = kindLabel(type, lang);
  const hi = lang === "hinglish";
  if (s.failed >= DEMOTE.failures) return hi
    ? `pichhle ${DEMOTE.windowDays} din mein apne aap kiye "${label}" mein se ${s.failed} fail hue`
    : `${s.failed} of the last ${s.done + s.failed} automatic "${label}" actions failed in ${DEMOTE.windowDays} days`;
  if (CUSTOMER_CONTACT.includes(type) && s.optOutsAfter >= DEMOTE.optOuts) return hi
    ? `"${label}" message ke ${DEMOTE.optOutHours} ghante ke andar ${s.optOutsAfter} customers ne messages band karwaye`
    : `${s.optOutsAfter} customers opted out within ${DEMOTE.optOutHours} hours of an automatic "${label}" message`;
  return null;
}

const addDays = (ymd: string, n: number) => new Date(new Date(`${ymd}T00:00:00Z`).getTime() + n * DAY).toISOString().slice(0, 10);

/** Kinds on cooldown today (YYYY-MM-DD in the business zone). */
export function activeCooldowns(state: LearningState, today: string): Set<ActionType> {
  return new Set(Object.entries(state.cooldownUntil ?? {}).filter(([, until]) => !!until && until > today).map(([t]) => t as ActionType));
}

/** Short plain label of a kind, in the owner's language ("win-backs" / "door hote customers ko wapas bulana"). */
export function kindLabel(type: ActionType, lang: "hinglish" | "en") {
  return lang === "hinglish" ? ACTION_LABEL_HI[type].one : ACTION_LABEL[type].one.toLowerCase();
}

export function promotionAskText(type: ActionType, lang: "hinglish" | "en") {
  return lang === "hinglish"
    ? `Ek sawaal: pichhle ${PROMOTE.streak} baar aapne "${kindLabel(type, lang)}" approve kiya. Kya aage se ye main khud kar diya karoon? Haan ho to AUTO likhiye. Nahi chahiye to kuch mat likhiye, main poochta rahunga.`
    : `One question: you approved "${kindLabel(type, lang)}" the last ${PROMOTE.streak} times. May I do these by myself from now on? Reply AUTO for yes. If not, just ignore this and I'll keep asking first.`;
}

/** "AUTO", "haan auto", "yes auto" → the owner accepts the pending promotion. */
export function isAutoReply(text: string) {
  return /^(auto|yes auto|ok auto|haan auto|han auto|ha auto)$/.test(text.trim().toLowerCase().replace(/[.!]+$/, ""));
}

// ── DB side ─────────────────────────────────────────────────────────────────

async function saveState(businessId: string, state: LearningState) {
  await prisma.growthSettings.update({ where: { businessId }, data: { learning: JSON.stringify(state) } });
}

async function journal(businessId: string, kind: string, actionType: ActionType, detail: string, stats: object = {}) {
  await prisma.growthLearningLog.create({ data: { businessId, kind, actionType, detail: detail.slice(0, 500), stats: JSON.stringify(stats).slice(0, 2000) } });
  await logEvent({ businessId, source: "GROWTH", level: "INFO", message: `AI operator learned: ${detail}`.slice(0, 500), meta: { kind, actionType, stats } });
}

export async function ownerFeedback(businessId: string, now = new Date()) {
  const rows = await prisma.growthAction.findMany({
    where: { businessId, createdAt: { gte: new Date(now.getTime() - LEARN_WINDOW_DAYS * DAY) } },
    select: { type: true, status: true, autonomy: true, error: true, payload: true },
    orderBy: { createdAt: "desc" },
  });
  return summarizeFeedback(rows);
}

/** What the planner needs: ranking weights and kinds on cooldown. */
export async function plannerAdjustments(businessId: string, s: Pick<GrowthSettings, "learning" | "timezone">, now = new Date()) {
  const feedback = await ownerFeedback(businessId, now);
  const weights = {} as Record<ActionType, number>;
  for (const t of ACTION_TYPES) weights[t] = preferenceWeight(feedback[t]);
  const today = localParts(now, s.timezone).date;
  return { weights, cooldown: activeCooldowns(readLearning(s), today) };
}

async function autoStats(businessId: string, type: ActionType, now: Date) {
  const since = new Date(now.getTime() - DEMOTE.windowDays * DAY);
  const rows = await prisma.growthAction.findMany({
    where: { businessId, type, autonomy: "AUTO", status: { in: ["DONE", "FAILED"] }, updatedAt: { gte: since } },
    select: { status: true, executedAt: true, customer: { select: { optedOut: true, optedOutAt: true } } },
  });
  const done = rows.filter((r) => r.status === "DONE");
  const optOutsAfter = done.filter((r) => r.executedAt && r.customer?.optedOut && r.customer.optedOutAt
    && r.customer.optedOutAt >= r.executedAt && r.customer.optedOutAt.getTime() - r.executedAt.getTime() <= DEMOTE.optOutHours * 3600_000).length;
  return { done: done.length, failed: rows.length - done.length, optOutsAfter };
}

/**
 * Once a day, before the plan: look at what the owner did and how the AUTO
 * actions went, and adjust (cooldowns, demotions, a promotion to ask about).
 * Returns what changed, for the logs and tests.
 */
export async function reflect(businessId: string, now = new Date()) {
  const s = await prisma.growthSettings.findUniqueOrThrow({ where: { businessId } });
  const today = localParts(now, s.timezone).date;
  const state = readLearning(s);
  if (state.lastReflectDate === today) return { skipped: true as const };
  const feedback = await ownerFeedback(businessId, now);
  const autonomy = parseJson<Record<string, string>>(s.autonomy, {});
  // Notices saved by an older version were plain strings.
  const notices: Notice[] = (state.notices ?? []).map((n) => (typeof n === "string" ? { en: n, hi: n } : n));
  const cooldownUntil = { ...(state.cooldownUntil ?? {}) };
  const declinedUntil = { ...(state.declinedUntil ?? {}) };
  let pendingPromotion = state.pendingPromotion ?? null;
  const changes: string[] = [];

  // An unanswered promotion question lapses after a few days = a polite no.
  if (pendingPromotion && now.getTime() - new Date(pendingPromotion.askedAt).getTime() > PROMOTE.askTtlDays * DAY) {
    declinedUntil[pendingPromotion.type] = addDays(today, PROMOTE.declineDays);
    await journal(businessId, "PROMOTION_DECLINED", pendingPromotion.type, `No answer to "may I do ${kindLabel(pendingPromotion.type, "en")} by myself?" — I'll keep asking first and won't ask again for ${PROMOTE.declineDays} days.`);
    pendingPromotion = null;
  }

  for (const t of ACTION_TYPES) {
    const f = feedback[t];
    // Cooldowns that ended.
    const until = cooldownUntil[t];
    if (until && until <= today) {
      delete cooldownUntil[t];
      await journal(businessId, "COOLDOWN_END", t, `Trying "${kindLabel(t, "en")}" again after a ${COOLDOWN.days}-day break.`);
      changes.push(`cooldown_end:${t}`);
    }
    // New cooldowns (only for kinds the owner decides on).
    const resumed = state.resumedAt?.[t];
    const recentlyResumed = !!resumed && now.getTime() - new Date(resumed).getTime() < COOLDOWN.days * DAY;
    if (!cooldownUntil[t] && !recentlyResumed && autonomyFor(s, t) !== "AUTO" && shouldCooldown(f)) {
      cooldownUntil[t] = addDays(today, COOLDOWN.days);
      const detail = `You said no to the last ${COOLDOWN.lastNo} "${kindLabel(t, "en")}" ideas (${f.approved + f.edited} yes, ${f.skipped} skipped, ${f.ignored} left), so I've paused them for ${COOLDOWN.days} days.`;
      await journal(businessId, "COOLDOWN", t, detail, f);
      notices.push({ en: detail, hi: `Aapne pichhle ${COOLDOWN.lastNo} "${kindLabel(t, "hinglish")}" sujhav mana kiye, isliye ${COOLDOWN.days} din ke liye ye band kar diye hain. Wapas chahiye to dashboard → Growth AI.` });
      changes.push(`cooldown:${t}`);
    }
    // Safety demotion of AUTO kinds.
    if (autonomyFor(s, t) === "AUTO") {
      const st = await autoStats(businessId, t, now);
      const why = demotionReason(t, st);
      if (why) {
        autonomy[t] = "APPROVE";
        const detail = `I moved "${kindLabel(t, "en")}" back to "ask me first": ${why}.`;
        await journal(businessId, "DEMOTED", t, detail, st);
        notices.push({ en: detail, hi: `"${kindLabel(t, "hinglish")}" ab main khud nahi karunga, pehle aapse poochhunga: ${demotionReason(t, st, "hinglish")}.` });
        changes.push(`demoted:${t}`);
      }
    }
  }

  // One promotion question at a time, never for a kind the owner turned down lately.
  let promotion: ActionType | null = null;
  if (!pendingPromotion) {
    const since = new Date(now.getTime() - 30 * DAY);
    for (const t of ACTION_TYPES) {
      if (t === "PROMO_REEL" || cooldownUntil[t]) continue;
      if (declinedUntil[t] && declinedUntil[t]! > today) continue;
      const level = autonomy[t] ?? autonomyFor(s, t);
      if (level !== "APPROVE") continue;
      const failures = await prisma.growthAction.count({ where: { businessId, type: t, status: "FAILED", updatedAt: { gte: since } } });
      if (promotionCandidate(feedback[t], level, failures)) { promotion = t; break; }
    }
  }

  for (const [t, d] of Object.entries(declinedUntil)) if (d && d <= today) delete declinedUntil[t as ActionType];
  await prisma.growthSettings.update({
    where: { businessId },
    data: {
      autonomy: JSON.stringify(autonomy),
      learning: JSON.stringify({ ...state, cooldownUntil, declinedUntil, pendingPromotion, notices: notices.slice(-5), lastReflectDate: today, promotionReady: promotion } satisfies LearningState),
    },
  });
  return { skipped: false as const, changes, promotion };
}

/**
 * Text to add to the owner's reply right after they answered the brief (the
 * WhatsApp window is open then): pending notices, and the promotion question
 * if one is ready. Clears the notices and marks the question as asked.
 */
export async function followUpForOwner(businessId: string, lang: "hinglish" | "en", now = new Date()) {
  const s = await prisma.growthSettings.findUnique({ where: { businessId } });
  if (!s) return "";
  const state = readLearning(s);
  const parts: string[] = [];
  if (state.notices?.length) parts.push(...state.notices.map((n) => `ℹ️ ${typeof n === "string" ? n : lang === "hinglish" ? n.hi : n.en}`));
  let pendingPromotion = state.pendingPromotion ?? null;
  if (!pendingPromotion && state.promotionReady) {
    pendingPromotion = { type: state.promotionReady, askedAt: now.toISOString() };
    parts.push(promotionAskText(state.promotionReady, lang));
    await journal(businessId, "PROMOTION_ASKED", state.promotionReady, `Asked the owner whether I may do "${kindLabel(state.promotionReady, "en")}" by myself (${PROMOTE.streak} approvals in a row).`);
  }
  if (!parts.length) return "";
  await saveState(businessId, { ...state, notices: [], pendingPromotion, promotionReady: null });
  return parts.join("\n\n");
}

/** The owner replied AUTO: the pending kind runs by itself from now on. Returns the reply, or null when nothing was pending. */
export async function acceptPromotion(businessId: string, lang: "hinglish" | "en") {
  const s = await prisma.growthSettings.findUnique({ where: { businessId } });
  if (!s) return null;
  const state = readLearning(s);
  const p = state.pendingPromotion;
  if (!p) return null;
  const autonomy = parseJson<Record<string, string>>(s.autonomy, {});
  autonomy[p.type] = "AUTO";
  await prisma.growthSettings.update({ where: { businessId }, data: { autonomy: JSON.stringify(autonomy), learning: JSON.stringify({ ...state, pendingPromotion: null }) } });
  await journal(businessId, "PROMOTED", p.type, `The owner said yes: I now do "${kindLabel(p.type, "en")}" by myself and report it weekly. If any start failing, I go back to asking first.`);
  return lang === "hinglish"
    ? `✅ Theek hai, ab "${kindLabel(p.type, lang)}" main khud karunga aur har hafte report dunga. Kuch gadbad hui to wapas pehle poochhunga. Band karna ho to dashboard → Growth AI → Settings.`
    : `✅ Done. I'll do "${kindLabel(p.type, lang)}" by myself from now on and report it weekly. If anything starts going wrong I'll go back to asking first. You can change this in Growth AI → Settings.`;
}

/** One line for the weekly report: what the AI changed by itself this week. */
export async function weeklyLearningLine(businessId: string, now = new Date()) {
  const rows = await prisma.growthLearningLog.findMany({
    where: { businessId, createdAt: { gte: new Date(now.getTime() - 7 * DAY) }, kind: { in: ["COOLDOWN", "DEMOTED", "PROMOTED"] } },
    orderBy: { createdAt: "desc" }, take: 3,
  });
  if (!rows.length) return "";
  return `What I learned: ${rows.map((r) => r.detail.replace(/\.$/, "")).join("; ")}.`;
}
