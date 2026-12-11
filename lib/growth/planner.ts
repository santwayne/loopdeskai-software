import { marketingConsentFilter, mayMarket as consentAllows } from "@/lib/consent";
import { Prisma } from "@prisma/client";
import type { Business, Customer, GrowthSettings, Location } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { gmb, videoStudio, wayneRing } from "@/lib/growth/connectors";
import { writeCopy, type CopyRequest } from "@/lib/growth/copy";
import { DAY, autonomyFor, getSettings, isoWeek, localParts, money, parseJson } from "@/lib/growth/settings";
import { HAS_REAL_PHONE } from "@/lib/instagram-shared";
import { sectorProfile } from "@/lib/sector-profile";
import { plannerAdjustments } from "@/lib/growth/learning";
import { WEEKDAYS, isRestaurant, restaurantWinbackTitle, slowDayOffer, slowestWeekday } from "@/lib/restaurant";
import {
  ACTION_LABEL, ACTION_TYPES, BASE_WIN_RATE, CONVERSION_EVENTS, CUSTOMER_CONTACT, GOAL_WEIGHT, HANDLED_EVENTS,
  type ActionType, type GrowthGoal,
} from "@/lib/growth/types";

function mayMarket(c: { lastSeenAt: Date; consentStatus?: string | null }, country: string | null | undefined, now: Date) {
  return consentAllows(c, country, now);
}

/**
 * DECIDE: turns the timeline into today's plan.
 *
 * 1. Finds candidates with simple, explainable rules (every action carries a
 *    plain-English reason the owner sees).
 * 2. Applies guardrails: opt-outs, max touches per customer per week, one
 *    action per customer per day, the daily cap, tools that aren't connected.
 * 3. Ranks by expected value = value at stake × this business's own win rate
 *    for that action type (learned from past results) × the owner's goal.
 * 4. Has Claude write the customer messages (templates without an API key).
 * 5. Saves them: AUTO actions are approved straight away, APPROVE ones go in
 *    the owner's WhatsApp/SMS brief, SUGGEST ones wait on the dashboard.
 */

type Candidate = {
  type: ActionType;
  customer?: Customer | null;
  locationId?: string | null;
  title: string;
  reason: string;
  value: number;            // value at stake
  dedupeKey: string;
  payload: Record<string, unknown>;
};

const first = (n?: string | null) => (n ?? "").trim().split(/\s+/)[0] || "";
const who = (c?: Customer | null) => (c?.name ? c.name : c ? `+${c.phone}` : "");
const daysAgo = (d: Date, now: Date) => Math.max(0, Math.round((now.getTime() - d.getTime()) / DAY));

/**
 * Plain reason on a win-back card. "Last seen 63 days ago after 0 visits"
 * read oddly (bug B10): with no visits on record the customer was only
 * added to the list, so say that.
 */
export function winBackReason(c: Pick<Customer, "segment" | "visitCount" | "lastSeenAt"> & { firstSeenAt?: Date | null }, now: Date) {
  const label = c.segment === "DORMANT" ? "Dormant" : "At risk";
  if (!c.visitCount) return `${label}: added ${daysAgo(c.firstSeenAt ?? c.lastSeenAt, now)} days ago, never visited.`;
  return `${label}: last seen ${daysAgo(c.lastSeenAt, now)} days ago after ${c.visitCount} visit${c.visitCount === 1 ? "" : "s"}.`;
}

/** LEARN: this business's win rate per action type, smoothed toward the base rate. */
export async function learnedWinRates(businessId: string, now = new Date()) {
  const done = await prisma.growthAction.findMany({
    where: { businessId, status: "DONE", executedAt: { gte: new Date(now.getTime() - 90 * DAY) } },
    select: { type: true, outcome: true },
  });
  const out = {} as Record<ActionType, number>;
  for (const t of ACTION_TYPES) {
    const rows = done.filter((d) => d.type === t);
    const wins = rows.filter((d) => d.outcome === "WON").length;
    out[t] = (wins + BASE_WIN_RATE[t] * 10) / (rows.length + 10);
  }
  return out;
}

async function conversionsBetween(businessId: string, from: Date, to: Date) {
  return prisma.growthEvent.count({ where: { businessId, type: { in: CONVERSION_EVENTS }, occurredAt: { gte: from, lt: to } } });
}

async function findCandidates(business: Business & { locations: Location[] }, s: GrowthSettings, now: Date): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const loc = business.locations.find((l) => l.status === "ACTIVE") ?? business.locations[0];
  const restaurant = isRestaurant(business.sector);
  const callOk = wayneRing.available(s);

  // a. Missed leads — called in the last 48h, never got through, no contact since.
  const missed = await prisma.growthEvent.findMany({
    where: { businessId: business.id, type: { in: ["CALL_MISSED", "CALL_SHORT"] }, occurredAt: { gte: new Date(now.getTime() - 2 * DAY) }, customerId: { not: null } },
    include: { customer: true }, orderBy: { occurredAt: "desc" },
  });
  const seenMissed = new Set<string>();
  for (const e of missed) {
    if (!e.customer || seenMissed.has(e.customer.id)) continue;
    seenMissed.add(e.customer.id);
    const after = await prisma.growthEvent.count({ where: { businessId: business.id, customerId: e.customer.id, type: { in: HANDLED_EVENTS }, occurredAt: { gt: e.occurredAt } } });
    if (after > 0) continue;
    const d = parseJson<{ summary?: string }>(e.data, {});
    out.push({
      type: "MISSED_LEAD_CALLBACK", customer: e.customer, locationId: e.locationId,
      title: `${callOk ? "Call back" : "Text"} ${who(e.customer)}`,
      reason: `Called ${daysAgo(e.occurredAt, now) === 0 ? "today" : daysAgo(e.occurredAt, now) === 1 ? "yesterday" : `${daysAgo(e.occurredAt, now)} days ago`} and didn't get through. No contact since.`,
      value: s.avgJobValue, dedupeKey: `MISSED:${e.id}`,
      payload: { channel: callOk ? "CALL" : "TEXT", purpose: "MISSED_LEAD", relationship: "caller", context: d.summary || "Called and hung up before speaking to anyone." },
    });
  }

  // b. Quotes gone quiet — sent 3–30 days ago, not accepted/declined, max 2 follow-ups 5+ days apart.
  const quotes = await prisma.growthEvent.findMany({
    where: { businessId: business.id, type: "QUOTE_SENT", customerId: { not: null }, ref: { not: null },
             occurredAt: { gte: new Date(now.getTime() - 30 * DAY), lt: new Date(now.getTime() - s.quoteFollowupDays * DAY) } },
    include: { customer: true }, orderBy: { occurredAt: "desc" }, take: 50,
  });
  for (const q of quotes) {
    if (!q.customer || !q.ref) continue;
    const closed = await prisma.growthEvent.count({ where: { businessId: business.id, ref: q.ref, type: { in: ["QUOTE_ACCEPTED", "QUOTE_DECLINED", "JOB_DONE", "INVOICE_PAID"] } } });
    if (closed) continue;
    const prior = await prisma.growthAction.findMany({ where: { businessId: business.id, type: "QUOTE_FOLLOW_UP", dedupeKey: { startsWith: `QUOTE:${q.ref}:` } }, orderBy: { createdAt: "desc" } });
    if (prior.length >= 2) continue;
    if (prior[0] && now.getTime() - prior[0].createdAt.getTime() < 5 * DAY) continue;
    const value = q.value ?? s.avgJobValue;
    const d = parseJson<{ description?: string }>(q.data, {});
    const call = callOk && value >= s.callQuoteAbove;
    out.push({
      type: "QUOTE_FOLLOW_UP", customer: q.customer, locationId: q.locationId,
      title: `${call ? "Call" : "Text"} ${who(q.customer)} about their ${money(s, value)} quote`,
      reason: `Quote sent ${daysAgo(q.occurredAt, now)} days ago with no reply${prior.length ? " (second follow-up)" : ""}.`,
      value, dedupeKey: `QUOTE:${q.ref}:${prior.length + 1}`,
      payload: { channel: call ? "CALL" : "TEXT", purpose: "QUOTE_FOLLOWUP", relationship: "customer", quoteRef: q.ref, quoteValue: value,
                 context: `${d.description ? `Quote for ${d.description}, ` : "Quote "}${money(s, value)}, sent ${daysAgo(q.occurredAt, now)} days ago.` },
    });
  }

  // c. Service due — last visit/job one service interval ago.
  if (s.serviceIntervalDays) {
    const due = await prisma.customer.findMany({
      where: { businessId: business.id, optedOut: false, visitCount: { gte: 1 }, ...HAS_REAL_PHONE,
               lastSeenAt: { gte: new Date(now.getTime() - (s.serviceIntervalDays + 60) * DAY), lt: new Date(now.getTime() - (s.serviceIntervalDays - 7) * DAY) } },
      orderBy: { totalSpend: "desc" }, take: 30,
    });
    for (const c of due.filter((x) => mayMarket(x, business.country, now))) {
      out.push({
        type: "SERVICE_DUE", customer: c, locationId: c.locationId,
        title: `Remind ${who(c)} their service is due`,
        reason: `Last visit ${daysAgo(c.lastSeenAt, now)} days ago; your service interval is ${s.serviceIntervalDays} days.`,
        value: c.visitCount ? Math.max(s.avgJobValue, c.totalSpend / c.visitCount) : s.avgJobValue,
        dedupeKey: `SERVICE:${c.id}:${c.lastSeenAt.toISOString().slice(0, 10)}`,
        payload: { channel: "TEXT", purpose: "SERVICE_DUE", relationship: "customer", context: `Last visit ${daysAgo(c.lastSeenAt, now)} days ago, ${c.visitCount} visits in total.` },
      });
    }
  }

  // d. Win-backs — at-risk / dormant, no win-back in 30 days.
  const quiet = await prisma.customer.findMany({
    where: { businessId: business.id, segment: { in: ["AT_RISK", "DORMANT"] }, optedOut: false, ...HAS_REAL_PHONE, ...marketingConsentFilter(business.country, now),
             OR: [{ lastWinbackAt: null }, { lastWinbackAt: { lt: new Date(now.getTime() - 30 * DAY) } }] },
    orderBy: { totalSpend: "desc" }, take: 30,
  });
  const month = localParts(now, s.timezone).date.slice(0, 7);
  for (const c of quiet) {
    out.push({
      type: "WIN_BACK", customer: c, locationId: c.locationId,
      title: restaurant && c.visitCount ? restaurantWinbackTitle(who(c), daysAgo(c.lastSeenAt, now)) : `Win back ${who(c)}`,
      reason: winBackReason(c, now),
      value: c.visitCount ? Math.max(s.avgJobValue * 0.5, c.totalSpend / c.visitCount) : s.avgJobValue * 0.5,
      dedupeKey: `WINBACK:${c.id}:${month}`,
      payload: { channel: "TEXT", purpose: "WINBACK", relationship: "customer",
                 context: c.visitCount ? `${c.visitCount} past visits, last one ${daysAgo(c.lastSeenAt, now)} days ago.` : `On the customer list for ${daysAgo(c.firstSeenAt ?? c.lastSeenAt, now)} days, no visit recorded yet.` },
    });
  }

  // e. Review requests — visit/job in the last 48h (only when the automatic request
  // and the restaurant rating loop are off; the loop sends the link to 4–5 stars).
  if (!business.autoReviewRequest && !business.autoFeedback && loc?.googleReviewUrl) {
    const visits = await prisma.visit.findMany({
      where: { businessId: business.id, occurredAt: { gte: new Date(now.getTime() - 2 * DAY) } },
      include: { customer: true }, orderBy: { occurredAt: "desc" }, take: 30,
    });
    for (const v of visits) {
      const c = v.customer;
      if (c.lastReviewRequestAt && now.getTime() - c.lastReviewRequestAt.getTime() < 90 * DAY) continue;
      out.push({
        type: "REVIEW_REQUEST", customer: c, locationId: v.locationId,
        title: `Ask ${who(c)} for a Google review`, reason: `Visited ${daysAgo(v.occurredAt, now) === 0 ? "today" : "yesterday"}.`,
        value: s.avgJobValue * 0.2, dedupeKey: `REVIEWREQ:${v.id}`, payload: { channel: "TEXT" },
      });
    }
  }

  // f–h. Google profile and content (GMB Manager / Video Studio).
  const week = isoWeek(localParts(now, s.timezone).date);
  const thisWeek = await conversionsBetween(business.id, new Date(now.getTime() - 7 * DAY), now);
  const lastWeek = await conversionsBetween(business.id, new Date(now.getTime() - 14 * DAY), new Date(now.getTime() - 7 * DAY));
  const slow = lastWeek >= 3 && thisWeek < lastWeek * 0.8;

  if (gmb.available(s)) {
    try {
      const reviews = (await gmb.unrepliedReviews(s)).filter((r) => !r.posted_at || now.getTime() - new Date(r.posted_at).getTime() < 30 * DAY).slice(0, 5);
      // Reviews already sent to the owner on WhatsApp the moment they came in (lib/owner-assistant/reviews.ts).
      const asked = new Set((await prisma.ownerAsk.findMany({ where: { businessId: business.id, dedupeKey: { in: reviews.map((r) => `gmb:${r.id}`) } }, select: { dedupeKey: true } })).map((a) => a.dedupeKey));
      for (const r of reviews) {
        if (asked.has(`gmb:${r.id}`)) continue;
        const draft = r.ai_draft_reply || (await gmb.draftReply(s, r.id).catch(() => "")) || "";
        if (!draft) continue;
        out.push({
          type: "REVIEW_REPLY", title: `Reply to ${r.reviewer_name ? `${r.reviewer_name}'s` : "a"} ${r.star_rating ?? "?"}-star review`,
          reason: `New Google review with no reply${r.star_rating && r.star_rating <= 3 ? " — a low rating, worth answering fast" : ""}.`,
          value: s.avgJobValue * (r.star_rating && r.star_rating <= 3 ? 0.6 : 0.2), dedupeKey: `REVIEWREPLY:${r.id}`,
          payload: { reviewId: r.id, stars: r.star_rating, reviewer: r.reviewer_name, comment: (r.comment ?? "").slice(0, 500), reply: draft },
        });
      }
    } catch { /* GMB down: skip this run, try next time */ }

    const recentPost = await prisma.growthAction.count({ where: { businessId: business.id, type: "GOOGLE_POST", status: { in: ["PROPOSED", "APPROVED", "EXECUTING", "DONE"] }, createdAt: { gte: new Date(now.getTime() - 6 * DAY) } } });
    if (!recentPost) {
      out.push({
        type: "GOOGLE_POST", title: slow ? "Publish a Google offer post for this slow week" : "Publish this week's Google update",
        reason: slow ? `Bookings this week (${thisWeek}) are behind last week (${lastWeek}).` : "No Google post in the last 6 days; fresh posts help local ranking.",
        value: s.avgJobValue * (slow ? 1 : 0.5), dedupeKey: `POST:${week}`,
        payload: { postType: slow ? "offer" : "update", ctaUrl: loc?.bookingUrl ?? null,
                   prompt: slow ? `A friendly limited-time reason to book ${business.name} this week. Do not invent a discount amount.` : `A short, useful seasonal tip from ${business.name} that ends with an invitation to book.` },
      });
    }
  }
  if (slow && videoStudio.available(s)) {
    out.push({
      type: "PROMO_REEL", title: restaurant ? "Make a 15-second dish Reel for this slow week" : "Make a 15-second promo Reel for this slow week",
      reason: `Bookings this week (${thisWeek}) are behind last week (${lastWeek}).`,
      value: s.avgJobValue, dedupeKey: `REEL:${week}`,
      // Reel idea by industry (Dogra bug 5: a photographer gets a wedding-moments reel, not a generic promo).
      payload: { name: `${business.name} — ${restaurant ? "dish reel" : "slow week promo"} ${week}`, ...sectorProfile(business.sector).reel(business.name) },
    });
  }

  // i. Restaurants: on the outlet's slowest weekday, a combo offer to regulars.
  if (restaurant) {
    const since = new Date(now.getTime() - 28 * DAY);
    const recent = await prisma.visit.findMany({ where: { businessId: business.id, occurredAt: { gte: since } }, select: { occurredAt: true } });
    const byDay = [0, 0, 0, 0, 0, 0, 0];
    for (const v of recent) byDay[new Date(v.occurredAt.toLocaleString("en-US", { timeZone: s.timezone })).getDay()]++;
    const slowDay = slowestWeekday(byDay);
    const todayIdx = new Date(now.toLocaleString("en-US", { timeZone: s.timezone })).getDay();
    if (slowDay !== null && slowDay === todayIdx) {
      const offer = slowDayOffer(slowDay, business.name);
      const avgOthers = Math.round((byDay.reduce((t, n) => t + n, 0) - byDay[slowDay]) / 6 / 4);
      out.push({
        type: "SLOW_DAY_OFFER", title: `${WEEKDAYS[slowDay]} is slow — send a combo offer to regulars`,
        reason: `${WEEKDAYS[slowDay]}s had ${Math.round(byDay[slowDay] / 4)} bills a week over the last 4 weeks, other days about ${avgOthers}.`,
        value: s.avgJobValue * 3, dedupeKey: `SLOWDAY:${localParts(now, s.timezone).date}`,
        payload: { offer },
      });
    }
  }
  return out;
}

/** Touches (outbound messages + done contact actions) per customer in the last 7 days. */
async function touchesThisWeek(businessId: string, customerIds: string[], now: Date) {
  const since = new Date(now.getTime() - 7 * DAY);
  const counts = new Map<string, number>();
  if (!customerIds.length) return counts;
  const msgs = await prisma.message.findMany({ where: { businessId, customerId: { in: customerIds }, direction: "OUTBOUND", createdAt: { gte: since } }, select: { customerId: true } });
  const acts = await prisma.growthAction.findMany({ where: { businessId, customerId: { in: customerIds }, status: "DONE", executedAt: { gte: since }, type: { in: CUSTOMER_CONTACT } }, select: { customerId: true, payload: true } });
  for (const m of msgs) counts.set(m.customerId, (counts.get(m.customerId) ?? 0) + 1);
  // Calls don't create Message rows, so count them from actions.
  for (const a of acts) if (a.customerId && parseJson<{ channel?: string }>(a.payload, {}).channel === "CALL") counts.set(a.customerId, (counts.get(a.customerId) ?? 0) + 1);
  return counts;
}

/**
 * `manual` = the owner pressed "Plan now". That must not count as today's
 * scheduled run, or the morning brief would be skipped for the day
 * (lastPlanDate is what the hourly tick checks before sending it).
 */
export async function planForBusiness(businessId: string, now = new Date(), opts: { manual?: boolean } = {}) {
  const business = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, include: { locations: true } });
  const s = await getSettings(business);
  const today = localParts(now, s.timezone).date;

  // Old proposals nobody acted on expire, so the brief never shows stale items.
  await prisma.growthAction.updateMany({
    where: { businessId, status: "PROPOSED", planDate: { lt: today }, createdAt: { lt: new Date(now.getTime() - 2 * DAY) } },
    data: { status: "EXPIRED" },
  });

  const rates = await learnedWinRates(businessId, now);
  const goalW = GOAL_WEIGHT[s.goal as GrowthGoal] ?? {};
  // What the owner taught us (lib/growth/learning.ts): kinds they approve rank higher,
  // kinds they keep saying no to rank lower or rest for a few weeks.
  const learned = await plannerAdjustments(businessId, s, now);
  let cands = (await findCandidates(business, s, now)).filter((c) => !learned.cooldown.has(c.type));

  // Guardrails.
  const ids = [...new Set(cands.map((c) => c.customer?.id).filter(Boolean) as string[])];
  const touches = await touchesThisWeek(businessId, ids, now);
  cands = cands.filter((c) => {
    if (!c.customer || !CUSTOMER_CONTACT.includes(c.type)) return true;
    if (c.customer.optedOut) return false;
    if (c.payload.channel === "TEXT" && c.customer.smsOptedOut && (c.customer.preferredChannel ?? business.defaultChannel) === "SMS") return false;
    return (touches.get(c.customer.id) ?? 0) < s.maxTouchesPerWeek;
  });
  const existing = await prisma.growthAction.findMany({ where: { businessId, dedupeKey: { in: cands.map((c) => c.dedupeKey) } }, select: { dedupeKey: true } });
  const taken = new Set(existing.map((e) => e.dedupeKey));
  cands = cands.filter((c) => !taken.has(c.dedupeKey));

  const scored = cands
    .map((c) => ({ c, ev: c.value * rates[c.type], prio: c.value * rates[c.type] * (goalW[c.type] ?? 1) * (learned.weights[c.type] ?? 1) }))
    .sort((a, b) => b.prio - a.prio);

  // One action per customer per day; respect today's cap. Customers who
  // already have an action today (an earlier "Plan now" press, or this
  // morning's plan) are taken — otherwise pressing "Plan now" twice sent
  // one person a win-back and a service reminder a minute apart (bug B5).
  const todays = await prisma.growthAction.findMany({ where: { businessId, planDate: today }, select: { customerId: true, status: true } });
  const already = todays.length;
  const room = Math.max(0, s.dailyActionCap - already);
  const perCustomer = new Set<string>(todays.filter((a) => a.customerId && a.status !== "EXPIRED").map((a) => a.customerId as string));
  const chosen: typeof scored = [];
  for (const x of scored) {
    if (chosen.length >= room) break;
    const cid = x.c.customer?.id;
    if (cid && perCustomer.has(cid)) continue;
    if (cid) perCustomer.add(cid);
    chosen.push(x);
  }

  // Copy for text messages.
  const loc = business.locations.find((l) => l.status === "ACTIVE") ?? business.locations[0];
  const copyReqs: CopyRequest[] = chosen
    .filter((x) => CUSTOMER_CONTACT.includes(x.c.type) && x.c.type !== "REVIEW_REQUEST" && x.c.payload.channel === "TEXT")
    .map((x) => ({ id: x.c.dedupeKey, type: x.c.type, firstName: first(x.c.customer?.name), context: String(x.c.payload.context ?? x.c.reason), bookingUrl: loc?.bookingUrl }));
  const copy = await writeCopy({ businessId, businessName: loc?.smsSenderName || business.name, language: s.messageLanguage, requests: copyReqs });

  const created = [];
  for (const x of chosen) {
    const autonomy = autonomyFor(s, x.c.type);
    const payload = { ...x.c.payload, ...(copy[x.c.dedupeKey] ? { message: copy[x.c.dedupeKey] } : {}) };
    try {
      created.push(await prisma.growthAction.create({
        data: {
          businessId, locationId: x.c.locationId ?? loc?.id ?? null, customerId: x.c.customer?.id ?? null,
          type: x.c.type, status: autonomy === "AUTO" ? "APPROVED" : "PROPOSED", autonomy,
          title: x.c.title, reason: x.c.reason, payload: JSON.stringify(payload),
          expectedValue: Math.round(x.ev * 100) / 100, priority: Math.round(x.prio * 100) / 100,
          planDate: today, dedupeKey: x.c.dedupeKey,
        },
      }));
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
    }
  }
  if (!opts.manual) await prisma.growthSettings.update({ where: { businessId }, data: { lastPlanDate: today } });
  return { today, created, considered: cands.length, labels: ACTION_LABEL };
}
