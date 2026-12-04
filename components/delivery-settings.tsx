"use client";

import { useState } from "react";
import type { SettingsView } from "@/lib/delivery/view";

/** Delivery → Settings (owner): rules, partner account, payment, outlet pickup points. */
export function DeliverySettings({ initial }: { initial: SettingsView }) {
  const [s, setS] = useState(initial);
  const [f, setF] = useState({
    enabled: initial.enabled, minOrder: String(initial.minOrder), freeAbove: initial.freeAbove ? String(initial.freeAbove) : "",
    feeMode: initial.feeMode, flatFee: String(initial.flatFee), autoBook: initial.autoBook,
    provider: initial.provider, apiKey: "", apiUser: initial.apiUser ?? "", accountPhone: initial.accountPhone ?? "", testMode: initial.testMode,
    upiId: initial.upiId ?? "", razorpayKeyId: initial.razorpayKeyId ?? "", razorpayKeySecret: "", razorpayWebhookSecret: "",
  });
  const [outlets, setOutlets] = useState(initial.outlets.map((o) => ({
    id: o.id, name: o.name, pin: o.lat != null && o.lng != null ? `${o.lat}, ${o.lng}` : "", pincode: o.pincode ?? "", city: o.city ?? "", state: o.state ?? "", phone: o.phone ?? "",
  })));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const res = await fetch("/api/delivery/settings", {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        enabled: f.enabled, minOrder: Number(f.minOrder) || 0, freeAbove: f.freeAbove ? Number(f.freeAbove) : null,
        feeMode: f.feeMode, flatFee: Number(f.flatFee) || 0, autoBook: f.autoBook,
        provider: f.provider, apiKey: f.apiKey || undefined, apiUser: f.apiUser || null, accountPhone: f.accountPhone || null, testMode: f.testMode,
        upiId: f.upiId || null, razorpayKeyId: f.razorpayKeyId || null,
        razorpayKeySecret: f.razorpayKeySecret || undefined, razorpayWebhookSecret: f.razorpayWebhookSecret || undefined,
        outlets: outlets.map(({ id, pin, pincode, city, state, phone }) => ({ id, pin, pincode, city, state, phone })),
      }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg({ ok: false, text: d.error || "Couldn't save." }); return; }
    setS(d.settings);
    setF({ ...f, apiKey: "", razorpayKeySecret: "", razorpayWebhookSecret: "" });
    setMsg({ ok: true, text: "Saved." });
  }

  const input = "w-full rounded-input border border-control px-3 py-2 text-sm";
  const box = "space-y-3 rounded-card border border-gray-200 bg-white p-4";
  const setOutlet = (i: number, k: string, v: string) => setOutlets(outlets.map((o, j) => (j === i ? { ...o, [k]: v } : o)));

  return (
    <form onSubmit={save} className="space-y-4 text-sm">
      <h2 className="text-lg font-semibold">Delivery settings</h2>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className={box}>
          <h3 className="font-medium">Rules</h3>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> Delivery is on</label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">Minimum order (₹)<input className={input} inputMode="numeric" value={f.minOrder} onChange={(e) => setF({ ...f, minOrder: e.target.value })} /></label>
            <label className="block">Free delivery from (₹)<input className={input} inputMode="numeric" value={f.freeAbove} onChange={(e) => setF({ ...f, freeAbove: e.target.value })} placeholder="Never" /></label>
          </div>
          <label className="block">Delivery charge to the customer
            <select className={input} value={f.feeMode} onChange={(e) => setF({ ...f, feeMode: e.target.value as "ACTUAL" | "FLAT" })}>
              <option value="ACTUAL">What the partner charges (changes with distance)</option>
              <option value="FLAT">A fixed amount</option>
            </select>
          </label>
          {f.feeMode === "FLAT" && <label className="block">Fixed delivery charge (₹)<input className={input} inputMode="numeric" value={f.flatFee} onChange={(e) => setF({ ...f, flatFee: e.target.value })} /></label>}
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={f.autoBook} onChange={(e) => setF({ ...f, autoBook: e.target.checked })} /> <span>Book the rider as soon as the customer pays <span className="block text-xs text-gray-500">Off: staff press &quot;Book rider&quot; when the food is nearly ready (better for dishes that take time).</span></span></label>
          <p className="text-xs text-gray-500">Prepaid only: a rider is never booked before payment, and there is no cash on delivery.</p>
        </section>

        <section className={box}>
          <h3 className="font-medium">Delivery partner</h3>
          <label className="block">Partner
            <select className={input} value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value as SettingsView["provider"] })}>
              <option value="MOCK">Test partner (no real rider)</option>
              <option value="PORTER">Porter</option>
              <option value="SHIPROCKET">Shiprocket Quick (coming soon)</option>
            </select>
          </label>
          {f.provider === "PORTER" && (
            <>
              <label className="block">Porter API key {s.apiKeySet && <span className="text-xs text-green-700">(saved — leave empty to keep)</span>}<input className={input} type="password" autoComplete="off" value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value })} /></label>
              <label className="block">Porter account mobile<input className={input} inputMode="tel" value={f.accountPhone} onChange={(e) => setF({ ...f, accountPhone: e.target.value })} placeholder="98765 43210" /></label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={f.testMode} onChange={(e) => setF({ ...f, testMode: e.target.checked })} /> Use Porter&apos;s test server (untick to go live)</label>
            </>
          )}
          {f.provider === "SHIPROCKET" && (
            <>
              <p className="rounded-input bg-amber-50 p-2 text-xs text-amber-900">Booking through Shiprocket Quick is being connected. You can save the API user now; orders need Porter or the test partner until then.</p>
              <label className="block">Shiprocket API user email<input className={input} value={f.apiUser} onChange={(e) => setF({ ...f, apiUser: e.target.value })} /></label>
              <label className="block">API user password {s.apiKeySet && <span className="text-xs text-green-700">(saved)</span>}<input className={input} type="password" autoComplete="off" value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value })} /></label>
            </>
          )}
          {s.partnerWebhookUrl && f.provider !== "MOCK" && (
            <p className="break-all text-xs text-gray-600">Status webhook URL for the partner (send it to their tech team): <code>{s.partnerWebhookUrl}</code></p>
          )}
          <p className="text-xs text-gray-500">The rider is paid from your own partner wallet. Keep it topped up.</p>
        </section>

        <section className={box}>
          <h3 className="font-medium">Customer payment</h3>
          <p className="text-xs text-gray-500">With your Razorpay keys the customer gets a payment link and the order confirms itself when paid. Without them, the customer gets your UPI ID and staff press &quot;Payment received&quot;.</p>
          <label className="block">Your UPI ID<input className={input} value={f.upiId} onChange={(e) => setF({ ...f, upiId: e.target.value })} placeholder="tigerskitchen@okicici" /></label>
          <label className="block">Razorpay key id<input className={input} value={f.razorpayKeyId} onChange={(e) => setF({ ...f, razorpayKeyId: e.target.value })} placeholder="rzp_live_…" /></label>
          <label className="block">Razorpay key secret {s.razorpaySecretSet && <span className="text-xs text-green-700">(saved)</span>}<input className={input} type="password" autoComplete="off" value={f.razorpayKeySecret} onChange={(e) => setF({ ...f, razorpayKeySecret: e.target.value })} /></label>
          <label className="block">Razorpay webhook secret {s.razorpayWebhookSecretSet && <span className="text-xs text-green-700">(saved)</span>}<input className={input} type="password" autoComplete="off" value={f.razorpayWebhookSecret} onChange={(e) => setF({ ...f, razorpayWebhookSecret: e.target.value })} /></label>
          {s.paymentWebhookUrl && <p className="break-all text-xs text-gray-600">In Razorpay → Webhooks, add <code>{s.paymentWebhookUrl}</code> with the event <code>payment_link.paid</code> and the same secret.</p>}
        </section>

        <section className={box}>
          <h3 className="font-medium">Pickup points</h3>
          <p className="text-xs text-gray-500">Where the rider collects the food. Open the outlet in Google Maps, long-press it, and copy the numbers (e.g. 30.9010, 75.8573).</p>
          {outlets.map((o, i) => (
            <div key={o.id} className="space-y-2 rounded-input border border-gray-100 p-2">
              <div className="font-medium">{o.name}</div>
              <label className="block">Map pin<input className={input} value={o.pin} onChange={(e) => setOutlet(i, "pin", e.target.value)} placeholder="30.9010, 75.8573" /></label>
              <div className="grid grid-cols-3 gap-2">
                <label className="block">Pincode<input className={input} value={o.pincode} onChange={(e) => setOutlet(i, "pincode", e.target.value)} /></label>
                <label className="block">City<input className={input} value={o.city} onChange={(e) => setOutlet(i, "city", e.target.value)} placeholder="Ludhiana" /></label>
                <label className="block">State<input className={input} value={o.state} onChange={(e) => setOutlet(i, "state", e.target.value)} placeholder="Punjab" /></label>
              </div>
              <label className="block">Phone the rider calls<input className={input} inputMode="tel" value={o.phone} onChange={(e) => setOutlet(i, "phone", e.target.value)} /></label>
            </div>
          ))}
        </section>
      </div>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={busy} className="rounded-input bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-800 disabled:opacity-50">{busy ? "Saving…" : "Save delivery settings"}</button>
        {msg && <span role="status" className={msg.ok ? "text-green-800" : "text-red-700"}>{msg.text}</span>}
      </div>
    </form>
  );
}
