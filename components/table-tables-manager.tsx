"use client";

import { useCallback, useEffect, useState } from "react";

type Table = { id: string; name: string; area: string | null; token: string; active: boolean; posId: number | null };

/** Tables of one outlet and their QR links. With the Offline POS linked, tables come from the POS. */
export function TableTablesManager({ locationId }: { locationId: string }) {
  const [tables, setTables] = useState<Table[] | null>(null);
  const [posLinked, setPosLinked] = useState(false);
  const [names, setNames] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [origin, setOrigin] = useState("");

  const load = useCallback(async () => {
    const r = await fetch(`/api/table-orders/tables?locationId=${locationId}`, { cache: "no-store" });
    const d = await r.json();
    if (!r.ok) return setMsg({ ok: false, text: d.error });
    setTables(d.tables);
    setPosLinked(d.posLinked);
  }, [locationId]);

  useEffect(() => {
    setOrigin(window.location.origin);
    load();
  }, [load]);

  async function call(url: string, method: string, body?: unknown) {
    setMsg(null);
    const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      setMsg({ ok: false, text: d.error || "Couldn't save." });
      return null;
    }
    await load();
    return d;
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const d = await call("/api/table-orders/tables", "POST", { locationId, names });
    if (d) {
      setNames("");
      setMsg({ ok: true, text: `${d.added} table${d.added === 1 ? "" : "s"} added${d.skipped ? `, ${d.skipped} already there` : ""}.` });
    }
  }

  if (!tables) return <p className="text-sm text-gray-500">Loading…</p>;
  const active = tables.filter((t) => t.active);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <a href={`/dashboard/table-orders/qr?locationId=${locationId}`} target="_blank" className="rounded-full bg-brand-700 px-4 py-2 text-sm font-medium text-white">
          Print all QR codes ({active.length})
        </a>
        {msg && <span className={`text-sm ${msg.ok ? "text-green-700" : "text-red-700"}`}>{msg.text}</span>}
      </div>

      {posLinked ? (
        <p className="rounded-card border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
          Tables at this outlet come from your Offline POS (Admin → Tables there). New tables show up here within a minute with their own QR.
        </p>
      ) : (
        <form onSubmit={add} className="flex flex-wrap items-center gap-2 rounded-card border border-gray-200 bg-white p-4 text-sm">
          <label htmlFor="names" className="font-medium">Add tables:</label>
          <input id="names" value={names} onChange={(e) => setNames(e.target.value)} placeholder="1-12, Patio 1, Patio 2" className="min-w-[14rem] flex-1 rounded-input border border-control px-3 py-1.5" />
          <button className="rounded-full bg-brand-700 px-4 py-1.5 font-medium text-white">Add</button>
          <p className="w-full text-xs text-gray-500">&quot;1-12&quot; makes T1 to T12. Separate names with commas.</p>
        </form>
      )}

      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {tables.map((t) => (
          <li key={t.id} className={`rounded-card border border-gray-200 bg-white p-3 text-sm ${t.active ? "" : "opacity-50"}`}>
            <div className="flex items-center justify-between">
              <span className="font-semibold">
                {t.name}
                {t.area && <span className="ml-1 font-normal text-gray-500">· {t.area}</span>}
                {t.posId != null && <span className="ml-2 rounded bg-blue-50 px-1.5 py-0.5 text-xs font-normal text-blue-800">POS</span>}
              </span>
              {!t.active && <span className="text-xs text-gray-500">off</span>}
            </div>
            <a href={`/t/${t.token}`} target="_blank" className="mt-1 block truncate text-xs text-brand-700">{origin}/t/{t.token}</a>
            <div className="mt-2 flex flex-wrap gap-3 text-xs">
              {t.active && <a href={`/dashboard/table-orders/qr?locationId=${locationId}&tableId=${t.id}`} target="_blank" className="text-brand-700">Print QR</a>}
              <button
                onClick={() => window.confirm(`Make a new QR for ${t.name}? The old printed QR stops working.`) && call(`/api/table-orders/tables/${t.id}`, "PATCH", { newQr: true })}
                className="text-gray-700"
              >
                New QR
              </button>
              {t.posId == null && (
                <>
                  <button onClick={() => call(`/api/table-orders/tables/${t.id}`, "PATCH", { active: !t.active })} className="text-gray-700">{t.active ? "Switch off" : "Switch on"}</button>
                  <button onClick={() => window.confirm(`Remove ${t.name}?`) && call(`/api/table-orders/tables/${t.id}`, "DELETE")} className="text-red-700">Remove</button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {tables.length === 0 && <p className="text-sm text-gray-600">No tables yet.</p>}
    </div>
  );
}
