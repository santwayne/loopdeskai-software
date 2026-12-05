"use client";

import { useEffect, useState } from "react";

type Outlet = { id: string; name: string; posLinked: boolean; posKeyPrefix: string | null; posSeenAt: string | null };

/**
 * Owner: link our Offline POS at each outlet. The POS uses the key to send its
 * menu and tables, and to take table orders (accept at the counter → KOT).
 */
export function TablePosLink({ outlets }: { outlets: Outlet[] }) {
  const [list, setList] = useState(outlets);
  const [shown, setShown] = useState<{ id: string; key: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function act(o: Outlet, action: "create" | "revoke") {
    if (action === "create" && o.posLinked && !window.confirm(`Make a new key for ${o.name}? The POS there stops working until you paste the new key.`)) return;
    if (action === "revoke" && !window.confirm(`Unlink the POS at ${o.name}? Orders will come only to the Loopdesk screen.`)) return;
    setError(null);
    const r = await fetch("/api/table-orders/pos-key", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ locationId: o.id, action }) });
    const d = await r.json();
    if (!r.ok) return setError(d.error || "Couldn't save.");
    setList((l) => l.map((x) => (x.id === o.id ? { ...x, posLinked: action === "create", posKeyPrefix: action === "create" ? d.prefix : null, posSeenAt: null } : x)));
    setShown(action === "create" ? { id: o.id, key: d.key } : null);
  }

  const [base, setBase] = useState("");
  useEffect(() => setBase(window.location.origin), []);

  return (
    <div className="space-y-4">
      <div className="max-w-3xl rounded-card border border-gray-200 bg-white p-4 text-sm text-gray-700">
        <p className="font-semibold text-gray-900">Using our Offline POS at the counter?</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>Make a key for the outlet below.</li>
          <li>On the counter PC, open the POS → Admin → <strong>Loopdesk QR orders</strong>, paste the Loopdesk address and the key, and save.</li>
          <li>The POS sends its menu and tables here. Table orders then pop up at the counter: <strong>Accept</strong> puts them on the table and prints the KOT.</li>
        </ol>
        <p className="mt-2 text-xs text-gray-500">If the internet is down, billing keeps working; only table orders wait. You can always accept them on Live orders.</p>
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <ul className="space-y-3">
        {list.map((o) => {
          const online = o.posSeenAt && Date.now() - new Date(o.posSeenAt).getTime() < 2 * 60_000;
          return (
            <li key={o.id} className="rounded-card border border-gray-200 bg-white p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-semibold">{o.name}</p>
                  <p className="text-gray-600">
                    {!o.posLinked
                      ? "No POS linked: orders come to Live orders here."
                      : online
                        ? <span className="text-green-700">● POS online</span>
                        : o.posSeenAt
                          ? <span className="text-amber-700">● POS last seen {new Date(o.posSeenAt).toLocaleString("en-IN")}</span>
                          : <span className="text-amber-700">● Key made, POS hasn&apos;t connected yet ({o.posKeyPrefix}…)</span>}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => act(o, "create")} className="rounded-full bg-brand-700 px-4 py-1.5 font-medium text-white">{o.posLinked ? "New key" : "Make key"}</button>
                  {o.posLinked && <button onClick={() => act(o, "revoke")} className="rounded-full border border-gray-300 px-4 py-1.5 font-medium">Unlink</button>}
                </div>
              </div>
              {shown?.id === o.id && (
                <div className="mt-3 space-y-2 rounded-lg bg-gray-50 p-3">
                  <p className="font-medium">Paste these in the POS (the key is shown only now):</p>
                  <p>Loopdesk address: <code className="rounded bg-white px-1.5 py-0.5">{base}</code></p>
                  <p className="break-all">Key: <code className="rounded bg-white px-1.5 py-0.5">{shown.key}</code></p>
                  <button
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(shown.key);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1500);
                      } catch {
                        /* select and copy by hand */
                      }
                    }}
                    className="rounded-full border border-gray-300 bg-white px-3 py-1 text-xs font-medium"
                  >
                    {copied ? "Copied ✓" : "Copy key"}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
