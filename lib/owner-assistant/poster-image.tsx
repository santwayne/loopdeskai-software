import { readFile } from "fs/promises";
import path from "path";
import { ImageResponse } from "next/og";
import { POSTER_SIZE, headlineSize, panelHeadlineSize, textOn } from "@/lib/owner-assistant/poster";
import { coverCrop, type Focus } from "@/lib/owner-assistant/image";

/**
 * Draws a poster (1080×1080 PNG) from its words, colours and photos. No
 * database here, so it can be rendered in a script to check the layout.
 *
 * Layout (bug list 10 Dec 2026): brand bar with the logo on top, the owner's
 * photos (1 or 2, side by side) in their own frame cropped around the faces,
 * and the words in a panel BELOW the photos, so text and badges never sit on
 * a face. Colours and the contact line come from the brand kit.
 */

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


export type Photo = { src: string; width: number; height: number; focus: Focus };

/** A photo filling its frame, cropped around the faces (never object-fit from the centre). */
function Framed({ photo, left, top, width, height }: { photo: Photo; left: number; top: number; width: number; height: number }) {
  const c = coverCrop(photo.width, photo.height, width, height, photo.focus);
  return (
    <div style={{ position: "absolute", left, top, width, height, display: "flex", overflow: "hidden" }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- satori draws <img>, not next/image */}
      <img alt="" src={photo.src} width={c.width} height={c.height} style={{ position: "absolute", left: c.left, top: c.top, width: c.width, height: c.height }} />
    </div>
  );
}

const BAR = 132;
const PHOTO_H = 520;

export type PosterDraw = {
  name: string; primary: string; secondary: string; contact: string; logo: Photo | null; photos: Photo[];
  headline: string; subline: string; badge: string; footer: string;
};

export async function posterImage(d: PosterDraw) {
  const { primary, logo, photos } = d;
  const onPrimary = textOn(primary);
  const S = POSTER_SIZE;
  const font = "Poppins-latin, Poppins-latin-ext, Poppins-devanagari";

  const bar = (
    <div style={{ position: "absolute", left: 0, top: 0, width: S, height: BAR, display: "flex", alignItems: "center", padding: "0 56px", background: primary, color: onPrimary }}>
      {logo ? (
        /* eslint-disable-next-line @next/next/no-img-element -- satori draws <img> */
        <img alt="" src={logo.src} height={88} width={Math.round((88 * logo.width) / logo.height)} style={{ height: 88, width: Math.min(260, Math.round((88 * logo.width) / logo.height)), objectFit: "contain", marginRight: 28, background: "#FFFFFF", borderRadius: 14, padding: 6 }} />
      ) : null}
      <div style={{ display: "flex", fontSize: 44, fontWeight: 800, maxWidth: logo ? 700 : 960 }}>{d.name}</div>
    </div>
  );
  const contact = d.contact ? <div style={{ display: "flex", flex: 1, minWidth: 0, flexWrap: "wrap", fontSize: 27, fontWeight: 500, lineHeight: 1.3, opacity: 0.92 }}>{d.contact.split("  ·  ").map((c, i, all) => <span key={c} style={{ marginRight: 14, whiteSpace: "nowrap" }}>{c}{i < all.length - 1 ? "  ·" : ""}</span>)}</div> : null;
  const cta = d.footer ? (
    <div style={{ display: "flex", alignItems: "center", flexShrink: 0, whiteSpace: "nowrap", background: primary, color: onPrimary, borderRadius: 16, padding: "14px 28px", fontSize: 31, fontWeight: 800, marginRight: 28 }}>{d.footer}</div>
  ) : null;

  return new ImageResponse(
    photos.length ? (
      <div style={{ width: S, height: S, display: "flex", position: "relative", background: d.secondary, color: textOn(d.secondary), fontFamily: font }}>
        {bar}
        {photos.length === 1
          ? <Framed photo={photos[0]} left={0} top={BAR} width={S} height={PHOTO_H} />
          : [<Framed key="a" photo={photos[0]} left={0} top={BAR} width={S / 2 - 3} height={PHOTO_H} />, <Framed key="b" photo={photos[1]} left={S / 2 + 3} top={BAR} width={S / 2 - 3} height={PHOTO_H} />]}
        <div style={{ position: "absolute", left: 0, top: BAR + PHOTO_H, width: S, height: S - BAR - PHOTO_H, display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "30px 56px 32px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
            <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
              <div style={{ display: "flex", fontSize: panelHeadlineSize(d.headline), fontWeight: 800, lineHeight: 1.05, letterSpacing: -1 }}>{d.headline}</div>
              {d.subline ? <div style={{ display: "flex", marginTop: 12, fontSize: 32, fontWeight: 500, lineHeight: 1.25, opacity: 0.92 }}>{d.subline}</div> : null}
            </div>
            {d.badge ? (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, whiteSpace: "nowrap", background: primary, color: onPrimary, borderRadius: 18, padding: "14px 24px", fontSize: 34, fontWeight: 800, marginLeft: 24 }}>{d.badge}</div>
            ) : null}
          </div>
          <div style={{ display: "flex", alignItems: "center" }}>{cta}{contact}</div>
        </div>
      </div>
    ) : (
      <div style={{ width: S, height: S, display: "flex", position: "relative", backgroundImage: `linear-gradient(135deg, ${primary}, ${d.secondary})`, color: onPrimary, fontFamily: font }}>
        {bar}
        <div style={{ position: "absolute", left: 0, top: BAR, width: S, height: S - BAR, display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "70px 72px 64px" }}>
          {d.badge ? (
            <div style={{ display: "flex", alignSelf: "flex-start", background: "#FFFFFF", color: primary, borderRadius: 999, padding: "20px 38px", fontSize: 50, fontWeight: 800 }}>{d.badge}</div>
          ) : <div style={{ display: "flex" }} />}
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: headlineSize(d.headline), fontWeight: 800, lineHeight: 1.02, letterSpacing: -1 }}>{d.headline}</div>
            {d.subline ? <div style={{ display: "flex", marginTop: 26, fontSize: 42, fontWeight: 500, lineHeight: 1.25, opacity: 0.95 }}>{d.subline}</div> : null}
          </div>
          <div style={{ display: "flex", alignItems: "center" }}>
            {d.footer ? <div style={{ display: "flex", flexShrink: 0, whiteSpace: "nowrap", background: "#FFFFFF", color: primary, borderRadius: 16, padding: "14px 28px", fontSize: 31, fontWeight: 800, marginRight: 28 }}>{d.footer}</div> : null}
            {contact}
          </div>
        </div>
      </div>
    ),
    { width: S, height: S, fonts: await loadFonts().catch(() => undefined) },
  );
}
