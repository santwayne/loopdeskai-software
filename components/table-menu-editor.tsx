"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Menu for table ordering, per outlet. With our Offline POS linked, dishes
 * come from the POS (name, price, category); here staff can still mark them
 * sold out, add a short description and a veg / non-veg tag.
 */

type Category = { id: string; name: string; sort: number; active: boolean; posId: number | null };
type Item = {
  id: string; name: string; description: string | null; pricePaise: number; diet: string | null; categoryId: string | null;
  active: boolean; soldOut: boolean; posId: number | null;
};

const DIET_LABEL: Record<string, string> = { VEG: "Veg", NON_VEG: "Non-veg", EGG: "Egg" };

export function TableMenuEditor({ locationId }: { locationId: string }) {
  const [cats, setCats] = useState<Category[]>([]);
  const [items, setItems] = useState<Item[] | null>(null);
  const [posLinked, setPosLinked] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [newCat, setNewCat] = useState("");
  const [form, setForm] = useState({ name: "", rupees: "", diet: "VEG", categoryId: "", description: "" });

  const load = useCallback(async () => {
    const r = await fetch(`/api/table-orders/menu?locationId=${locationId}`, { cache: "no-store" });
    const d = await r.json();
    if (!r.ok) return setMsg({ ok: false, text: d.error });
    setCats(d.categories);
    setItems(d.items);
    setPosLinked(d.posLinked);
  }, [locationId]);

  useEffect(() => {
    load();
  }, [load]);

  async function call(url: string, method: string, body?: unknown) {
    setMsg(null);
    const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      setMsg({ ok: false, text: d.error || "Couldn't save." });
      return false;
    }
    await load();
    return true;
  }

  async function addCategory(e: React.FormEvent) {
    e.preventDefault();
    if (!newCat.trim()) return;
    if (await call("/api/table-orders/menu", "POST", { type: "category", locationId, name: newCat.trim(), sort: cats.length * 10 })) setNewCat("");
  }

  async function addItem(e: React.FormEvent) {
    e.preventDefault();
    const rupees = Number(form.rupees.replace(/,/g, ""));
    if (!form.name.trim() || !Number.isFinite(rupees)) return setMsg({ ok: false, text: "Write the dish name and price." });
    const ok = await call("/api/table-orders/menu", "POST", {
      type: "item", locationId, name: form.name.trim(), rupees, diet: form.diet || null, categoryId: form.categoryId || null, description: form.description.trim() || null,
    });
    if (ok) {
      setForm((f) => ({ ...f, name: "", rupees: "", description: "" }));
      setMsg({ ok: true, text: "Dish added." });
    }
  }

  // Switches (sold out, veg tag) change on screen at once; the reload after saving confirms them.
  const patchItem = (i: Item, data: Record<string, unknown>) => {
    if ("soldOut" in data || "diet" in data) setItems((list) => list && list.map((x) => (x.id === i.id ? { ...x, ...data } : x)));
    return call(`/api/table-orders/menu/item/${i.id}`, "PATCH", data);
  };

  if (!items) return <p className="text-sm text-gray-500">Loading…</p>;

  const groups = [...cats.map((c) => ({ c, list: items.filter((i) => i.categoryId === c.id) })), { c: null, list: items.filter((i) => !i.categoryId) }].filter((g) => g.c || g.list.length);

  return (
    <div className="space-y-5">
      {posLinked && (
        <p className="rounded-card border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
          This outlet&apos;s menu comes from your Offline POS: add dishes and change prices there, they show up here within a minute. Here you can mark a dish
          sold out, and add a description and a veg tag.
        </p>
      )}
      {msg && <p className={`text-sm ${msg.ok ? "text-green-700" : "text-red-700"}`}>{msg.text}</p>}

      <div className="grid gap-4 md:grid-cols-2">
        <form onSubmit={addCategory} className="space-y-2 rounded-card border border-gray-200 bg-white p-4">
          <h2 className="font-semibold">Add a category</h2>
          <div className="flex gap-2">
            <input value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="Starters, Main course, Drinks…" maxLength={60} className="min-w-0 flex-1 rounded-input border border-control px-3 py-1.5 text-sm" />
            <button className="rounded-full bg-brand-700 px-4 py-1.5 text-sm font-medium text-white">Add</button>
          </div>
        </form>
        <form onSubmit={addItem} className="space-y-2 rounded-card border border-gray-200 bg-white p-4">
          <h2 className="font-semibold">Add a dish</h2>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Dish name" maxLength={80} className="col-span-2 rounded-input border border-control px-3 py-1.5" />
            <input value={form.rupees} onChange={(e) => setForm({ ...form, rupees: e.target.value })} placeholder="Price ₹" inputMode="decimal" className="rounded-input border border-control px-3 py-1.5" />
            <select value={form.diet} onChange={(e) => setForm({ ...form, diet: e.target.value })} className="rounded-input border border-control px-3 py-1.5" aria-label="Veg or non-veg">
              <option value="VEG">Veg</option>
              <option value="NON_VEG">Non-veg</option>
              <option value="EGG">Egg</option>
              <option value="">No tag</option>
            </select>
            <select value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} className="col-span-2 rounded-input border border-control px-3 py-1.5" aria-label="Category">
              <option value="">No category (shown under Other)</option>
              {cats.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Short description (optional)" maxLength={200} className="col-span-2 rounded-input border border-control px-3 py-1.5" />
          </div>
          <button className="rounded-full bg-brand-700 px-4 py-1.5 text-sm font-medium text-white">Add dish</button>
        </form>
      </div>

      {groups.length === 0 && <p className="text-sm text-gray-600">No dishes yet.</p>}
      {groups.map(({ c, list }) => (
        <section key={c?.id ?? "none"} className="rounded-card border border-gray-200 bg-white">
          <div className="flex items-center justify-between gap-2 border-b border-gray-100 px-4 py-2">
            <h3 className="font-semibold">
              {c ? c.name : "Other (no category)"}
              {c && !c.active && <span className="ml-2 text-xs font-normal text-gray-500">hidden</span>}
              {c?.posId != null && <span className="ml-2 rounded bg-blue-50 px-1.5 py-0.5 text-xs font-normal text-blue-800">POS</span>}
            </h3>
            {c && c.posId == null && (
              <div className="flex gap-3 text-xs">
                <button onClick={() => call(`/api/table-orders/menu/category/${c.id}`, "PATCH", { active: !c.active })} className="text-brand-700">{c.active ? "Hide" : "Show"}</button>
                <button onClick={() => window.confirm(`Delete "${c.name}"? Its dishes move to Other.`) && call(`/api/table-orders/menu/category/${c.id}`, "DELETE")} className="text-red-700">Delete</button>
              </div>
            )}
          </div>
          <ul className="divide-y divide-gray-100">
            {list.map((i) => (
              <li key={i.id} className={`flex flex-wrap items-center gap-3 px-4 py-2 text-sm ${!i.active ? "opacity-50" : ""}`}>
                <div className="min-w-[12rem] flex-1">
                  <span className="font-medium">{i.name}</span>
                  {i.posId != null && <span className="ml-2 rounded bg-blue-50 px-1.5 py-0.5 text-xs text-blue-800">POS</span>}
                  {!i.active && <span className="ml-2 text-xs text-gray-500">hidden</span>}
                  {i.description && <p className="text-xs text-gray-500">{i.description}</p>}
                </div>
                {i.posId == null ? (
                  <input
                    defaultValue={(i.pricePaise / 100).toString()}
                    onBlur={(e) => {
                      const v = Number(e.target.value.replace(/,/g, ""));
                      if (Number.isFinite(v) && Math.round(v * 100) !== i.pricePaise) patchItem(i, { rupees: v });
                    }}
                    inputMode="decimal"
                    aria-label={`Price of ${i.name}`}
                    className="w-24 rounded-input border border-control px-2 py-1 text-right"
                  />
                ) : (
                  <span className="w-24 text-right">₹{(i.pricePaise / 100).toLocaleString("en-IN")}</span>
                )}
                <select value={i.diet ?? ""} onChange={(e) => patchItem(i, { diet: e.target.value || null })} className="rounded-input border border-control px-2 py-1" aria-label={`Veg tag of ${i.name}`}>
                  <option value="">No tag</option>
                  {Object.entries(DIET_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={i.soldOut} onChange={(e) => patchItem(i, { soldOut: e.target.checked })} />
                  Sold out
                </label>
                {i.posId == null && (
                  <>
                    <button onClick={() => patchItem(i, { active: !i.active })} className="text-xs text-brand-700">{i.active ? "Hide" : "Show"}</button>
                    <button onClick={() => window.confirm(`Delete "${i.name}"?`) && call(`/api/table-orders/menu/item/${i.id}`, "DELETE")} className="text-xs text-red-700">Delete</button>
                  </>
                )}
              </li>
            ))}
            {list.length === 0 && <li className="px-4 py-2 text-sm text-gray-500">No dishes in this category.</li>}
          </ul>
        </section>
      ))}
    </div>
  );
}
