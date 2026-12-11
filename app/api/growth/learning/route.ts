import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getOwnerBusiness } from "@/lib/session";
import { getSettings } from "@/lib/growth/settings";
import { ACTION_TYPES } from "@/lib/growth/types";
import { acceptance, decisionsOf, ownerFeedback, plannerAdjustments, readLearning } from "@/lib/growth/learning";

/**
 * GET /api/growth/learning — what the AI operator has learned for this business:
 * per action kind, the owner's decisions, the ranking weight and any cooldown,
 * plus the journal of every rule it changed by itself and why.
 */
export async function GET() {
  const business = await getOwnerBusiness();
  if (!business) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const s = await getSettings(business);
  const [feedback, adj, journal] = await Promise.all([
    ownerFeedback(business.id),
    plannerAdjustments(business.id, s),
    prisma.growthLearningLog.findMany({ where: { businessId: business.id }, orderBy: { createdAt: "desc" }, take: 50 }),
  ]);
  const state = readLearning(s);
  return NextResponse.json({
    kinds: ACTION_TYPES.map((t) => {
      const f = feedback[t];
      const acc = acceptance(f);
      return {
        type: t, approved: f.approved, edited: f.edited, skipped: f.skipped, ignored: f.ignored,
        decisions: decisionsOf(f), acceptance: acc === null ? null : Math.round(acc * 100) / 100,
        weight: adj.weights[t], pausedUntil: state.cooldownUntil?.[t] ?? null,
      };
    }),
    pendingPromotion: state.pendingPromotion ?? null,
    journal: journal.map((j) => ({ kind: j.kind, actionType: j.actionType, detail: j.detail, at: j.createdAt })),
  });
}

const resumeSchema = z.object({ resume: z.enum(ACTION_TYPES) });

/** POST /api/growth/learning { resume: "WIN_BACK" } — the owner un-pauses a kind the AI had paused. */
export async function POST(req: NextRequest) {
  const business = await getOwnerBusiness();
  if (!business) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = resumeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const s = await getSettings(business);
  const state = readLearning(s);
  const t = parsed.data.resume;
  if (!state.cooldownUntil?.[t]) return NextResponse.json({ ok: true, alreadyActive: true });
  const cooldownUntil = { ...state.cooldownUntil };
  delete cooldownUntil[t];
  // Count the owner's resume as a fresh start: don't pause it again on the same old skips for 21 days.
  await prisma.growthSettings.update({ where: { businessId: business.id }, data: { learning: JSON.stringify({ ...state, cooldownUntil, resumedAt: { ...(state.resumedAt ?? {}), [t]: new Date().toISOString() } }) } });
  await prisma.growthLearningLog.create({ data: { businessId: business.id, kind: "COOLDOWN_END", actionType: t, detail: `The owner turned "${t}" back on from the dashboard.` } });
  return NextResponse.json({ ok: true });
}
