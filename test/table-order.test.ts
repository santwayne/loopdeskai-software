import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canMove, diffByPosId, dinerStatusText, hashPosLinkKey, isPosLinkKey, isTableToken, itemsLine, newPosLinkKey, newTableToken,
  parseTableNames, priceCart, MAX_QTY, type MenuItemForCart,
} from "../lib/table-order/rules";
import { NextRequest } from "next/server";
import type { TableOrder } from "@prisma/client";
import { BAD_PHONE, checkDiner, normalizeIndianMobile, phoneLink } from "../lib/table-order/diner";
import { makeOrderPost } from "../lib/table-order/order-route";
import { placeOrder, type OrderStore, type TableContext } from "../lib/table-order/service";

const MENU: MenuItemForCart[] = [
  { id: "pt", name: "Paneer Tikka", pricePaise: 28_000, active: true, soldOut: false, posId: 11 },
  { id: "dm", name: "Dal Makhani", pricePaise: 24_000, active: true, soldOut: false, posId: 12 },
  { id: "gj", name: "Gulab Jamun", pricePaise: 9_000, active: true, soldOut: true, posId: 13 },
  { id: "old", name: "Old Dish", pricePaise: 1_000, active: false, soldOut: false, posId: null },
];

test("cart is priced from the menu, not the phone; same dish merges", () => {
  const r = priceCart(MENU, [{ itemId: "pt", qty: 2 }, { itemId: "dm", qty: 1 }, { itemId: "pt", qty: 1 }]);
  assert.ok(r.ok);
  assert.equal(r.ok && r.totalPaise, 3 * 28_000 + 24_000);
  assert.deepEqual(r.ok && r.lines.map((l) => [l.name, l.qty, l.posId]), [["Paneer Tikka", 3, 11], ["Dal Makhani", 1, 12]]);
  // Different note = separate line for the kitchen
  const n = priceCart(MENU, [{ itemId: "pt", qty: 1 }, { itemId: "pt", qty: 1, note: " less spicy " }]);
  assert.equal(n.ok && n.lines.length, 2);
  assert.equal(n.ok && n.lines[1].note, "less spicy");
  assert.equal(n.ok && itemsLine(n.lines), "1 × Paneer Tikka, 1 × Paneer Tikka (less spicy)");
});

test("sold-out, hidden and unknown dishes stop the order with their names", () => {
  const r = priceCart(MENU, [{ itemId: "gj", qty: 1 }, { itemId: "old", qty: 1 }, { itemId: "pt", qty: 1 }]);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.code, "UNAVAILABLE");
  assert.match(!r.ok ? r.error : "", /Gulab Jamun, Old Dish/);
  assert.equal(!priceCart(MENU, [{ itemId: "nope", qty: 1 }]).ok, true);
  assert.equal(priceCart(MENU, []).ok, false);
  assert.equal(priceCart(MENU, [{ itemId: "pt", qty: MAX_QTY + 1 }]).ok, false);
  assert.equal(priceCart(MENU, [{ itemId: "pt", qty: 0 }]).ok, false);
  assert.equal(priceCart(MENU, [{ itemId: "pt", qty: 1.5 }]).ok, false);
});

test("table names: ranges, prefixes, plain names", () => {
  assert.deepEqual(parseTableNames("1-3"), ["T1", "T2", "T3"]);
  assert.deepEqual(parseTableNames("G1-G3, Patio\n5"), ["G1", "G2", "G3", "Patio", "T5"]);
  assert.deepEqual(parseTableNames("1-2, 2"), ["T1", "T2"]);
  assert.ok("error" in (parseTableNames("5-1") as object));
  assert.ok("error" in (parseTableNames("1-500") as object));
  assert.ok("error" in (parseTableNames("  ") as object));
});

test("tokens and POS keys", () => {
  const t = newTableToken();
  assert.ok(isTableToken(t), t);
  assert.doesNotMatch(t, /[01lo]/);
  assert.notEqual(newTableToken(), t);
  const k = newPosLinkKey();
  assert.ok(isPosLinkKey(k.plain));
  assert.equal(k.hash, hashPosLinkKey(k.plain));
  assert.ok(k.plain.startsWith(k.prefix));
  assert.equal(isPosLinkKey("rk_live_abc"), false);
});

test("status moves", () => {
  assert.ok(canMove("ORDER", "NEW", "ACCEPTED"));
  assert.ok(canMove("ORDER", "NEW", "CANCELLED"));
  assert.ok(canMove("ORDER", "ACCEPTED", "SERVED"));
  assert.ok(!canMove("ORDER", "SERVED", "CANCELLED"));
  assert.ok(!canMove("ORDER", "NEW", "SERVED"));
  assert.ok(canMove("WAITER", "NEW", "DONE"));
  assert.ok(!canMove("BILL", "NEW", "ACCEPTED"));
  assert.match(dinerStatusText({ kind: "ORDER", status: "CANCELLED", cancelReason: "Item finished" }), /Item finished/);
  assert.match(dinerStatusText({ kind: "BILL", status: "NEW" }), /counter/);
});

test("POS menu diff: create new ids, update known, hide missing POS rows only", () => {
  const existing = [{ id: "a", posId: 1 }, { id: "b", posId: 2 }, { id: "hand", posId: null }];
  const d = diffByPosId(existing, [2, 3]);
  assert.deepEqual(d.create, [3]);
  assert.deepEqual(d.update, [2]);
  assert.deepEqual(d.hide.map((x) => x.id), ["a"]);
});

// ── Diner name + mobile (required for orders) ────────────────────────────


test("Indian mobile: 10 digits from 6-9, +91 / 0 dropped, saved as +91XXXXXXXXXX", () => {
  for (const ok of ["9876543210", "+91 98765 43210", "+91-9876543210", "09876543210", "919876543210", "0091 9876543210"]) {
    assert.equal(normalizeIndianMobile(ok), "+919876543210", ok);
  }
  for (const bad of ["", "   ", "5876543210", "987654321", "98765432101", "+1 4165551234", "abcdefghij", "+91 5876543210", null, 9876543210]) {
    assert.equal(normalizeIndianMobile(bad), null, String(bad));
  }
  assert.deepEqual(phoneLink("+919876543210"), { href: "tel:+919876543210", label: "+91 98765 43210" });
  assert.deepEqual(phoneLink("919876543210"), { href: "tel:+919876543210", label: "+91 98765 43210" }); // older orders
  assert.equal(phoneLink(null), null);
});

test("checkDiner: name required (trimmed, 60 max), phone must be valid", () => {
  assert.deepEqual(checkDiner({ name: "  Ravi   Kumar ", phone: "09876543210" }), { ok: true, name: "Ravi Kumar", phone: "+919876543210" });
  assert.equal(checkDiner({ name: "   ", phone: "9876543210" }).ok, false);
  assert.equal(checkDiner({ phone: "9876543210" }).ok, false);
  assert.equal(checkDiner({ name: "a".repeat(60), phone: "9876543210" }).ok, true);
  const long = checkDiner({ name: "a".repeat(61), phone: "9876543210" });
  assert.equal(!long.ok && long.field, "name");
  const bad = checkDiner({ name: "Ravi", phone: "12345" });
  assert.equal(!bad.ok && bad.error, BAD_PHONE);
});

// A fake table and a fake store: the real placeOrder runs, nothing touches a database.
const CTX = {
  table: { id: "tbl1", name: "T4" },
  location: { id: "loc1", posLinkKeyHash: null },
  business: { id: "biz1", tableOrderEnabled: true, country: "IN" },
} as unknown as TableContext;

function fakeStore() {
  const saved: Record<string, unknown>[] = [];
  const optIns: { phone: string; name: string }[] = [];
  const store: OrderStore = {
    menuItems: async (_loc, ids) => MENU.filter((m) => ids.includes(m.id)),
    optIn: async (_ctx, phone, name) => { optIns.push({ phone, name }); return "cust1"; },
    create: async (businessId, data) => {
      saved.push({ businessId, ...data });
      return { ...data, id: "ord1", no: saved.length, businessId, status: "NEW", createdAt: new Date(), cancelReason: null } as unknown as TableOrder;
    },
  };
  return { store, saved, optIns };
}

function post(body: unknown, store: OrderStore) {
  const handler = makeOrderPost({ tableByToken: async () => CTX, allow: async () => true, placeOrder: (c, i) => placeOrder(c, i, store) });
  const req = new NextRequest("http://localhost/api/table/abcd2345ef/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return handler(req, { params: Promise.resolve({ token: "abcd2345ef" }) });
}

const CART = [{ itemId: "pt", qty: 1 }];

test("POST order without name, without phone or with a wrong phone → 400, nothing saved", async () => {
  const { store, saved } = fakeStore();
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ cart: CART, phone: "9876543210" }, /naam/i],
    [{ cart: CART, name: "   ", phone: "9876543210" }, /naam/i],
    [{ cart: CART, name: "x".repeat(61), phone: "9876543210" }, /60/],
    [{ cart: CART, name: "Ravi" }, /Sahi mobile number/],
    [{ cart: CART, name: "Ravi", phone: "" }, /Sahi mobile number/],
    [{ cart: CART, name: "Ravi", phone: "12345" }, /Sahi mobile number/],
    [{ cart: CART, name: "Ravi", phone: "5876543210" }, /Sahi mobile number/],
  ];
  for (const [body, msg] of cases) {
    const r = await post(body, store);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match((await r.json()).error, msg);
  }
  assert.equal(saved.length, 0);
});

test("POST order with name + phone → 201, phone saved as +91XXXXXXXXXX; number alone is not offers consent", async () => {
  const { store, saved, optIns } = fakeStore();
  const r = await post({ cart: CART, name: "  Ravi Kumar ", phone: "+91 98765-43210" }, store);
  assert.equal(r.status, 201);
  const d = await r.json();
  assert.equal(d.order.no, 1);
  assert.equal(saved[0].customerName, "Ravi Kumar");
  assert.equal(saved[0].customerPhone, "+919876543210");
  assert.equal(saved[0].customerId, null);
  assert.equal(optIns.length, 0);

  const r2 = await post({ cart: CART, name: "Ravi", phone: "09876543210", offersOptIn: true }, store);
  assert.equal(r2.status, 201);
  assert.equal(saved[1].customerPhone, "+919876543210");
  assert.equal(saved[1].customerId, "cust1");
  assert.deepEqual(optIns, [{ phone: "919876543210", name: "Ravi" }]); // Regulars customers keep digits, like every other source
});
