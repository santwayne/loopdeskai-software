import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getOwnerBusiness } from "@/lib/session";
import { parseLatLng, isInIndia } from "@/lib/delivery/rules";
import { deliveryAllowed, ensureWebhookToken } from "@/lib/delivery/service";
import { appUrl, settingsView } from "@/lib/delivery/view";
import { normalizePhone } from "@/lib/pos";

/**
 * Delivery → Settings (owner only).
 * GET   → current settings (secrets only as "set / not set")
 * PATCH → change them. A secret left out (or "") keeps the saved one; null clears it.
 */

const secret = z.string().trim().max(500).nullable().optional();
const schema = z.object({
  enabled: z.boolean().optional(),
  minOrder: z.number().int().min(0).max(100_000).optional(),
  freeAbove: z.number().int().min(0).max(100_000).nullable().optional(),
  feeMode: z.enum(["ACTUAL", "FLAT"]).optional(),
  flatFee: z.number().int().min(0).max(5_000).optional(),
  autoBook: z.boolean().optional(),
  provider: z.enum(["MOCK", "PORTER", "SHIPROCKET"]).optional(),
  apiKey: secret,
  apiUser: z.string().trim().max(200).nullable().optional(),
  accountPhone: z.string().trim().max(20).nullable().optional(),
  testMode: z.boolean().optional(),
  upiId: z.string().trim().max(100).regex(/^$|^[\w.\-]{2,}@[a-zA-Z]{2,}$/, "That doesn't look like a UPI ID (name@bank).").nullable().optional(),
  razorpayKeyId: z.string().trim().max(100).regex(/^$|^rzp_(test|live)_\w+$/, "Razorpay key id starts with rzp_live_ or rzp_test_.").nullable().optional(),
  razorpayKeySecret: secret,
  razorpayWebhookSecret: secret,
  outlets: z.array(z.object({
    id: z.string(),
    pin: z.string().trim().max(500).optional(),
    pincode: z.string().trim().regex(/^$|^\d{6}$/, "Pincode has 6 digits.").optional(),
    city: z.string().trim().max(60).optional(),
    state: z.string().trim().max(60).optional(),
    phone: z.string().trim().max(20).optional(),
  })).max(50).optional(),
});

async function load() {
  const business = await getOwnerBusiness();
  if (!business) return null;
  const locations = await prisma.location.findMany({ where: { businessId: business.id }, orderBy: { createdAt: "asc" } });
  return { business, locations };
}

export async function GET() {
  const ctx = await load();
  if (!ctx) return NextResponse.json({ error: "Only the owner can see delivery settings." }, { status: 403 });
  if (!deliveryAllowed(ctx.business)) return NextResponse.json({ error: "Loopdesk Delivery isn't switched on for this account." }, { status: 403 });
  return NextResponse.json({ settings: settingsView(ctx.business, ctx.locations, appUrl()) });
}

const keepOrSet = (v: string | null | undefined) => (v === undefined || v === "" ? undefined : v);
const nullable = (v: string | null | undefined) => (v === undefined ? undefined : v || null);

export async function PATCH(req: NextRequest) {
  const ctx = await load();
  if (!ctx) return NextResponse.json({ error: "Only the owner can change delivery settings." }, { status: 403 });
  if (!deliveryAllowed(ctx.business)) return NextResponse.json({ error: "Loopdesk Delivery isn't switched on for this account." }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the form." }, { status: 400 });
  const d = parsed.data;
  const country = ctx.business.country === "IN" ? "91" : "1";

  let accountPhone: string | null | undefined = undefined;
  if (d.accountPhone !== undefined) {
    accountPhone = d.accountPhone ? normalizePhone(d.accountPhone, country) : null;
    if (d.accountPhone && !accountPhone) return NextResponse.json({ error: "Enter the partner account's 10-digit mobile." }, { status: 400 });
  }

  // Outlet pickup points.
  const outletUpdates: { id: string; data: Record<string, unknown> }[] = [];
  for (const o of d.outlets ?? []) {
    const loc = ctx.locations.find((l) => l.id === o.id);
    if (!loc) return NextResponse.json({ error: "Unknown outlet." }, { status: 400 });
    const data: Record<string, unknown> = {};
    if (o.pin !== undefined) {
      if (!o.pin) { data.pickupLat = null; data.pickupLng = null; }
      else {
        const p = parseLatLng(o.pin);
        if (!p) return NextResponse.json({ error: `${loc.name}: paste the map pin as "30.9010, 75.8573" or a full Google Maps link (short maps.app.goo.gl links can't be read).` }, { status: 400 });
        if (!isInIndia(p)) return NextResponse.json({ error: `${loc.name}: that map pin isn't in India.` }, { status: 400 });
        data.pickupLat = p.lat; data.pickupLng = p.lng;
      }
    }
    if (o.pincode !== undefined) data.pickupPincode = o.pincode || null;
    if (o.city !== undefined) data.pickupCity = o.city || null;
    if (o.state !== undefined) data.pickupState = o.state || null;
    if (o.phone !== undefined) {
      const ph = o.phone ? normalizePhone(o.phone, country) : null;
      if (o.phone && !ph) return NextResponse.json({ error: `${loc.name}: enter a valid pickup phone.` }, { status: 400 });
      data.pickupPhone = ph;
    }
    outletUpdates.push({ id: loc.id, data });
  }

  await prisma.$transaction([
    prisma.business.update({
      where: { id: ctx.business.id },
      data: {
        deliveryEnabled: d.enabled,
        deliveryMinOrder: d.minOrder,
        deliveryFreeAbove: d.freeAbove === undefined ? undefined : d.freeAbove || null,
        deliveryFeeMode: d.feeMode,
        deliveryFlatFee: d.flatFee,
        deliveryAutoBook: d.autoBook,
        deliveryProvider: d.provider,
        deliveryApiKey: d.apiKey === null ? null : keepOrSet(d.apiKey),
        deliveryApiUser: nullable(d.apiUser),
        deliveryAccountPhone: accountPhone,
        deliveryTestMode: d.testMode,
        payUpiId: nullable(d.upiId),
        payRazorpayKeyId: nullable(d.razorpayKeyId),
        payRazorpayKeySecret: d.razorpayKeySecret === null ? null : keepOrSet(d.razorpayKeySecret),
        payRazorpayWebhookSecret: d.razorpayWebhookSecret === null ? null : keepOrSet(d.razorpayWebhookSecret),
      },
    }),
    ...outletUpdates.map((u) => prisma.location.update({ where: { id: u.id }, data: u.data })),
  ]);

  const business = await prisma.business.findUniqueOrThrow({ where: { id: ctx.business.id } });
  await ensureWebhookToken(business);
  const fresh = await load();
  return NextResponse.json({ settings: settingsView(fresh!.business, fresh!.locations, appUrl()) });
}
