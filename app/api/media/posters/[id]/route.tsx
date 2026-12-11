import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { BRAND_THEME, POSTER_MAX_PHOTOS, THEMES, brandKit, parsePhotoIds, type PosterTheme } from "@/lib/owner-assistant/poster";
import { imageSize, parseFocus } from "@/lib/owner-assistant/image";
import { posterImage, type Photo } from "@/lib/owner-assistant/poster-image";

export const runtime = "nodejs";

async function loadPhoto(id: string, businessId: string): Promise<Photo | null> {
  const m = await prisma.offerMedia.findFirst({ where: { id, businessId, kind: "IMAGE" }, select: { mimeType: true, data: true, width: true, height: true, focus: true } });
  if (!m || !/^image\/(jpeg|png)$/.test(m.mimeType)) return null; // satori draws JPEG/PNG
  const bytes = new Uint8Array(m.data);
  const size = m.width && m.height ? { width: m.width, height: m.height } : imageSize(bytes);
  if (!size) return null;
  return { src: `data:${m.mimeType};base64,${Buffer.from(bytes).toString("base64")}`, ...size, focus: parseFocus(m.focus) };
}

/**
 * GET /api/media/posters/:id.png (or .jpg: Instagram takes JPEG only) — a poster the owner's WhatsApp assistant
 * designed (lib/owner-assistant/poster.ts). Public on purpose: Google (post
 * photo) and Facebook (ad image) download it from here. The id is a random
 * cuid, so posters can't be listed.
 *
 * Layout (bug list 10 Dec 2026): brand bar with the logo on top, the owner's
 * photos (1 or 2, side by side) in their own frame cropped around the faces,
 * and the words in a panel BELOW the photos, so text and badges never sit on
 * a face. Colours and contact line come from the brand kit.
 */
export async function GET(_req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const jpeg = /\.jpe?g$/i.test(params.id);
  const id = params.id.replace(/\.(png|jpe?g)$/i, "");
  if (!/^[a-z0-9]{10,40}$/i.test(id)) return new NextResponse("Not found", { status: 404 });
  const p = await prisma.poster.findUnique({
    where: { id },
    include: { business: { include: { locations: { orderBy: { createdAt: "asc" }, take: 1 } } } },
  });
  if (!p) return new NextResponse("Not found", { status: 404 });
  const b = p.business;
  const override = p.theme !== BRAND_THEME && p.theme in THEMES ? (p.theme as PosterTheme) : null;
  const kit = brandKit(b, b.locations[0] ?? null, override);
  // An explicit "badlo: blue colour" (stored as a theme) wins over the kit's colour.
  const primary = override ? THEMES[override].to : kit.primary;
  const ids = parsePhotoIds(p.photoIds, p.photoId).slice(0, POSTER_MAX_PHOTOS);
  const photos = (await Promise.all(ids.map((pid) => loadPhoto(pid, p.businessId)))).filter((x): x is Photo => !!x);
  const logo = kit.logoMediaId ? await loadPhoto(kit.logoMediaId, p.businessId) : null;
  const img = await posterImage({
    name: b.name, primary, secondary: kit.secondary, contact: kit.contact, logo, photos,
    headline: p.headline, subline: p.subline, badge: p.badge, footer: p.footer,
  });
  const png = await img.arrayBuffer();
  const body = jpeg ? await sharp(Buffer.from(png)).flatten({ background: "#ffffff" }).jpeg({ quality: 90, mozjpeg: true }).toBuffer() : Buffer.from(png);
  return new NextResponse(new Uint8Array(body), {
    headers: { "content-type": jpeg ? "image/jpeg" : "image/png", "content-length": String(body.byteLength), "cache-control": "public, max-age=604800, immutable", "x-content-type-options": "nosniff" },
  });
}
