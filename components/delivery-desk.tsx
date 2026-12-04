"use client";

import { useEffect, useState } from "react";
import type { OrderView } from "@/lib/delivery/view";

type Quote = { items_rupees: number; fee_rupees: number; total_rupees: number; free: boolean; quoted_rupees: number; etaMinutes: number | null; km: number };

const money = (v: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(v);
const time = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

const STATUS_STYLE: Record<string, string> = {
  AWAITING_PAYMENT: "bg-amber-100 text-amber-900",
  PAID: "bg-blue-100 text-blue-900",
  SEARCHING_RIDER: "bg-blue-100 text-blue-900",
  RIDER_ASSIGNED: "bg-indigo-100 text-indigo-900",
  PICKED_UP: "bg-indigo-100 text-indigo-900",
  DELIVERED: "bg-green-100 text-green-900",
  CANCELLED: "bg-gray-100 text-gray-700",
  FAILED: "bg-red-100 text-red-900",
};
const ACTIVE = ["AWAITING_PAYMENT", "PAID", "SEARCHING_RIDER", "RIDER_ASSIGNED", "PICKED_UP", "FAILED"];

/**
 * Delivery page: new order form (with the price before sending) and the
 * order list with what staff can do next. Owner and managers.
 */
export function DeliveryDesk({ enabled, outlets, initialOrders }: { enabled: boolean; outlets: { id: string; name: string }[]; initialOrders: OrderView[] }) {
  const [orders, setOrders] = useState(initialOrders);
  const [form, setForm] = useState({ locationId: outlets[0]?.id ?? "", phone: "", name: "", items: "", amount: "", address: "", pin: "", pincode: "", notes: "" });
  const [quote, setQuote] = useState<Quote | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  // Riders move on their own (partner webhooks): refresh the list now and then.
  useEffect(() => {
    const t = setInterval(async () => {
      const res = await fetch("/api/delivery/orders").catch(() => null);
      if (res?.ok) { const d = await res.json().catch(() => null); if (d?.orders) setOrders(d.orders); }
    }, 20_000);
    return () => clearInterval(t);
  }, []);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    setForm({ ...form, [k]: e.target.value });
    if (["amount", "pin", "locationId"].includes(k)) setQuote(null);
  };

  async function getQuote() {
    setBusy("quote"); setMsg(null);
    const res = await fetch("/api/delivery/quote", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ locationId: form.locationId, itemsRupees: Number(form.amount), pin: form.pin }) });
    const d = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) { setQuote(null); setMsg({ ok: false, text: d.error || "Couldn't price this order." }); return; }
    setQuote(d);
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy("create"); setMsg(null);
    const res = await fetch("/api/delivery/orders", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...form, itemsRupees: Number(form.amount), name: form.name || undefined, pincode: form.pincode || undefined, notes: form.notes || undefined }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) { setMsg({ ok: false, text: d.error || "Couldn't make the order." }); return; }
    setOrders([d.order, ...orders]);
    setMsg({ ok: true, text: `Order #${d.order.no} made · ${money(d.order.total_rupees)}. ${d.sent}` });
    setForm({ ...form, phone: "", name: "", items: "", amount: "", address: "", pin: "", pincode: "", notes: "" });
    setQuote(null);
  }

  async function act(id: string, action: string, extra: Record<string, unknown> = {}) {
    if (action === "cancel" && !confirm("Cancel this order? If the customer paid, you'll need to refund them.")) return;
    setBusy(`${id}:${action}`); setMsg(null);
    const res = await fetch(`/api/delivery/orders/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, ...extra }) });
    const d = await res.json().catch(() => ({}));
    setBusy(null);
    if (d.order) setOrders((list) => list.map((o) => (o.id === id ? d.order : o)));
    setMsg(res.ok ? { ok: true, text: `#${d.order?.no}: ${d.message}` } : { ok: false, text: d.error || "That didn't work." });
  }

  const input = "w-full rounded-input border border-control px-3 py-2 text-sm";
  const btn = "rounded-input border border-control px-3 py-1.5 text-xs font-medium hover:bg-gray-50 disabled:opacity-50";
  const primary = "rounded-input bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-800 disabled:opacity-50";
  const shown = orders.filter((o) => showDone || ACTIVE.includes(o.status));

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <form onSubmit={create} className="min-w-0 space-y-3 rounded-card border border-gray-200 bg-white p-4 text-sm">
        <h2 className="font-medium">New delivery order</h2>
        {outlets.length > 1 && (
          <label className="block">Outlet
            <select className={input} value={form.locationId} onChange={set("locationId")}>
              {outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </label>
        )}
        <div className="grid grid-cols-2 gap-2">
          <label className="block">Customer mobile<input className={input} value={form.phone} onChange={set("phone")} inputMode="tel" placeholder="98765 43210" required /></label>
          <label className="block">Name<input className={input} value={form.name} onChange={set("name")} placeholder="Optional" /></label>
        </div>
        <label className="block">What they ordered<textarea className={input} rows={2} value={form.items} onChange={set("items")} placeholder="2 paneer tikka, 1 dal makhani, 4 roti" required /></label>
        <label className="block">Order amount (₹, food only)<input className={input} value={form.amount} onChange={set("amount")} inputMode="decimal" placeholder="600" required /></label>
        <label className="block">Delivery address<textarea className={input} rows={2} value={form.address} onChange={set("address")} placeholder="House no, street, area, landmark" required /></label>
        <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2">
          <label className="block">Map pin
            <input className={input} value={form.pin} onChange={set("pin")} placeholder="30.8890, 75.8430 or Google Maps link" required />
          </label>
          <label className="block">Pincode<input className={input} value={form.pincode} onChange={set("pincode")} inputMode="numeric" placeholder="141002" /></label>
        </div>
        <p className="text-xs text-gray-500">Ask the customer to share their location on WhatsApp, then copy the coordinates or the full Google Maps link here.</p>
        <label className="block">Note for the rider<input className={input} value={form.notes} onChange={set("notes")} placeholder="Optional — e.g. call at the gate" /></label>

        {quote && (
          <div className="rounded-input bg-gray-50 p-3">
            <div className="flex justify-between"><span>Food</span><span>{money(quote.items_rupees)}</span></div>
            <div className="flex justify-between"><span>Delivery ({quote.km} km{quote.etaMinutes ? `, ~${quote.etaMinutes} min` : ""})</span><span>{quote.free ? "Free" : money(quote.fee_rupees)}</span></div>
            <div className="mt-1 flex justify-between border-t border-gray-200 pt-1 font-medium"><span>Customer pays</span><span>{money(quote.total_rupees)}</span></div>
            <p className="mt-1 text-xs text-gray-500">Rider cost from the partner now: {money(quote.quoted_rupees)} (can change a little by booking time).</p>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={getQuote} disabled={!enabled || !!busy || !form.amount || !form.pin} className={btn}>{busy === "quote" ? "Checking…" : "Check price"}</button>
          <button type="submit" disabled={!enabled || !!busy || !quote} className={primary}>{busy === "create" ? "Sending…" : "Make order & send payment link"}</button>
        </div>
        {msg && <p role="status" className={msg.ok ? "text-green-800" : "text-red-700"}>{msg.text}</p>}
      </form>

      <section className="min-w-0 space-y-2 rounded-card border border-gray-200 bg-white p-4 text-sm">
        <div className="flex items-center justify-between">
          <h2 className="font-medium">Orders</h2>
          <label className="flex items-center gap-1 text-xs text-gray-600"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show delivered & cancelled</label>
        </div>
        {shown.length === 0 && <p className="text-gray-500">No {showDone ? "" : "open "}delivery orders.</p>}
        <ul className="divide-y divide-gray-100">
          {shown.map((o) => {
            const b = (a: string) => busy === `${o.id}:${a}`;
            return (
              <li key={o.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium">#{o.no} · {o.customerName ?? "Customer"} <span className="font-normal text-gray-500">+{o.customerPhone}</span></div>
                    <div className="truncate text-gray-700">{o.items}</div>
                    <div className="text-xs text-gray-500">{o.dropAddress}{o.location ? ` · from ${o.location}` : ""} · {time(o.createdAt)}</div>
                  </div>
                  <div className="text-right">
                    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[o.status] ?? "bg-gray-100"}`}>{o.statusLabel}</span>
                    <div className="mt-1 font-medium">{money(o.total_rupees)}</div>
                    <div className="text-xs text-gray-500">{o.paid ? "Paid" : o.payMode === "LINK" ? "Payment link sent" : "UPI / manual"}</div>
                  </div>
                </div>
                {(o.riderName || o.trackingUrl) && (
                  <div className="text-xs text-gray-700">
                    {o.riderName && <>Rider: {o.riderName}{o.riderPhone ? ` (+${o.riderPhone})` : ""}. </>}
                    {o.trackingUrl && <a className="text-brand-700 underline" href={o.trackingUrl} target="_blank" rel="noreferrer">Track</a>}
                  </div>
                )}
                {o.failReason && o.status === "FAILED" && <p className="text-xs text-red-700">{o.failReason}</p>}
                <div className="flex flex-wrap gap-2">
                  {o.status === "AWAITING_PAYMENT" && (
                    <>
                      <button className={primary} disabled={!!busy} onClick={() => act(o.id, "paid")}>{b("paid") ? "…" : "Payment received"}</button>
                      {o.payMode === "LINK" && <button className={btn} disabled={!!busy} onClick={() => act(o.id, "check-payment")}>{b("check-payment") ? "…" : "Check payment"}</button>}
                      <button className={btn} disabled={!!busy} onClick={() => act(o.id, "resend")}>{b("resend") ? "…" : "Send link again"}</button>
                    </>
                  )}
                  {(o.status === "PAID" || o.status === "FAILED") && (
                    <button className={primary} disabled={!!busy} onClick={() => act(o.id, "book")}>{b("book") ? "Booking…" : o.status === "FAILED" ? "Book rider again" : "Book rider"}</button>
                  )}
                  {o.provider === "MOCK" && ["SEARCHING_RIDER", "RIDER_ASSIGNED", "PICKED_UP"].includes(o.status) && (
                    <button className={btn} disabled={!!busy} onClick={() => act(o.id, "simulate")}>{b("simulate") ? "…" : "Next step (test)"}</button>
                  )}
                  {o.provider && o.provider !== "MOCK" && ["SEARCHING_RIDER", "RIDER_ASSIGNED", "PICKED_UP"].includes(o.status) && (
                    <button className={btn} disabled={!!busy} onClick={() => act(o.id, "refresh")}>{b("refresh") ? "…" : "Refresh status"}</button>
                  )}
                  {["AWAITING_PAYMENT", "PAID", "SEARCHING_RIDER", "RIDER_ASSIGNED", "FAILED"].includes(o.status) && (
                    <button className={btn} disabled={!!busy} onClick={() => act(o.id, "cancel")}>{b("cancel") ? "…" : "Cancel"}</button>
                  )}
                  <button className="text-xs text-gray-600 underline" onClick={() => setOpen(open === o.id ? null : o.id)}>{open === o.id ? "Hide history" : "History"}</button>
                </div>
                {open === o.id && (
                  <ol className="space-y-1 border-l-2 border-gray-200 pl-3 text-xs text-gray-600">
                    {o.events.map((e, i) => <li key={i}><span className="text-gray-400">{time(e.at)}</span> · {e.status.replace(/_/g, " ").toLowerCase()}{e.note ? ` — ${e.note}` : ""}</li>)}
                  </ol>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
