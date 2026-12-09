import type { Business, Location } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * Dogra bug 1 (Dec 2026): one mobile can be the owner or a manager of more
 * than one business on the shared WhatsApp number (our own test phone was
 * Wayne E Solutions' owner and Dogra's manager). "add Office 98…" from it was
 * routed to whichever business the database returned first, so the customer
 * went into the wrong business and the reply named that business and its
 * customer. Now such a phone is asked once which business it means, and the
 * answer is kept until it sends "switch".
 */

type LocWithBusiness = Location & { business: Business };

/** How long a pending "which business?" question waits for "1" / "2". */
export const PICK_WINDOW_MS = 30 * 60 * 1000;

const SWITCH = /^(switch|switch business|business|change business|business badlo|badlo business|business change)$/i;

export function isSwitchCommand(text: string | null | undefined) {
  return SWITCH.test(String(text ?? "").trim().replace(/[.!?]+$/, ""));
}

/** "1", "2", "#2", "2." → 0-based index into the list, or null. */
export function parseBusinessPick(text: string | null | undefined, count: number): number | null {
  const m = String(text ?? "").trim().match(/^#?\s*(\d{1,2})\s*[.)]?$/);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= count ? n - 1 : null;
}

export function businessPickQuestion(names: string[]) {
  const list = names.map((n, i) => `${i + 1}) ${n}`).join("\n");
  return `Ye number ${names.length} businesses se juda hai:\n${list}\n\nKis business ke liye? Sirf number bhejein (jaise 1). Baad mein badalna ho to "switch" likhein.`;
}

export function businessPickedText(name: string) {
  return `Theek hai, ab aapke messages ${name} ke liye hain. Doosra business chahiye to "switch" likhein.`;
}

/** De-duplicated by business, first location kept; active businesses only. */
export function distinctBusinesses<T extends { businessId: string; business: { status: string } }>(locs: T[]): T[] {
  const seen = new Set<string>();
  return locs.filter((l) => {
    if (l.business.status !== "ACTIVE" || seen.has(l.businessId)) return false;
    seen.add(l.businessId);
    return true;
  });
}

/** Every shared-number location whose business has this phone as owner or manager. */
export async function staffLocationsFor(phones: string[]): Promise<LocWithBusiness[]> {
  const onShared = { whatsappPhoneNumberId: null } as const;
  const first = { where: onShared, orderBy: { createdAt: "asc" as const }, take: 1, include: { business: true } };
  const [settings, notify, managers] = await Promise.all([
    prisma.growthSettings.findMany({ where: { ownerPhone: { in: phones }, enabled: true }, select: { business: { select: { locations: first } } } }),
    prisma.location.findMany({ where: { ...onShared, ownerNotifyPhone: { in: phones } }, orderBy: { createdAt: "asc" }, include: { business: true } }),
    prisma.user.findMany({ where: { role: "MANAGER", phone: { in: phones }, managedBusinessId: { not: null } }, select: { managedBusiness: { select: { locations: first } } } }),
  ]);
  const all: LocWithBusiness[] = [
    ...settings.flatMap((s) => s.business.locations),
    ...notify,
    ...managers.flatMap((m) => m.managedBusiness?.locations ?? []),
  ];
  return distinctBusinesses(all);
}

export type StaffPick =
  | { kind: "location"; location: LocWithBusiness; replay?: string | null; picked?: boolean }
  | { kind: "ask"; location: LocWithBusiness; question: string };

/**
 * Picks the business for a phone that is staff of several. `text` is the
 * message just received. Returns either the location to use (and, right
 * after they answered, the earlier message to run now) or the question to send.
 */
export async function resolveStaffBusiness(phone: string, candidates: LocWithBusiness[], text: string | null | undefined, now = new Date()): Promise<StaffPick> {
  const choice = await prisma.staffBusinessChoice.findUnique({ where: { phone } });
  const byId = new Map(candidates.map((l) => [l.businessId, l]));

  const ask = async (pendingText: string | null): Promise<StaffPick> => {
    await prisma.staffBusinessChoice.upsert({
      where: { phone },
      create: { phone, askedAt: now, options: candidates.map((l) => l.businessId).join(","), pendingText },
      update: { askedAt: now, options: candidates.map((l) => l.businessId).join(","), pendingText, businessId: null, chosenAt: null },
    });
    return { kind: "ask", location: candidates[0], question: businessPickQuestion(candidates.map((l) => l.business.name)) };
  };

  if (isSwitchCommand(text)) return ask(null);

  // The answer to our question.
  if (choice?.askedAt && now.getTime() - choice.askedAt.getTime() < PICK_WINDOW_MS) {
    const options = choice.options.split(",").filter(Boolean);
    const i = parseBusinessPick(text, options.length);
    const loc = i != null ? byId.get(options[i]) : undefined;
    if (loc) {
      await prisma.staffBusinessChoice.update({ where: { phone }, data: { businessId: loc.businessId, chosenAt: now, askedAt: null, pendingText: null } });
      return { kind: "location", location: loc, replay: choice.pendingText, picked: true };
    }
  }

  // Picked before, and still staff there.
  if (choice?.businessId && choice.chosenAt) {
    const loc = byId.get(choice.businessId);
    if (loc) return { kind: "location", location: loc };
  }

  return ask(text ? String(text).slice(0, 1000) : null);
}
