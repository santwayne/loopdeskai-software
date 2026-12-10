"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Kit = { brandPrimary: string | null; brandSecondary: string | null; brandLogoMediaId: string | null; brandPhone: string | null; brandWebsite: string | null; brandInstagram: string | null };

/**
 * Brand kit (Dec 2026): what every poster from the WhatsApp assistant
 * carries — logo in the top bar, brand colours, and the contact line
 * (phone · website · @instagram). The owner can also send the logo on
 * WhatsApp with the caption "logo".
 */
export function BrandKitForm({ kit }: { kit: Kit }) {
  const router = useRouter();
  const [v, setV] = useState({
    brandPrimary: kit.brandPrimary ?? "", brandSecondary: kit.brandSecondary ?? "", brandPhone: kit.brandPhone ?? "",
    brandWebsite: kit.brandWebsite ?? "", brandInstagram: kit.brandInstagram ?? "",
  });
  const [logoId, setLogoId] = useState<string | null>(kit.brandLogoMediaId);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });

  async function uploadLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true); setMsg(null);
    const fd = new FormData(); fd.append("file", file);
    const res = await fetch("/api/offers/media", { method: "POST", body: fd });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok || data?.media?.kind !== "IMAGE") { setMsg({ ok: false, text: typeof data.error === "string" ? data.error : "Logo must be a PNG or JPG." }); return; }
    setLogoId(data.media.id);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const nul = (s: string) => (s.trim() ? s.trim() : null);
    const body = {
      brandPrimary: nul(v.brandPrimary), brandSecondary: nul(v.brandSecondary), brandPhone: nul(v.brandPhone),
      brandWebsite: nul(v.brandWebsite), brandInstagram: nul(v.brandInstagram), brandLogoMediaId: logoId,
    };
    const res = await fetch("/api/business", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg({ ok: false, text: typeof data.error === "string" ? data.error : "Couldn't save." }); return; }
    setMsg({ ok: true, text: "Saved. New posters use this brand kit." });
    router.refresh();
  }

  const field = "w-full rounded-input border border-control px-3 py-2 text-sm";
  return (
    <section className="space-y-3 rounded-card border border-gray-200 bg-white p-4">
      <h2 className="font-medium">Brand kit</h2>
      <p className="text-sm text-gray-600">Every poster the WhatsApp assistant makes uses your logo, colours and contact details. You can also send your logo on WhatsApp with the caption &ldquo;logo&rdquo;.</p>
      <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span className="block text-gray-700">Logo (PNG or JPG)</span>
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- owner's own uploaded logo */}
            {logoId ? <img src={`/api/media/offers/${logoId}`} alt="Logo" className="h-12 w-auto rounded border border-gray-200 bg-white p-1" /> : null}
            <input type="file" accept="image/png,image/jpeg" onChange={uploadLogo} className="text-sm" />
          </div>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1 text-sm"><span className="block text-gray-700">Main colour</span>
            <div className="flex items-center gap-2"><input value={v.brandPrimary} onChange={set("brandPrimary")} placeholder="#D32B31" className={field} />
              <span className="h-8 w-8 shrink-0 rounded border border-gray-200" style={{ background: /^#?[0-9a-f]{6}$/i.test(v.brandPrimary) ? `#${v.brandPrimary.replace("#", "")}` : "transparent" }} /></div>
          </label>
          <label className="space-y-1 text-sm"><span className="block text-gray-700">Second colour</span>
            <div className="flex items-center gap-2"><input value={v.brandSecondary} onChange={set("brandSecondary")} placeholder="#2B2B2B" className={field} />
              <span className="h-8 w-8 shrink-0 rounded border border-gray-200" style={{ background: /^#?[0-9a-f]{6}$/i.test(v.brandSecondary) ? `#${v.brandSecondary.replace("#", "")}` : "transparent" }} /></div>
          </label>
        </div>
        <label className="space-y-1 text-sm"><span className="block text-gray-700">Phone on posters</span><input value={v.brandPhone} onChange={set("brandPhone")} placeholder="+91 98765 43210" className={field} /></label>
        <label className="space-y-1 text-sm"><span className="block text-gray-700">Website</span><input value={v.brandWebsite} onChange={set("brandWebsite")} placeholder="yourstudio.in" className={field} /></label>
        <label className="space-y-1 text-sm"><span className="block text-gray-700">Instagram</span><input value={v.brandInstagram} onChange={set("brandInstagram")} placeholder="@yourstudio" className={field} /></label>
        <div className="flex items-end"><button disabled={busy} className="w-fit rounded-full bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800 disabled:opacity-50">{busy ? "Saving…" : "Save brand kit"}</button></div>
      </form>
      {msg && <p className={`text-sm ${msg.ok ? "text-green-700" : "text-red-600"}`}>{msg.text}</p>}
    </section>
  );
}
