"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { checkDiner, NAME_MAX } from "@/lib/table-order/diner";

/**
 * The diner's page behind a table QR (/t/<token>): menu, cart, order, and the
 * status of this phone's orders. Prices shown here are checked again on the
 * server (lib/table-order/rules.ts priceCart). Payment is at the counter.
 */

type Diet = "VEG" | "NON_VEG" | "EGG" | null;
type Item = { id: string; name: string; description: string | null; pricePaise: number; diet: Diet; soldOut: boolean };
type Category = { id: string; name: string; items: Item[] };
type Info = { restaurant: string; outlet: string; table: string; ordering: boolean; country: string; menu: Category[] };
type Placed = {
  id: string; no: number; kind: "ORDER" | "WAITER" | "BILL"; status: string; cancelReason: string | null;
  items: { name: string; qty: number; pricePaise: number; note: string | null }[]; totalPaise: number; createdAt: string;
};

const rupees = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

function statusText(o: Placed) {
  if (o.kind === "WAITER") return o.status === "DONE" ? "A waiter is on the way." : "We've told the staff. A waiter will come to your table.";
  if (o.kind === "BILL") return o.status === "DONE" ? "Your bill is on the way." : "Bill requested. Please pay at the counter or to the waiter.";
  switch (o.status) {
    case "NEW": return "Sent. Waiting for the restaurant to confirm.";
    case "ACCEPTED": return "Confirmed! Your food is being prepared.";
    case "SERVED": return "Served. Enjoy your meal!";
    case "CANCELLED": return `Sorry, this order was cancelled${o.cancelReason ? `: ${o.cancelReason}` : ""}. Please ask the staff.`;
    default: return "";
  }
}

const statusTone = (s: string) =>
  s === "CANCELLED" ? "bg-red-50 text-red-800 border-red-200" : s === "NEW" ? "bg-amber-50 text-amber-900 border-amber-200" : "bg-green-50 text-green-800 border-green-200";

function DietMark({ diet }: { diet: Diet }) {
  if (!diet) return null;
  const color = diet === "VEG" ? "border-green-700 text-green-700" : diet === "EGG" ? "border-amber-600 text-amber-600" : "border-red-700 text-red-700";
  const label = diet === "VEG" ? "Veg" : diet === "EGG" ? "Contains egg" : "Non-veg";
  return (
    <span title={label} aria-label={label} className={`inline-flex h-4 w-4 flex-none items-center justify-center rounded-[3px] border-2 ${color}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
    </span>
  );
}

// This phone's orders for this table, so a refresh doesn't lose them.
const storeKey = (token: string) => `loopdesk_table_${token}`;
function loadMine(token: string): { id: string; key: string }[] {
  try {
    const v = JSON.parse(localStorage.getItem(storeKey(token)) || "[]");
    return Array.isArray(v) ? v.slice(-20) : [];
  } catch {
    return [];
  }
}
function saveMine(token: string, list: { id: string; key: string }[]) {
  try {
    localStorage.setItem(storeKey(token), JSON.stringify(list.slice(-20)));
  } catch {
    /* private mode: kept in memory only */
  }
}

// The diner's name and mobile, kept on this phone after the first order so the
// next order is pre-filled (they can still change it). Offers consent is never kept.
const DINER_KEY = "loopdesk_diner";
function loadDiner(): { name: string; phone: string } {
  try {
    const v = JSON.parse(localStorage.getItem(DINER_KEY) || "{}");
    return { name: typeof v.name === "string" ? v.name : "", phone: typeof v.phone === "string" ? v.phone : "" };
  } catch {
    return { name: "", phone: "" };
  }
}
function saveDiner(name: string, phone: string) {
  try {
    localStorage.setItem(DINER_KEY, JSON.stringify({ name, phone }));
  } catch {
    /* private mode: not kept */
  }
}

export function TableMenu({ token }: { token: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [query, setQuery] = useState("");
  const [vegOnly, setVegOnly] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [note, setNote] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [optIn, setOptIn] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{ field: "name" | "phone"; error: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [mine, setMine] = useState<{ id: string; key: string }[]>([]);
  const [placed, setPlaced] = useState<Placed[]>([]);
  const ordersRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const saved = loadDiner();
    setName((n) => n || saved.name);
    setPhone((p) => p || saved.phone);
  }, []);

  useEffect(() => {
    setMine(loadMine(token));
    fetch(`/api/table/${token}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || "This QR code isn't working.");
        setInfo(d);
        document.title = `${d.restaurant} · ${d.table}`;
      })
      .catch((e) => setLoadError(e.message || "Couldn't load the menu. Check your internet and try again."));
  }, [token]);

  const refreshPlaced = useCallback(async (list: { id: string; key: string }[]) => {
    if (!list.length) return;
    try {
      const r = await fetch(`/api/table/${token}/orders?o=${list.map((m) => `${m.id}.${m.key}`).join(",")}`);
      if (!r.ok) return;
      const d = await r.json();
      const rows = (d.orders as Placed[]).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setPlaced(rows);
    } catch {
      /* try again on the next tick */
    }
  }, [token]);

  useEffect(() => {
    refreshPlaced(mine);
    if (!mine.length) return;
    const t = setInterval(() => document.visibilityState === "visible" && refreshPlaced(mine), 8000);
    return () => clearInterval(t);
  }, [mine, refreshPlaced]);

  const items = useMemo(() => new Map((info?.menu ?? []).flatMap((c) => c.items).map((i) => [i.id, i])), [info]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (info?.menu ?? [])
      .map((c) => ({ ...c, items: c.items.filter((i) => (!vegOnly || i.diet === "VEG") && (!q || i.name.toLowerCase().includes(q) || (i.description ?? "").toLowerCase().includes(q))) }))
      .filter((c) => c.items.length);
  }, [info, query, vegOnly]);

  const lines = Object.entries(cart).filter(([id, n]) => n > 0 && items.get(id));
  const count = lines.reduce((s, [, n]) => s + n, 0);
  const total = lines.reduce((s, [id, n]) => s + n * (items.get(id)?.pricePaise ?? 0), 0);
  const hasVeg = (info?.menu ?? []).some((c) => c.items.some((i) => i.diet === "VEG"));

  const add = (id: string, d: number) => setCart((c) => ({ ...c, [id]: Math.max(0, Math.min(20, (c[id] ?? 0) + d)) }));

  const remember = (id: string, key: string) => {
    const list = [...mine.filter((m) => m.id !== id), { id, key }];
    setMine(list);
    saveMine(token, list);
  };

  const flash = (t: string) => {
    setToast(t);
    setTimeout(() => setToast(null), 3500);
  };

  async function placeOrder() {
    setError(null);
    // Same check as the server (lib/table-order/diner.ts), so the diner sees the problem at once.
    const diner = checkDiner({ name, phone });
    if (!diner.ok) {
      setFieldError({ field: diner.field, error: diner.error });
      return;
    }
    setFieldError(null);
    setSending(true);
    try {
      const r = await fetch(`/api/table/${token}/orders`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cart: lines.map(([itemId, qty]) => ({ itemId, qty })), note: note || null, name: diner.name, phone: diner.phone, offersOptIn: optIn }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Couldn't send your order. Please try again.");
      saveDiner(diner.name, diner.phone.slice(3));
      remember(d.order.id, d.key);
      setPlaced((p) => [d.order, ...p.filter((x) => x.id !== d.order.id)]);
      setCart({});
      setNote("");
      setCartOpen(false);
      flash(`Order #${d.order.no} sent to the kitchen`);
      setTimeout(() => ordersRef.current?.scrollIntoView({ behavior: "smooth" }), 100);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send your order.");
    } finally {
      setSending(false);
    }
  }

  async function request(kind: "WAITER" | "BILL") {
    try {
      const r = await fetch(`/api/table/${token}/request`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      remember(d.order.id, d.key);
      setPlaced((p) => [d.order, ...p.filter((x) => x.id !== d.order.id)]);
      flash(kind === "WAITER" ? "We've called a waiter for you." : "We've asked for your bill.");
    } catch (e) {
      flash(e instanceof Error && e.message ? e.message : "Couldn't reach the staff. Please wave to a waiter.");
    }
  }

  if (loadError) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50 p-6 text-center">
        <div>
          <p className="text-lg font-semibold">Menu not available</p>
          <p className="mt-1 text-sm text-gray-600">{loadError}</p>
        </div>
      </main>
    );
  }
  if (!info) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-gray-300 border-t-gray-800" aria-label="Loading" />
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-gray-50 pb-28 text-gray-900">
      <header className="bg-white px-4 pb-3 pt-5 shadow-sm">
        <div className="mx-auto max-w-xl">
          <h1 className="text-xl font-bold tracking-tight">{info.restaurant}</h1>
          <p className="text-sm text-gray-600">
            Table <strong>{info.table}</strong>
            {info.outlet && info.outlet !== info.restaurant ? ` · ${info.outlet}` : ""}
          </p>
          <div className="mt-3 flex gap-2">
            <button onClick={() => request("WAITER")} className="flex-1 rounded-full border border-gray-300 bg-white px-3 py-2 text-sm font-medium active:bg-gray-100">🙋 Call waiter</button>
            <button onClick={() => request("BILL")} className="flex-1 rounded-full border border-gray-300 bg-white px-3 py-2 text-sm font-medium active:bg-gray-100">🧾 Bill please</button>
          </div>
        </div>
      </header>

      <div className="sticky top-0 z-10 border-b border-gray-200 bg-white/95 px-4 py-2 backdrop-blur">
        <div className="mx-auto flex max-w-xl items-center gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search dishes"
            className="min-w-0 flex-1 rounded-full border border-gray-300 bg-gray-50 px-4 py-2 text-base"
            aria-label="Search dishes"
          />
          {hasVeg && (
            <button
              onClick={() => setVegOnly((v) => !v)}
              aria-pressed={vegOnly}
              className={`flex-none rounded-full border px-3 py-2 text-sm font-medium ${vegOnly ? "border-green-700 bg-green-50 text-green-800" : "border-gray-300 bg-white"}`}
            >
              Veg only
            </button>
          )}
        </div>
        {shown.length > 1 && (
          <nav className="mx-auto mt-2 flex max-w-xl gap-2 overflow-x-auto pb-1" aria-label="Categories">
            {shown.map((c) => (
              <a key={c.id} href={`#cat-${c.id}`} className="flex-none rounded-full bg-gray-100 px-3 py-1 text-sm text-gray-700">
                {c.name}
              </a>
            ))}
          </nav>
        )}
      </div>

      {!info.ordering && (
        <p className="mx-auto mt-3 max-w-xl rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Ordering from the table is paused right now. Please order with the staff.
        </p>
      )}

      {placed.length > 0 && (
        <section ref={ordersRef} className="mx-auto mt-4 max-w-xl px-4" aria-label="Your orders">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-500">Your orders</h2>
          <ul className="space-y-2">
            {placed.map((o) => (
              <li key={o.id} className={`rounded-lg border px-4 py-3 text-sm ${statusTone(o.status)}`}>
                <div className="flex justify-between gap-2 font-semibold">
                  <span>{o.kind === "ORDER" ? `Order #${o.no}` : o.kind === "WAITER" ? "Waiter called" : "Bill requested"}</span>
                  {o.kind === "ORDER" && <span>{rupees(o.totalPaise)}</span>}
                </div>
                {o.kind === "ORDER" && <p className="mt-0.5 text-gray-700">{o.items.map((l) => `${l.qty} × ${l.name}`).join(", ")}</p>}
                <p className="mt-1">{statusText(o)}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mx-auto max-w-xl px-4">
        {shown.length === 0 && <p className="py-10 text-center text-gray-500">{query || vegOnly ? "No dishes match." : "The menu isn't ready yet. Please ask the staff."}</p>}
        {shown.map((c) => (
          <section key={c.id} id={`cat-${c.id}`} className="scroll-mt-28 pt-5">
            <h2 className="mb-2 text-lg font-semibold">{c.name}</h2>
            <ul className="divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white">
              {c.items.map((i) => {
                const n = cart[i.id] ?? 0;
                return (
                  <li key={i.id} className={`flex items-start gap-3 px-4 py-3 ${i.soldOut ? "opacity-50" : ""}`}>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <DietMark diet={i.diet} />
                        <span className="font-medium">{i.name}</span>
                      </div>
                      <p className="mt-0.5 text-sm font-semibold text-gray-800">{rupees(i.pricePaise)}</p>
                      {i.description && <p className="mt-0.5 text-sm text-gray-600">{i.description}</p>}
                    </div>
                    {i.soldOut ? (
                      <span className="flex-none rounded-full bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-600">Sold out</span>
                    ) : !info.ordering ? null : n === 0 ? (
                      <button onClick={() => add(i.id, 1)} className="flex-none rounded-lg border border-brand-600 bg-white px-5 py-1.5 text-sm font-bold text-brand-700 active:bg-brand-50">
                        ADD
                      </button>
                    ) : (
                      <div className="flex flex-none items-center rounded-lg border border-brand-600 bg-brand-50 text-brand-800">
                        <button onClick={() => add(i.id, -1)} className="px-3 py-1.5 text-lg font-bold" aria-label={`One less ${i.name}`}>−</button>
                        <span className="min-w-[1.5rem] text-center font-bold" aria-live="polite">{n}</span>
                        <button onClick={() => add(i.id, 1)} className="px-3 py-1.5 text-lg font-bold" aria-label={`One more ${i.name}`}>+</button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        <p className="py-8 text-center text-xs text-gray-400">Pay at the counter or to your waiter. Powered by Loopdesk AI</p>
      </div>

      {count > 0 && !cartOpen && (
        <div className="fixed inset-x-0 bottom-0 z-20 p-3" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
          <button onClick={() => setCartOpen(true)} className="mx-auto flex w-full max-w-xl items-center justify-between rounded-xl bg-brand-700 px-5 py-4 text-white shadow-lg">
            <span className="font-semibold">{count} item{count > 1 ? "s" : ""} · {rupees(total)}</span>
            <span className="font-bold">View order →</span>
          </button>
        </div>
      )}

      {cartOpen && (
        <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/40" role="dialog" aria-label="Your order" onClick={(e) => e.target === e.currentTarget && setCartOpen(false)}>
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-t-2xl bg-white p-5" style={{ paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Your order · Table {info.table}</h2>
              <button onClick={() => setCartOpen(false)} className="text-2xl leading-none text-gray-500" aria-label="Close">×</button>
            </div>
            <ul className="mt-3 divide-y divide-gray-100">
              {lines.map(([id, n]) => {
                const i = items.get(id)!;
                return (
                  <li key={id} className="flex items-center gap-3 py-2.5">
                    <DietMark diet={i.diet} />
                    <span className="min-w-0 flex-1">{i.name}</span>
                    <div className="flex items-center rounded-lg border border-gray-300">
                      <button onClick={() => add(id, -1)} className="px-2.5 py-1 font-bold" aria-label={`One less ${i.name}`}>−</button>
                      <span className="min-w-[1.25rem] text-center font-semibold">{n}</span>
                      <button onClick={() => add(id, 1)} className="px-2.5 py-1 font-bold" aria-label={`One more ${i.name}`}>+</button>
                    </div>
                    <span className="w-20 text-right font-medium">{rupees(n * i.pricePaise)}</span>
                  </li>
                );
              })}
            </ul>
            <div className="mt-2 flex justify-between border-t border-gray-200 pt-3 text-base font-semibold">
              <span>Total</span>
              <span>{rupees(total)}</span>
            </div>
            <p className="text-xs text-gray-500">Taxes, if any, are added on the bill. Pay at the counter or to your waiter.</p>

            <label className="mt-4 block text-sm font-medium text-gray-700">
              Anything for the kitchen? (optional)
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Less spicy, no onion…" className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-base" />
            </label>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <label className="text-sm font-medium text-gray-700">
                Your name <span className="text-red-600">*</span>
                <input
                  value={name}
                  onChange={(e) => { setName(e.target.value); if (fieldError?.field === "name") setFieldError(null); }}
                  maxLength={NAME_MAX}
                  required
                  autoComplete="name"
                  aria-invalid={fieldError?.field === "name"}
                  aria-describedby={fieldError?.field === "name" ? "diner-error" : undefined}
                  className={`mt-1 w-full rounded-lg border px-3 py-2 text-base ${fieldError?.field === "name" ? "border-red-500" : "border-gray-300"}`}
                />
              </label>
              <label className="text-sm font-medium text-gray-700">
                Mobile number <span className="text-red-600">*</span>
                <input
                  value={phone}
                  onChange={(e) => { setPhone(e.target.value); if (fieldError?.field === "phone") setFieldError(null); }}
                  maxLength={16}
                  required
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel-national"
                  placeholder="98765 43210"
                  aria-invalid={fieldError?.field === "phone"}
                  aria-describedby={fieldError?.field === "phone" ? "diner-error" : undefined}
                  className={`mt-1 w-full rounded-lg border px-3 py-2 text-base ${fieldError?.field === "phone" ? "border-red-500" : "border-gray-300"}`}
                />
              </label>
            </div>
            {fieldError && <p id="diner-error" role="alert" className="mt-2 text-sm font-medium text-red-700">{fieldError.error}</p>}
            {/* Separate consent: giving a number is not agreeing to offers. Unticked by default, never remembered. */}
            <label className="mt-3 flex items-start gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} className="mt-0.5 h-4 w-4" />
              <span>Offers bhejein? Send me {info.restaurant}&apos;s offers on WhatsApp (stop anytime by replying STOP)</span>
            </label>
            {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
            <button onClick={placeOrder} disabled={sending || !count} className="mt-4 w-full rounded-xl bg-brand-700 py-4 text-base font-bold text-white disabled:opacity-60">
              {sending ? "Sending…" : `Place order · ${rupees(total)}`}
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed inset-x-0 top-3 z-40 flex justify-center px-4" role="status">
          <div className="rounded-full bg-gray-900 px-4 py-2 text-sm font-medium text-white shadow-lg">{toast}</div>
        </div>
      )}
    </main>
  );
}
