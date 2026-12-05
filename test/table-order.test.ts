import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canMove, diffByPosId, dinerStatusText, hashPosLinkKey, isPosLinkKey, isTableToken, itemsLine, newPosLinkKey, newTableToken,
  parseTableNames, priceCart, MAX_QTY, type MenuItemForCart,
} from "../lib/table-order/rules";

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
