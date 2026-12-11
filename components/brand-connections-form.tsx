"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Kit = {
  brandLogoMediaId: string | null; brandPrimary: string | null; brandSecondary: string | null; brandPhone: string | null; brandWebsite: string | null;
  brandInstagram: string | null; brandAddress: string | null; brandTagline: string | null; brandMapsUrl: string | null; pin: boolean;
};

/**
 * The editable part of "Brand & connections" (dashboard home): branding,
 * Connect Facebook + Instagram, and for the owner the team setup (Page id +
 * token), disconnect, and whether managers' posts need the owner's OK.
 */
export function BrandConnectionsForm({ isOwner, metaLogin, metaConnected, managerPostsNeedOwner, kit, missing }: {
  isOwner: boolean; metaLogin: boolean; metaConnected: boolean; managerPostsNeedOwner: boolean; kit: Kit; missing: string[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(missing.length > 0);
  const [team, setTeam] = useState(false);
  const [v, setV] = useState({
    brandPhone: kit.brandPhone ?? "", brandWebsite: kit.brandWebsite ?? "", brandInstagram: kit.brandInstagram ?? "", brandAddress: kit.brandAddress ?? "",
    brandTagline: kit.brandTagline ?? "", brandMapsUrl: kit.brandMapsUrl ?? "", brandPrimary: kit.brandPrimary ?? "", brandSecondary: kit.brandSecondary ?? "",
  });
  const [logoId, setLogoId] = useState<string | null>(kit.brandLogoMediaId);
  const [manual, setManual] = useState({ pageId: "", token: "" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });

  async function call(url: string, init: RequestInit, ok: string) {
    setBusy(true); setMsg(null);
    const res = await fetch(url, init);
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg({ ok: false, text: typeof data.error === "string" ? data.error : "Something went wrong." }); return null; }
    setMsg({ ok: true, text: typeof ok === "string" ? ok : "Saved." });
    router.refresh();
    return data;
  }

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
    const body = { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.trim() || null])), brandLogoMediaId: logoId };
    const data = await call("/api/brand", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, "Saved. New posters, AI posts and videos use this branding.");
    if (data?.pinMissing) setMsg({ ok: false, text: "Saved, but no location pin was found in that Maps link. In Google Maps press Share → Copy link, open it, and paste the long address-bar link." });
  }

  const field = "w-full rounded-input border border-control px-3 py-2 text-sm";
  const lbl = (text: string, el: React.ReactNode) => <label className="space-y-1 text-sm"><span className="block text-gray-700">{text}</span>{el}</label>;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {metaLogin
          ? <a href="/api/social/meta/connect" className="rounded-full bg-[#1877F2] px-4 py-2 text-sm font-medium text-white hover:opacity-90">{metaConnected ? "Reconnect Facebook + Instagram" : "Connect Facebook + Instagram"}</a>
          : !metaConnected && <span className="rounded-full bg-gray-100 px-4 py-2 text-sm text-gray-600">Facebook + Instagram: the Loopdesk team connects these</span>}
        <button type="button" onClick={() => setOpen(!open)} className="rounded-full border border-control px-4 py-2 text-sm hover:bg-gray-50">{open ? "Hide branding" : `Edit branding${missing.length ? ` (${missing.length} missing)` : ""}`}</button>
        {isOwner && <button type="button" onClick={() => setTeam(!team)} className="rounded-full border border-control px-4 py-2 text-sm hover:bg-gray-50">Team setup</button>}
        {isOwner && metaConnected && <button type="button" disabled={busy} onClick={() => confirm("Disconnect Facebook and Instagram? Posts will stop going there.") && call("/api/social/meta", { method: "DELETE" }, "Disconnected.")} className="rounded-full px-4 py-2 text-sm text-red-700 hover:bg-red-50">Disconnect</button>}
      </div>

      {open && (
        <form onSubmit={save} className="grid gap-3 rounded-input border border-gray-100 p-4 sm:grid-cols-2">
          {lbl("Logo (PNG or JPG)", <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- the business's own uploaded logo */}
            {logoId ? <img src={`/api/media/offers/${logoId}`} alt="Logo" className="h-10 w-auto rounded border border-gray-200 bg-white p-1" /> : null}
            <input type="file" accept="image/png,image/jpeg" onChange={uploadLogo} className="text-sm" />
          </div>)}
          {lbl("One line about the business", <input value={v.brandTagline} onChange={set("brandTagline")} placeholder="Wedding photography since 2012" className={field} />)}
          {lbl("Address", <input value={v.brandAddress} onChange={set("brandAddress")} placeholder="Model Town, Ludhiana" className={field} />)}
          {lbl(`Google Maps link${kit.pin ? " (pin ✓)" : ""}`, <input value={v.brandMapsUrl} onChange={set("brandMapsUrl")} placeholder="https://www.google.com/maps/place/…" className={field} />)}
          {lbl("Phone on posts", <input value={v.brandPhone} onChange={set("brandPhone")} placeholder="+91 98765 43210" className={field} />)}
          {lbl("Website", <input value={v.brandWebsite} onChange={set("brandWebsite")} placeholder="yourbusiness.in" className={field} />)}
          {lbl("Instagram handle", <input value={v.brandInstagram} onChange={set("brandInstagram")} placeholder="@yourbusiness" className={field} />)}
          <div className="grid grid-cols-2 gap-3">
            {lbl("Main colour", <input value={v.brandPrimary} onChange={set("brandPrimary")} placeholder="#D32B31" className={field} />)}
            {lbl("Second colour", <input value={v.brandSecondary} onChange={set("brandSecondary")} placeholder="#2B2B2B" className={field} />)}
          </div>
          <p className="text-xs text-gray-500 sm:col-span-2">The Maps pin is used as the ad location, so Ads Manager doesn&apos;t have to ask for it.</p>
          <div className="sm:col-span-2"><button disabled={busy} className="rounded-full bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800 disabled:opacity-50">{busy ? "Saving…" : "Save branding"}</button></div>
        </form>
      )}

      {team && isOwner && (
        <div className="space-y-3 rounded-input border border-gray-100 p-4">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={managerPostsNeedOwner} disabled={busy}
              onChange={(e) => call("/api/brand", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ managerPostsNeedOwner: e.target.checked }) }, "Saved.")} />
            Managers&apos; posts wait for my OK on WhatsApp
          </label>
          <p className="text-sm font-medium">Connect a Page with a token (Loopdesk team)</p>
          <p className="text-xs text-gray-500">Business Manager → System users → Generate token with pages_manage_posts, pages_read_engagement, instagram_content_publish, instagram_basic. The Page&apos;s linked Instagram connects with it.</p>
          <div className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
            <input value={manual.pageId} onChange={(e) => setManual({ ...manual, pageId: e.target.value })} placeholder="Page ID" className={field} />
            <input value={manual.token} onChange={(e) => setManual({ ...manual, token: e.target.value })} placeholder="Access token" type="password" className={field} />
            <button type="button" disabled={busy || !manual.pageId || !manual.token} onClick={async () => { const d = await call("/api/social/meta/manual", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(manual) }, "Connected."); if (d) setManual({ pageId: "", token: "" }); }} className="rounded-full bg-brand-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">Connect</button>
          </div>
        </div>
      )}

      {msg && <p className={`text-sm ${msg.ok ? "text-green-700" : "text-red-600"}`}>{msg.text}</p>}
    </div>
  );
}
