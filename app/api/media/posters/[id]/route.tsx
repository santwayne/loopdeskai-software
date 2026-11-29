import { readFile } from "fs/promises";
import path from "path";
import { ImageResponse } from "next/og";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { POSTER_SIZE, THEMES, headlineSize, type PosterTheme } from "@/lib/owner-assistant/poster";

export const runtime = "nodejs";

/**
 * Poppins (from @fontsource/poppins, read from node_modules once): Latin for the
 * words, Devanagari for ₹ and Hindi. Two weights: 500 for text, 800 for the headline.
 */
type Font = { name: string; data: ArrayBuffer; weight: 500 | 800; style: "normal" };
let fonts: Promise<Font[]> | null = null;
function loadFonts(): Promise<Font[]> {
  fonts ??= Promise.all(
    (["latin", "latin-ext", "devanagari"] as const).flatMap((subset) => ([500, 800] as const).map(async (weight) => {
      const file = path.join(process.cwd(), "node_modules", "@fontsource", "poppins", "files", `poppins-${subset}-${weight}-normal.woff`);
      const buf = await readFile(file);
      // One name per subset: satori only falls back across differently named fonts (₹ is not in "latin").
      return { name: `Poppins-${subset}`, data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, weight, style: "normal" as const };
    })),
  ).catch((err) => { fonts = null; throw err; });
  return fonts;
}

/**
 * GET /api/media/posters/:id.png — a poster the owner's WhatsApp assistant
 * designed (lib/owner-assistant/poster.ts). Public on purpose: Google (post
 * photo) and Facebook (ad image) download it from here. The id is a random
 * cuid, so posters can't be listed.
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const id = params.id.replace(/\.png$/i, "");
  if (!/^[a-z0-9]{10,40}$/i.test(id)) return new NextResponse("Not found", { status: 404 });
  const p = await prisma.poster.findUnique({ where: { id }, include: { business: { select: { name: true } } } });
  if (!p) return new NextResponse("Not found", { status: 404 });
  const photo = p.photoId ? await prisma.offerMedia.findFirst({ where: { id: p.photoId, businessId: p.businessId, kind: "IMAGE" }, select: { mimeType: true, data: true } }) : null;
  const t = THEMES[(p.theme as PosterTheme) in THEMES ? (p.theme as PosterTheme) : "SUNSET"];
  const bg = photo ? `data:${photo.mimeType};base64,${Buffer.from(photo.data).toString("base64")}` : null;

  const img = new ImageResponse(
    (
      <div style={{ width: POSTER_SIZE, height: POSTER_SIZE, display: "flex", position: "relative", backgroundImage: `linear-gradient(135deg, ${t.from}, ${t.to})`, color: t.text, fontFamily: "Poppins-latin, Poppins-latin-ext, Poppins-devanagari" }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- satori draws <img>, not next/image */}
        {bg ? <img alt="" src={bg} width={POSTER_SIZE} height={POSTER_SIZE} style={{ position: "absolute", top: 0, left: 0, width: POSTER_SIZE, height: POSTER_SIZE, objectFit: "cover" }} /> : null}
        {/* Darken the bottom (photo) or add depth (gradient) so the words always read. */}
        <div style={{ position: "absolute", top: 0, left: 0, width: POSTER_SIZE, height: POSTER_SIZE, display: "flex", backgroundImage: bg ? "linear-gradient(180deg, rgba(0,0,0,0.05) 25%, rgba(0,0,0,0.78) 100%)" : "radial-gradient(circle at 85% 10%, rgba(255,255,255,0.22), rgba(255,255,255,0) 45%)" }} />
        <div style={{ position: "absolute", top: 0, left: 0, width: POSTER_SIZE, height: POSTER_SIZE, display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 80 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
            <div style={{ display: "flex", fontSize: 40, fontWeight: 800, letterSpacing: 0, maxWidth: 620, textShadow: bg ? "0 2px 12px rgba(0,0,0,0.6)" : "none" }}>{p.business.name}</div>
            {p.badge ? (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", background: t.badgeBg, color: t.badgeText, borderRadius: 999, padding: "22px 36px", fontSize: 50, fontWeight: 800, transform: "rotate(6deg)" }}>{p.badge}</div>
            ) : null}
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: headlineSize(p.headline), fontWeight: 800, lineHeight: 1.02, letterSpacing: -1, textShadow: bg ? "0 4px 20px rgba(0,0,0,0.55)" : "none" }}>{p.headline}</div>
            {p.subline ? <div style={{ display: "flex", marginTop: 28, fontSize: 44, fontWeight: 500, lineHeight: 1.25, opacity: 0.95 }}>{p.subline}</div> : null}
            {p.footer ? (
              <div style={{ display: "flex", marginTop: 44, alignSelf: "flex-start", background: "rgba(255,255,255,0.18)", border: "2px solid rgba(255,255,255,0.55)", borderRadius: 18, padding: "16px 28px", fontSize: 36, fontWeight: 800 }}>{p.footer}</div>
            ) : null}
          </div>
        </div>
      </div>
    ),
    { width: POSTER_SIZE, height: POSTER_SIZE, fonts: await loadFonts().catch(() => undefined) },
  );
  const png = await img.arrayBuffer();
  return new NextResponse(png, {
    headers: { "content-type": "image/png", "content-length": String(png.byteLength), "cache-control": "public, max-age=604800, immutable", "x-content-type-options": "nosniff" },
  });
}
