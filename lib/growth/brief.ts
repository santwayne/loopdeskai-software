import type { Business, GrowthAction, GrowthSettings, Location } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logEvent } from "@/lib/logger";
import { isPlaceholderPhone, normalizePhone } from "@/lib/phone";
import { countSegments, smsConfigured, twilioSend } from "@/lib/sms";
import { executeAction } from "@/lib/growth/executor";
import { DAY, getSettings, isoWeek, localParts, money } from "@/lib/growth/settings";
import { ACTION_LABEL, ACTION_LABEL_HI, type ActionType } from "@/lib/growth/types";
import { ownerWhatsAppSender, sendOwnerWhatsApp } from "@/lib/whatsapp-send";
import type { WaTemplateKey } from "@/lib/whatsapp-templates";
import { SKIP_ALL_NOTE, acceptPromotion, followUpForOwner, isAutoReply, weeklyLearningLine } from "@/lib/growth/learning";

/**
 * The owner's side of the loop, over SMS (Canada) or WhatsApp (India —
 * owner_brief / owner_weekly templates, replies arrive on the WhatsApp webhook):
 *
 *   8 am brief   "Maple HVAC · Growth Manager, Tue
 *                 This week so far: 3 jobs won, about $2,450.
 *                 Today I'd like to:
 *                 1) Call back Daniel R. (missed call yesterday)
 *                 2) Follow up 2 quotes ($3,100)
 *                 3) Win back 6 quiet customers
 *                 Reply 1, 2, 3, ALL or SKIP."
 *   owner reply  "1 3" / "ALL" / "SKIP" → approves those items and runs them
 *   Monday       weekly report: what the AI did and the revenue it influenced
 */

type Item = { n: number; type: ActionType; actions: GrowthAction[]; label: string };

const firstLoc = (b: Business & { locations: Location[] }) => b.locations.find((l) => l.status === "ACTIVE") ?? b.locations[0];

export function ownerPhoneFor(s: GrowthSettings, b: Business & { locations: Location[] }) {
  const phone = s.ownerPhone || firstLoc(b)?.ownerNotifyPhone || null;
  // A typed-in dummy (+19876543210) is not a number we can brief (bug B14).
  return phone && !isPlaceholderPhone(phone) ? phone : null;
}

export type OwnerChannel =
  | { ok: true; channel: "WHATSAPP" | "SMS"; to: string }
  /** reason: shown to the client, plain words. detail: for Admin → Logs only (server settings by name). */
  | { ok: false; reason: string; detail?: string };

/** Retest 27 Nov 2026, NEW 3: clients never see server setting names. */
export const OWNER_UNREACHABLE = "WhatsApp isn't connected yet, so we can't send you the plan. Please contact Loopdesk support.";

/**
 * How the owner's morning plan will reach them, or exactly why it can't.
 * Used by the sender, the set-up checklist and Admin → Logs, so "why didn't
 * the brief come?" always has one plain answer (bug B2).
 *
 * Order: SMS when the business texts by SMS and a texting number + Twilio
 * are set up; otherwise WhatsApp (own number, or the shared number — owners
 * in any country, see ownerWhatsAppSender); otherwise SMS if possible.
 */
export function ownerChannel(s: GrowthSettings, b: Business & { locations: Location[] }): OwnerChannel {
  const raw = s.ownerPhone || firstLoc(b)?.ownerNotifyPhone || null;
  if (!raw) return { ok: false, reason: "No owner mobile saved (Growth AI → Settings → Your mobile for the brief)." };
  if (isPlaceholderPhone(raw)) return { ok: false, reason: `The owner mobile ${raw} looks like a placeholder. Save the owner's real mobile.` };
  const loc = firstLoc(b);
  const smsFrom = loc?.smsFromNumber || process.env.GROWTH_SMS_FROM;
  const smsOk = !!smsFrom && smsConfigured();
  const waOk = !!ownerWhatsAppSender(loc, b);
  if (b.defaultChannel === "SMS" && smsOk) return { ok: true, channel: "SMS", to: raw };
  if (waOk) return { ok: true, channel: "WHATSAPP", to: raw };
  if (smsOk) return { ok: true, channel: "SMS", to: raw };
  const missing = [
    !smsFrom && "no texting number (Admin → assign one, or set GROWTH_SMS_FROM)",
    !smsConfigured() && "Twilio not set up (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN)",
    "no WhatsApp sender (WHATSAPP_SHARED_PHONE_NUMBER_ID / WHATSAPP_SHARED_ACCESS_TOKEN)",
  ].filter(Boolean);
  return { ok: false, reason: OWNER_UNREACHABLE, detail: `Can't reach the owner: ${missing.join("; ")}.` };
}

/** Groups today's proposals into numbered brief items (one item per action type; single actions keep their own title). */
export function briefItems(actions: GrowthAction[], lang: "hinglish" | "en" = "en"): Item[] {
  const order: ActionType[] = [];
  const byType = new Map<ActionType, GrowthAction[]>();
  for (const a of [...actions].sort((x, y) => y.priority - x.priority)) {
    const t = a.type as ActionType;
    if (!byType.has(t)) { byType.set(t, []); order.push(t); }
    byType.get(t)!.push(a);
  }
  return order.map((type, i) => {
    const list = byType.get(type)!;
    const why = list[0].reason.split(/\.(\s|$)/)[0];
    const label = lang === "hinglish" ? (list.length === 1 ? ACTION_LABEL_HI[type].one : ACTION_LABEL_HI[type].many(list.length))
      : list.length === 1 ? `${list[0].title} (${why.charAt(0).toLowerCase()}${why.slice(1)})` : ACTION_LABEL[type].many(list.length);
    return { n: i + 1, type, actions: list, label };
  });
}

export async function weekStats(businessId: string, now = new Date()) {
  const since = new Date(now.getTime() - 7 * DAY);
  const [done, won] = await Promise.all([
    prisma.growthAction.count({ where: { businessId, status: "DONE", executedAt: { gte: since } } }),
    prisma.growthAction.findMany({ where: { businessId, outcome: "WON", outcomeAt: { gte: since } }, select: { outcomeValue: true } }),
  ]);
  return { done, wins: won.length, value: won.reduce((s, a) => s + (a.outcomeValue ?? 0), 0) };
}

export type BriefLang = "hinglish" | "en";
/** Same language as the rest of the owner's chat (bug 10 Dec 2026: the brief was English, the bot Hinglish). */
export const briefLang = (country: string | null | undefined, messageLanguage?: string | null): BriefLang =>
  messageLanguage && ["hinglish", "hi", "pa"].includes(messageLanguage) ? "hinglish" : messageLanguage === "en" && country !== "IN" ? "en" : country === "IN" ? "hinglish" : "en";

const DAY_HI: Record<string, string> = { Mon: "Somvaar", Tue: "Mangalvaar", Wed: "Budhvaar", Thu: "Guruvaar", Fri: "Shukravaar", Sat: "Shanivaar", Sun: "Ravivaar" };
export const dayName = (weekday: string, lang: BriefLang) => (lang === "hinglish" ? DAY_HI[weekday] ?? weekday : weekday);

export function composeBrief(p: { name: string; weekday: string; items: Item[]; autoCount: number; stats: { wins: number; value: number }; s: GrowthSettings; lang?: BriefLang }) {
  const hi = p.lang === "hinglish";
  const lines = [hi ? `${p.name} · aaj ka plan, ${p.weekday}` : `${p.name} · Growth Manager, ${p.weekday}`];
  if (p.stats.wins) lines.push(hi ? `Pichhle 7 din: ${p.stats.wins} customer wapas aaye, lagbhag ${money(p.s, p.stats.value)}.` : `Last 7 days: ${p.stats.wins} customer${p.stats.wins === 1 ? "" : "s"} won, about ${money(p.s, p.stats.value)}.`);
  if (!p.items.length) return lines.join("\n"); // never sent (sendDailyBrief skips), kept for previews
  lines.push(hi ? "Aaj main ye karna chahta hoon:" : "Today I'd like to:");
  for (const it of p.items) lines.push(`${it.n}) ${it.label}`);
  lines.push(hi ? `Jo karna hai uske number likhiye (${p.items.map((i) => i.n).join(", ")}), ya ALL / SKIP.` : `Reply ${p.items.map((i) => i.n).join(", ")}, ALL or SKIP.`);
  if (p.autoCount) lines.push(hi ? `Apne aap ho raha hai: ${p.autoCount} kaam.` : `Doing automatically: ${p.autoCount} action${p.autoCount === 1 ? "" : "s"}.`);
  return lines.join("\n");
}

type OwnerTemplate = { templateKey: WaTemplateKey; params: string[] };

/**
 * Message to the owner on the channel ownerChannel() picks. `wa` is the
 * approved template for WhatsApp (a morning brief is always outside the
 * 24h window); without it the text goes as free text (only right after the
 * owner wrote to us). If the first channel fails, the other one is tried.
 */
export async function sendToOwner(business: Business & { locations: Location[] }, s: GrowthSettings, body: string, wa?: OwnerTemplate) {
  const ch = ownerChannel(s, business);
  if (!ch.ok) {
    await logEvent({ businessId: business.id, source: "GROWTH", level: "WARN", message: `Owner message not sent: ${ch.detail ?? ch.reason}`, meta: { body } });
    return false;
  }
  const loc = firstLoc(business);
  const viaWhatsApp = () => sendOwnerWhatsApp(business, loc, ch.to, wa ? { ...wa } : { text: body });
  const viaSms = async () => {
    const from = loc?.smsFromNumber || process.env.GROWTH_SMS_FROM;
    if (!from || !smsConfigured()) return false;
    try {
      await twilioSend(from, ch.to, body.length > 900 ? body.slice(0, 897) + "…" : body);
      await prisma.usageEvent.create({ data: { businessId: business.id, type: "SMS_SENT", smsSegments: countSegments(body) } });
      return true;
    } catch (err) {
      await logEvent({ businessId: business.id, source: "GROWTH", level: "ERROR", message: "Owner SMS failed", meta: { error: err instanceof Error ? err.message : String(err) } });
      return false;
    }
  };
  if (ch.channel === "SMS") return (await viaSms()) || (!!ownerWhatsAppSender(loc, business) && (await viaWhatsApp()));
  return (await viaWhatsApp()) || (await viaSms());
}

/** The brief as one line, for the WhatsApp template variable (no new lines allowed there). Only called with items. */
export function briefLine(items: Item[], autoCount: number, lang: BriefLang = "en") {
  const parts = items.map((it) => `${it.n}) ${it.label}`);
  if (autoCount) parts.push(lang === "hinglish" ? `Apne aap ho raha hai: ${autoCount} kaam.` : `Doing automatically: ${autoCount} action${autoCount === 1 ? "" : "s"}.`);
  return parts.join(" ");
}

/**
 * Numbers today's APPROVE-level proposals, saves the numbering, and texts the owner.
 *
 * Bug 10 Dec 2026: with nothing to approve the owner still got "Nothing needs
 * your OK today … Reply with the item numbers, ALL or SKIP" (the template's
 * fixed ending), which contradicts itself. Now no items = no message
 * (skipped: true); what ran automatically shows in the weekly report.
 */
export async function sendDailyBrief(businessId: string, now = new Date()) {
  const business = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, include: { locations: true } });
  const s = await getSettings(business);
  const { date, weekday } = localParts(now, s.timezone);
  const proposals = await prisma.growthAction.findMany({ where: { businessId, status: "PROPOSED", autonomy: "APPROVE", planDate: date } });
  const lang = briefLang(business.country, s.messageLanguage);
  const items = briefItems(proposals, lang);
  if (!items.length) return { body: "", sent: false, skipped: true, items: [] };
  for (const it of items) {
    await prisma.growthAction.updateMany({ where: { id: { in: it.actions.map((a) => a.id) } }, data: { briefDate: date, briefItem: it.n } });
  }
  const autoCount = await prisma.growthAction.count({ where: { businessId, planDate: date, autonomy: "AUTO" } });
  const name = firstLoc(business)?.smsSenderName || business.name;
  const body = composeBrief({ name, weekday: dayName(weekday, lang), items, autoCount, stats: await weekStats(businessId, now), s, lang });
  // Every morning is outside the 24h window, so on WhatsApp this goes as the owner_brief template.
  const sent = await sendToOwner(business, s, body, { templateKey: "owner_brief", params: [name, dayName(weekday, lang), briefLine(items, autoCount, lang)] });
  return { body, sent, skipped: false, items: items.map((i) => ({ n: i.n, type: i.type, count: i.actions.length })) };
}

/** "1 3", "1,2", "all", "skip" → which brief items. null = not a brief reply. */
export function parseOwnerReply(text: string): { approve: number[] | "ALL"; skip: boolean } | null {
  const t = text.trim().toLowerCase().replace(/[.!]+$/, "");
  if (/^(all|yes all|ok all|sab|haan sab)$/.test(t)) return { approve: "ALL", skip: false };
  if (/^(skip|no|none|nahi)$/.test(t)) return { approve: [], skip: true };
  if (/^\d{1,2}([\s,&]+(and\s+)?\d{1,2})*$/.test(t)) return { approve: [...new Set(t.split(/[^\d]+/).filter(Boolean).map(Number))], skip: false };
  return null;
}

/**
 * Called by the SMS webhook before normal inbox handling. Returns true when
 * the text came from a Growth Manager owner and was handled as an approval.
 */
export async function handleOwnerReply(location: Location & { business: Business }, fromRaw: string, body: string, now = new Date()) {
  const business = await prisma.business.findUnique({ where: { id: location.businessId }, include: { locations: true } });
  if (!business) return false;
  const s = await prisma.growthSettings.findUnique({ where: { businessId: business.id } });
  if (!s?.enabled) return false;
  const owner = ownerPhoneFor(s, business);
  const from = normalizePhone(fromRaw, business.country), ownerN = owner ? normalizePhone(owner, business.country) : null;
  if (!from || !ownerN || from !== ownerN) return false;
  const lang = briefLang(business.country, s.messageLanguage);
  // "AUTO" answers the AI operator's "may I do this by myself?" question (lib/growth/learning.ts).
  if (isAutoReply(body)) {
    const msg = await acceptPromotion(business.id, lang);
    if (!msg) return false; // nothing was asked: let the normal chat handle it
    await sendToOwner(business, s, msg);
    return true;
  }
  const cmd = parseOwnerReply(body);
  if (!cmd) return false;
  const withFollowUp = async (text: string) => {
    const extra = await followUpForOwner(business.id, lang, now).catch(() => "");
    return extra ? `${text}\n\n${extra}` : text;
  };

  const latest = await prisma.growthAction.findFirst({ where: { businessId: business.id, briefDate: { not: null } }, orderBy: { briefDate: "desc" }, select: { briefDate: true } });
  if (!latest?.briefDate) return false;
  const pending = await prisma.growthAction.findMany({ where: { businessId: business.id, briefDate: latest.briefDate, status: "PROPOSED" } });

  if (cmd.skip) {
    // A soft no for the day, not a no to each kind (the learning step weighs it lightly).
    await prisma.growthAction.updateMany({ where: { id: { in: pending.map((a) => a.id) } }, data: { status: "SKIPPED", error: SKIP_ALL_NOTE } });
    await sendToOwner(business, s, await withFollowUp(lang === "hinglish" ? "Theek hai, aaj ke sujhav skip kar diye. Kal phir dekhunga." : "OK, skipped today's suggestions. I'll check again tomorrow."));
    return true;
  }
  const chosen = pending.filter((a) => cmd.approve === "ALL" || (a.briefItem != null && (cmd.approve as number[]).includes(a.briefItem)));
  await prisma.growthAction.updateMany({ where: { id: { in: chosen.map((a) => a.id) } }, data: { status: "APPROVED" } });
  let done = 0, waiting = 0;
  for (const a of chosen.slice(0, 20)) {
    const r = await executeAction(a.id, now);
    if (r.status === "DONE") done++; else if (r.status === "DEFERRED") waiting++;
  }
  const hi = lang === "hinglish";
  const parts = [hi ? `${chosen.length} kaam approve ho gaye.` : `Approved ${chosen.length} action${chosen.length === 1 ? "" : "s"}.`];
  if (done) parts.push(hi ? `${done} abhi ho gaye.` : `${done} done now.`);
  if (waiting) parts.push(hi ? `${waiting} contact hours mein jaayenge.` : `${waiting} will go out in contact hours.`);
  await sendToOwner(business, s, await withFollowUp(parts.join(" ")));
  return true;
}

/** Monday report (once per ISO week). */
export async function sendWeeklyReport(businessId: string, now = new Date()) {
  const business = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, include: { locations: true } });
  const s = await getSettings(business);
  const week = isoWeek(localParts(now, s.timezone).date);
  if (s.lastReportWeek === week) return null;
  const st = await weekStats(businessId, now);
  const byType = await prisma.growthAction.groupBy({ by: ["type"], where: { businessId, status: "DONE", executedAt: { gte: new Date(now.getTime() - 7 * DAY) } }, _count: { _all: true } });
  const top = byType.sort((a, b) => b._count._all - a._count._all).slice(0, 3)
    .map((r) => { const l = ACTION_LABEL[r.type as ActionType]; if (!l) return null; const t = r._count._all === 1 ? l.one : l.many(r._count._all); return t.charAt(0).toLowerCase() + t.slice(1); }).filter(Boolean);
  const name = firstLoc(business)?.smsSenderName || business.name;
  const body = [
    `${name} · your week with the Growth Manager`,
    `I took ${st.done} action${st.done === 1 ? "" : "s"}${top.length ? `: ${top.join(", ")}` : ""}.`,
    st.wins ? `${st.wins} customer${st.wins === 1 ? "" : "s"} booked or came back after, about ${money(s, st.value)} in revenue influenced.` : "No bookings traced back to them yet; I'll keep going.",
    await weeklyLearningLine(businessId, now).catch(() => ""),
  ].filter(Boolean).join("\n");
  await sendToOwner(business, s, body, { templateKey: "owner_weekly", params: [name, body.split("\n").slice(1).join(" ")] });
  await prisma.growthSettings.update({ where: { businessId }, data: { lastReportWeek: week } });
  return body;
}
