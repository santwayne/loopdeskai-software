import { prisma } from "@/lib/prisma";
import { runSegmentationForBusiness } from "@/lib/run-segmentation";
import { planForBusiness } from "@/lib/growth/planner";
import { executeApproved } from "@/lib/growth/executor";
import { ownerPhoneFor, sendDailyBrief, sendWeeklyReport } from "@/lib/growth/brief";
import { getSettings, inBriefWindow, localParts, ownerTimezone } from "@/lib/growth/settings";
import { logEvent } from "@/lib/logger";
import { growthAllowed } from "@/lib/growth/access";
import { reflect } from "@/lib/growth/learning";

/**
 * One tick of the loop for one business (the hourly cron calls this):
 *  - inside the owner's brief window (briefHour … +3 h, owner's local time,
 *    never 22:00–07:00): re-segment, plan, brief the owner — once a day
 *  - every tick: run approved actions (contact-hour checks are in the executor)
 *  - Mondays (same window): weekly report
 *
 * Bug 10 Dec 2026: the brief went at 1:33 AM. It used to go on the first tick
 * at/after briefHour in the settings' time zone with no upper limit, so a
 * business whose settings said America/Toronto (schema default) got it at
 * night in India, and any business switched on late at night got it right
 * away. Now the hour is the OWNER's (ownerTimezone) and a missed window waits
 * for tomorrow morning.
 */
export async function tick(businessId: string, now = new Date()) {
  const business = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, include: { locations: true } });
  let s = await getSettings(business);
  if (!s.enabled || business.status !== "ACTIVE") return { businessId, skipped: true };
  if (!growthAllowed(business)) return { businessId, skipped: true, reason: "plan does not include the Growth Manager" };
  const tz = ownerTimezone(s, ownerPhoneFor(s, business), business.country);
  if (tz !== s.timezone) {
    // Heal the saved zone too, so the planner's dates (lastPlanDate, planDate) match the owner's day.
    s = await prisma.growthSettings.update({ where: { businessId }, data: { timezone: tz } });
    await logEvent({ businessId, source: "GROWTH", level: "INFO", message: `Growth time zone corrected to ${tz} (owner's number)` });
  }
  const { date, hour, weekday } = localParts(now, tz);
  const out: Record<string, unknown> = { businessId };
  if (inBriefWindow(hour, s.briefHour) && s.lastPlanDate !== date) {
    await runSegmentationForBusiness(businessId);
    // LEARN first (owner decisions + how the automatic actions went), then plan with it.
    try {
      const learned = await reflect(businessId, now);
      if (!learned.skipped && learned.changes.length) out.learned = learned.changes;
    } catch (err) {
      await logEvent({ businessId, source: "GROWTH", level: "WARN", message: "AI operator learning step failed; planning without it", meta: { error: err instanceof Error ? err.message : String(err) } });
    }
    const plan = await planForBusiness(businessId, now);
    out.planned = plan.created.length;
    const brief = await sendDailyBrief(businessId, now);
    out.brief = brief.sent;
    // Visible in Admin → Logs, so "did the brief go?" has an answer.
    const when = `${date} ${String(hour).padStart(2, "0")}:00 ${tz}`;
    await logEvent({
      businessId, source: "GROWTH", level: brief.sent || brief.skipped ? "INFO" : "WARN",
      message: brief.skipped ? `Morning brief not sent: nothing needs the owner's OK today (${when})`
        : brief.sent ? `Morning brief sent (${when})`
        : "Morning brief NOT sent: no owner number, WhatsApp/SMS not set up, or the send failed (see the log just before this)",
    });
  }
  out.executed = (await executeApproved(businessId, now)).filter((r) => r.status === "DONE").length;
  if (weekday === "Mon" && inBriefWindow(hour, s.briefHour)) out.report = !!(await sendWeeklyReport(businessId, now));
  return out;
}

export async function tickAll(now = new Date()) {
  const rows = await prisma.growthSettings.findMany({ where: { enabled: true }, select: { businessId: true } });
  const results = [];
  for (const r of rows) {
    try { results.push(await tick(r.businessId, now)); }
    catch (err) { results.push({ businessId: r.businessId, error: err instanceof Error ? err.message : String(err) }); }
  }
  return results;
}
