"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { phoneLink } from "@/lib/table-order/diner";

/**
 * Live board for table QR orders: polls every 5 s, rings for anything new.
 * Orders: New → Accept → Served (or Cancel). Requests: "Call waiter" / "Bill please" → Done.
 * At an outlet with our Offline POS linked, the counter app takes them instead
 * (this board still shows them, marked "Sent to POS").
 */

type Line = { name: string; qty: number; pricePaise: number; note: string | null };
type Order = {
  id: string; no: number; kind: "ORDER" | "WAITER" | "BILL"; status: string; cancelReason: string | null;
  items: Line[]; totalPaise: number; note: string | null; createdAt: string; table: string; location: string | null;
  customerName: string | null; customerPhone: string | null; posState: string | null;
};
type Outlet = { id: string; name: string; posLinked: boolean; posSeenAt: string | null };

const rupees = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`;
};

function ring() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    [0, 0.25].forEach((t) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.25, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.2);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.22);
    });
  } catch {
    /* no sound on this browser */
  }
}

export function TableOrdersBoard() {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [locationId, setLocationId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sound, setSound] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const seen = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/table-orders${locationId ? `?locationId=${locationId}` : ""}`, { cache: "no-store" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setError(null);
      const list = d.orders as Order[];
      const fresh = list.filter((o) => o.status === "NEW").map((o) => o.id);
      if (seen.current && fresh.some((id) => !seen.current!.has(id)) && sound) ring();
      seen.current = new Set([...(seen.current ?? []), ...fresh]);
      setOrders(list);
      setOutlets(d.locations);
      setEnabled(d.enabled);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Can't reach Loopdesk. Retrying…");
    }
  }, [locationId, sound]);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  async function move(o: Order, to: string) {
    let reason: string | null = null;
    if (to === "CANCELLED") {
      reason = window.prompt(`Cancel order #${o.no}? Tell the diner why (optional):`, "Item finished");
      if (reason === null) return;
    }
    setBusy(o.id);
    try {
      const r = await fetch(`/api/table-orders/${o.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ to, reason }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setOrders((list) => list && list.map((x) => (x.id === o.id ? { ...x, ...d.order } : x)));
    } catch (e) {
      alert(e instanceof Error ? e.message : "Couldn't update the order.");
    } finally {
      setBusy(null);
    }
  }

  async function toggleOrdering() {
    const next = !enabled;
    if (!next && !window.confirm("Pause ordering from tables? Diners will still see the menu but can't order.")) return;
    const r = await fetch("/api/table-orders/settings", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: next }) });
    if (r.ok) setEnabled(next);
  }

  if (!orders) return error ? <p className="text-sm text-red-700">{error}</p> : <p className="text-sm text-gray-500">Loading…</p>;

  const open = orders.filter((o) => o.status === "NEW");
  const cooking = orders.filter((o) => o.status === "ACCEPTED");
  const closed = orders.filter((o) => !["NEW", "ACCEPTED"].includes(o.status)).slice(0, 30);
  const offlinePos = outlets.filter((o) => o.posLinked && (!o.posSeenAt || Date.now() - new Date(o.posSeenAt).getTime() > 2 * 60_000));

  const card = (o: Order) => (
    <li key={o.id} className={`rounded-card border bg-white p-3 text-sm ${o.status === "NEW" ? "border-amber-400 shadow-sm" : "border-gray-200"}`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-base font-semibold">
            Table {o.table} · {o.kind === "ORDER" ? `#${o.no}` : o.kind === "WAITER" ? "🙋 Call waiter" : "🧾 Bill please"}
          </p>
          <p className="text-xs text-gray-500">
            {ago(o.createdAt)}
            {o.location && outlets.length > 1 ? ` · ${o.location}` : ""}
          </p>
          {o.kind === "ORDER" && (o.customerName || o.customerPhone) && (
            <p className="mt-0.5 text-sm">
              {o.customerName && <span className="font-medium">{o.customerName}</span>}
              {o.customerName && o.customerPhone ? " · " : ""}
              {(() => {
                const tel = phoneLink(o.customerPhone);
                return tel ? <a href={tel.href} className="font-medium text-brand-700 underline" aria-label={`Call ${o.customerName ?? "customer"} on ${tel.label}`}>📞 {tel.label}</a> : null;
              })()}
            </p>
          )}
        </div>
        {o.kind === "ORDER" && <span className="font-semibold">{rupees(o.totalPaise)}</span>}
      </div>
      {o.kind === "ORDER" && (
        <ul className="mt-2 space-y-0.5">
          {o.items.map((l, i) => (
            <li key={i}>
              <strong>{l.qty} ×</strong> {l.name}
              {l.note && <span className="text-gray-500"> ({l.note})</span>}
            </li>
          ))}
        </ul>
      )}
      {o.note && <p className="mt-1 rounded bg-amber-50 px-2 py-1 text-amber-900">Note: {o.note}</p>}
      {o.posState === "WAITING" && <p className="mt-1 text-xs text-gray-500">Waiting for the POS counter…</p>}
      {o.posState === "IN_POS" && <p className="mt-1 text-xs text-green-700">In the POS (KOT sent)</p>}
      {o.status === "CANCELLED" && <p className="mt-1 text-xs text-red-700">Cancelled{o.cancelReason ? `: ${o.cancelReason}` : ""}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {o.kind === "ORDER" && o.status === "NEW" && (
          <>
            <button disabled={busy === o.id} onClick={() => move(o, "ACCEPTED")} className="rounded-full bg-brand-700 px-4 py-1.5 font-medium text-white disabled:opacity-50">Accept</button>
            <button disabled={busy === o.id} onClick={() => move(o, "CANCELLED")} className="rounded-full border border-gray-300 px-3 py-1.5 font-medium text-gray-700">Cancel</button>
          </>
        )}
        {o.kind === "ORDER" && o.status === "ACCEPTED" && (
          <>
            <button disabled={busy === o.id} onClick={() => move(o, "SERVED")} className="rounded-full bg-green-700 px-4 py-1.5 font-medium text-white disabled:opacity-50">Served</button>
            <button disabled={busy === o.id} onClick={() => move(o, "CANCELLED")} className="rounded-full border border-gray-300 px-3 py-1.5 font-medium text-gray-700">Cancel</button>
          </>
        )}
        {o.kind !== "ORDER" && o.status === "NEW" && (
          <button disabled={busy === o.id} onClick={() => move(o, "DONE")} className="rounded-full bg-brand-700 px-4 py-1.5 font-medium text-white disabled:opacity-50">Done</button>
        )}
      </div>
    </li>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {outlets.length > 1 && (
          <select value={locationId} onChange={(e) => setLocationId(e.target.value)} className="rounded-input border border-control px-3 py-1.5" aria-label="Outlet">
            <option value="">All outlets</option>
            {outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        )}
        <button onClick={toggleOrdering} className={`rounded-full px-4 py-1.5 font-medium ${enabled ? "border border-gray-300 bg-white" : "bg-amber-600 text-white"}`}>
          {enabled ? "Pause ordering" : "Ordering paused · Turn on"}
        </button>
        <label className="flex items-center gap-1.5 text-gray-700">
          <input type="checkbox" checked={sound} onChange={(e) => { setSound(e.target.checked); if (e.target.checked) ring(); }} /> Ring for new orders
        </label>
        {error && <span className="text-red-700">{error}</span>}
      </div>
      {offlinePos.length > 0 && (
        <p className="rounded-card border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          POS not connected at {offlinePos.map((o) => o.name).join(", ")}: new orders wait for it. Accept them here if the POS is off.
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <section>
          <h2 className="mb-2 font-semibold">New ({open.length})</h2>
          {open.length ? <ul className="space-y-2">{open.map(card)}</ul> : <p className="text-sm text-gray-500">Nothing new.</p>}
        </section>
        <section>
          <h2 className="mb-2 font-semibold">Preparing ({cooking.length})</h2>
          {cooking.length ? <ul className="space-y-2">{cooking.map(card)}</ul> : <p className="text-sm text-gray-500">—</p>}
        </section>
        <section>
          <h2 className="mb-2 font-semibold">Done (last 6 hours)</h2>
          {closed.length ? <ul className="space-y-2 opacity-80">{closed.map(card)}</ul> : <p className="text-sm text-gray-500">—</p>}
        </section>
      </div>
    </div>
  );
}
