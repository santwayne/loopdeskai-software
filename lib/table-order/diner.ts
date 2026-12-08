/**
 * Diner name and mobile for table QR orders. No Node imports: the diner page
 * (components/table-menu.tsx) and the staff board use these too.
 */

export const NAME_MAX = 60;
export const NAME_REQUIRED = "Apna naam daalein";
export const NAME_TOO_LONG = `Naam ${NAME_MAX} akshar se chhota rakhein`;
export const BAD_PHONE = "Sahi mobile number daalein";

/**
 * Indian mobile → "+91XXXXXXXXXX", or null. 10 digits starting 6–9; a leading
 * +91 / 0091 / 91 (12 digits) / 0 (11 digits) is dropped; spaces and dashes are ignored.
 */
export function normalizeIndianMobile(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let s = raw.trim().replace(/[\s\-().]/g, "");
  if (s.startsWith("+91")) s = s.slice(3);
  else if (s.startsWith("0091")) s = s.slice(4);
  else if (s.length === 12 && s.startsWith("91")) s = s.slice(2);
  else if (s.length === 11 && s.startsWith("0")) s = s.slice(1);
  return /^[6-9]\d{9}$/.test(s) ? `+91${s}` : null;
}

/** Name and mobile are required to place an order (not for waiter / bill requests). */
export function checkDiner(input: { name?: unknown; phone?: unknown }):
  | { ok: true; name: string; phone: string }
  | { ok: false; field: "name" | "phone"; error: string } {
  const name = typeof input.name === "string" ? input.name.trim().replace(/\s+/g, " ") : "";
  if (!name) return { ok: false, field: "name", error: NAME_REQUIRED };
  if (name.length > NAME_MAX) return { ok: false, field: "name", error: NAME_TOO_LONG };
  const phone = normalizeIndianMobile(input.phone);
  if (!phone) return { ok: false, field: "phone", error: BAD_PHONE };
  return { ok: true, name, phone };
}

/** "+919876543210" or old "919876543210" → { href: "tel:+919876543210", label: "+91 98765 43210" }. */
export function phoneLink(stored: string | null | undefined) {
  const d = (stored ?? "").replace(/\D/g, "");
  if (!d) return null;
  const label = d.length === 12 && d.startsWith("91") ? `+91 ${d.slice(2, 7)} ${d.slice(7)}` : `+${d}`;
  return { href: `tel:+${d}`, label };
}
