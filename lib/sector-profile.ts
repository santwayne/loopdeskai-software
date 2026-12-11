/**
 * Per-industry defaults and wording (Dogra Photography bug list, Dec 2026).
 * Pure module (no database), unit-tested in test/dogra-bug-list.test.ts.
 *
 * A wedding photographer is not a restaurant: customers come once or twice a
 * year with one big booking, the QR goes on the album or the studio counter,
 * there is no Zomato page, and loyalty tiers need much bigger amounts.
 */

export type SectorProfile = {
  /** Readable name for admin lists and the hub ("Photographer / studio"). */
  label: string;
  /** One bill/booking in the owner's words: "bill", "booking". */
  bill: string;
  /** Where the join QR goes, for the QR page. */
  qrWhere: string;
  /** Total spend (₹) that alone makes a customer HIGH_SPENDER (null = only the top-20% rule). */
  highSpenderSpend: number | null;
  /** Loyalty defaults applied when the business is created or moved to this sector. */
  loyalty: { pointsPer100: number; tierGoldSpend: number; tierVipSpend: number; minRedeemPoints: number; referralRewardPoints: number } | null;
  /** Show the Zomato review field (restaurants only). */
  zomato: boolean;
  /** 15-second promo Reel brief for slow weeks, and its end text. */
  reel: (businessName: string) => { brief: string; overlay: string };
};

const GENERIC: SectorProfile = {
  label: "Other",
  bill: "bill",
  qrWhere: "at the counter or on the bill",
  highSpenderSpend: null,
  loyalty: null,
  zomato: false,
  reel: (n) => ({ brief: `15-second vertical promo for ${n}. Friendly, local, ends with "Book today".`, overlay: "Book today" }),
};

const PROFILES: Record<string, Partial<SectorProfile>> = {
  RESTAURANT: {
    label: "Restaurant",
    qrWhere: "on tables or on the bill",
    zomato: true,
    reel: (n) => ({ brief: `15-second vertical food reel for ${n}: close-ups of the best-selling dishes and drinks, steam and pours, warm lighting, ends with "Order today".`, overlay: "Order today" }),
  },
  SALON: { label: "Salon / spa" },
  GYM: { label: "Gym / studio" },
  CLINIC: { label: "Clinic" },
  RETAIL: { label: "Retail" },
  HOME_SERVICES: { label: "Home services" },
  MANUFACTURER: { label: "Manufacturer / brand" },
  PHOTOGRAPHER: {
    label: "Photographer / studio",
    bill: "booking",
    qrWhere: "at the studio counter, on the album box or on the delivery card",
    // One wedding / pre-wedding booking of ₹10,000+ is a top customer.
    highSpenderSpend: 10_000,
    // 1 point per ₹100, Gold ₹50,000/yr, VIP ₹1,50,000/yr (Dogra bug 6).
    loyalty: { pointsPer100: 1, tierGoldSpend: 50_000, tierVipSpend: 150_000, minRedeemPoints: 200, referralRewardPoints: 500 },
    reel: (n) => ({
      brief: `15-second vertical reel for ${n}, a wedding and event photography studio: best wedding, pre-wedding and baby-shoot moments, smooth slow-motion transitions, soft romantic music, ends with "Book your shoot".`,
      overlay: "Book your shoot",
    }),
  },
};

export function sectorProfile(sector: string | null | undefined): SectorProfile {
  return { ...GENERIC, ...(PROFILES[String(sector ?? "").toUpperCase()] ?? {}) };
}

export const sectorLabel = (sector: string | null | undefined) => sectorProfile(sector).label;

export const isPhotographer = (sector: string | null | undefined) => String(sector ?? "").toUpperCase() === "PHOTOGRAPHER";

/** Business fields to set when an account is created in (or moved to) this sector. */
export function sectorDefaults(sector: string | null | undefined): Partial<NonNullable<SectorProfile["loyalty"]>> {
  const p = sectorProfile(sector);
  return p.loyalty ? { ...p.loyalty } : {};
}

/** Offer ideas for a photographer (shown as templates on the Offers page). */
export const PHOTOGRAPHER_OFFER_TEMPLATES = [
  { id: "anniversary-shoot", title: "Anniversary shoot", message: "Happy anniversary! Celebrate it with a couple shoot at 15% off this month. Reply here to pick a date.", discountPercent: 15, freebie: false, segments: [] as string[] },
  { id: "baby-shoot", title: "Baby / family shoot", message: "We shot your big day — now let us capture the little ones. Book a baby or family shoot this month and get 10 extra edited photos free.", discountPercent: null, freebie: true, segments: ["REGULAR", "HIGH_SPENDER"] },
  { id: "refer-a-couple", title: "Refer a couple", message: "Know someone getting married this season? Refer them to us — when they book, you get a free photo frame and they get 10% off.", discountPercent: 10, freebie: true, segments: [] as string[] },
  { id: "pre-wedding-early", title: "Early-bird pre-wedding", message: "Wedding season is filling up! Book your pre-wedding shoot this month and get 20% off. Limited dates.", discountPercent: 20, freebie: false, segments: ["NEW", "AT_RISK", "DORMANT"] },
  { id: "album-upgrade", title: "Album upgrade", message: "Get your wedding album upgraded to a premium leather cover at a special price this month. Reply YES and we'll share the options.", discountPercent: null, freebie: false, segments: ["HIGH_SPENDER"] },
];
