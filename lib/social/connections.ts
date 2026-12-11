import type { Business, GrowthSettings, Location } from "@prisma/client";
import type { Channel } from "@/lib/social/channels";

/**
 * What the business has connected for posting (pure, unit-tested). Shown on
 * the dashboard home (Brand & connections), on Dashboard → Posts, and to the
 * owner on WhatsApp ("connections batao").
 */

type Biz = Pick<Business,
  "name" | "brandLogoMediaId" | "brandPhone" | "brandWebsite" | "brandInstagram" | "brandAddress" | "brandLat" | "brandLng"
  | "fbPageId" | "fbPageName" | "fbPageToken" | "igUserId" | "igUsername" | "metaError"
>;

export type Connections = {
  logo: boolean;
  address: string | null;
  phone: string | null;
  website: string | null;
  /** Ad location pin (from the Google Maps link). */
  pin: boolean;
  google: { connected: boolean; inPlan: boolean };
  facebook: { connected: boolean; name: string | null };
  instagram: { connected: boolean; username: string | null; viaPage: boolean };
  /** Channels a post can go to right now. */
  channels: Channel[];
  /** Things still missing, most important first (plain words, English; the WhatsApp side translates). */
  missing: Array<"logo" | "address" | "phone" | "website" | "google" | "facebook" | "instagram">;
  error: string | null;
};

export function connectionsOf(
  b: Biz,
  opts: { gmbConnected: boolean; gmbInPlan: boolean; firstLocation?: Pick<Location, "address" | "pickupPhone" | "bookingUrl"> | null },
): Connections {
  const fb = !!(b.fbPageId && b.fbPageToken);
  const ig = !!(b.igUserId && b.fbPageToken);
  const address = b.brandAddress?.trim() || opts.firstLocation?.address?.trim() || null;
  const phone = b.brandPhone?.trim() || opts.firstLocation?.pickupPhone?.trim() || null;
  const website = b.brandWebsite?.trim() || null;
  const channels: Channel[] = [
    ...(opts.gmbConnected ? (["GOOGLE"] as const) : []),
    ...(fb ? (["FACEBOOK"] as const) : []),
    ...(ig ? (["INSTAGRAM"] as const) : []),
  ];
  const missing: Connections["missing"] = [];
  if (!b.brandLogoMediaId) missing.push("logo");
  if (!address) missing.push("address");
  if (!phone) missing.push("phone");
  if (!website) missing.push("website");
  if (opts.gmbInPlan && !opts.gmbConnected) missing.push("google");
  if (!fb) missing.push("facebook");
  if (!ig) missing.push("instagram");
  return {
    logo: !!b.brandLogoMediaId, address, phone, website, pin: b.brandLat != null && b.brandLng != null,
    google: { connected: opts.gmbConnected, inPlan: opts.gmbInPlan },
    facebook: { connected: fb, name: b.fbPageName ?? null },
    instagram: { connected: ig, username: b.igUsername ?? (b.brandInstagram || null), viaPage: ig },
    channels, missing, error: b.metaError ?? null,
  };
}

/** Is Google posting ready (GMB in the live plan and a location id set)? Needs the settings, so the caller decides. */
export const gmbReadyFrom = (s: Pick<GrowthSettings, "gmbLocationId">, inPlan: boolean, serverHasGmb: boolean) => inPlan && serverHasGmb && !!s.gmbLocationId;

const LABEL: Record<Connections["missing"][number], string> = {
  logo: "logo", address: "address", phone: "phone number", website: "website", google: "Google Profile", facebook: "Facebook Page", instagram: "Instagram",
};

/** The owner's "connections batao" answer on WhatsApp. */
export function connectionsText(lang: "hinglish" | "en", c: Connections, connectUrl: string | null) {
  const yes = "✅", no = "❌";
  const hi = lang === "hinglish";
  const lines = [
    hi ? "*Aapki branding aur connections*" : "*Your branding and connections*",
    `${c.logo ? yes : no} Logo`,
    `${c.address ? yes : no} Address${c.address ? `: ${c.address}` : ""}`,
    `${c.phone ? yes : no} Phone${c.phone ? `: ${c.phone}` : ""}`,
    `${c.website ? yes : no} Website${c.website ? `: ${c.website}` : ""}`,
    `${c.google.connected ? yes : no} Google Profile${c.google.connected ? "" : c.google.inPlan ? (hi ? " (team jodegi)" : " (our team connects it)") : (hi ? " (package mein nahi)" : " (not in your package)")}`,
    `${c.facebook.connected ? yes : no} Facebook${c.facebook.name ? `: ${c.facebook.name}` : ""}`,
    `${c.instagram.connected ? yes : no} Instagram${c.instagram.connected && c.instagram.username ? `: @${c.instagram.username}` : ""}`,
  ];
  if (c.error) lines.push("", hi ? `⚠️ Facebook/Instagram mein dikkat: ${c.error}` : `⚠️ Facebook/Instagram problem: ${c.error}`);
  const todo = c.missing.filter((m) => m !== "google");
  if (todo.length) {
    lines.push("", hi ? "Jo baaki hai, yahin likh ke bhar sakte hain:" : "You can fill in what's missing right here:");
    if (todo.includes("logo")) lines.push(hi ? "• Logo ki photo bhejiye caption \"logo\" ke saath" : "• Send your logo as a photo with the caption \"logo\"");
    if (todo.includes("address")) lines.push(hi ? "• \"address: Model Town, Ludhiana\"" : "• \"address: 12 King St, Toronto\"");
    if (todo.includes("phone")) lines.push(hi ? "• \"phone: 98765 43210\"" : "• \"phone: 416 555 0123\"");
    if (todo.includes("website")) lines.push(hi ? "• \"website: yourshop.in\"" : "• \"website: yourshop.ca\"");
    if ((todo.includes("facebook") || todo.includes("instagram")) && connectUrl) {
      lines.push(hi ? `• Facebook + Instagram jodne ke liye ye link kholiye (30 min chalega):\n${connectUrl}` : `• To connect Facebook + Instagram, open this link (valid 30 min):\n${connectUrl}`);
    } else if (todo.includes("facebook") || todo.includes("instagram")) {
      lines.push(hi ? "• Facebook + Instagram: Loopdesk team jod degi (ya dashboard → Connections)." : "• Facebook + Instagram: the Loopdesk team will connect them (or dashboard → Connections).");
    }
  } else {
    lines.push("", hi ? "Sab juda hai 👍 Ab \"post banao …\" ya \"video banao …\" likhiye." : "Everything is connected 👍 Now write \"make a post …\" or \"make a video …\".");
  }
  return lines.join("\n");
}

/** One short "not connected yet" line for a missing channel the owner asked for. */
export function missingLabel(m: Connections["missing"][number]) { return LABEL[m]; }
