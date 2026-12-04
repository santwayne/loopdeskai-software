import { test } from "node:test";
import assert from "node:assert/strict";
import { TOOLS, TOOL_META } from "../lib/hub/plans";
import { AUDIENCE } from "../lib/hub/tokens";
import { PATH } from "../lib/hub/provision";
import { BUILT_IN_PRODUCTS, toolsFromProducts } from "../lib/hub/catalog-rules";
import { switcherItems } from "../lib/hub/switcher";
import { OWNER_ONLY_TOOLS, WA_TOOLS, contactTools, ownerSendCheck } from "../lib/hub/tool-whatsapp";
import { TOOL_TEMPLATE_DEFS } from "../lib/hub/tool-templates";
import { lintBody } from "../lib/whatsapp-templates";

// Must match Wayneesolutions/3d-ar-vr ar-showroom-backend: aud "ar-showroom",
// POST /api/hub/provision, /sso -> /admin, iss "ar-showroom" for whatsapp-send.
test("AR Showroom is a Loopdesk tool like the others", () => {
  assert.ok(TOOLS.includes("AR_SHOWROOM"));
  assert.equal(AUDIENCE.AR_SHOWROOM, "ar-showroom");
  assert.equal(PATH.AR_SHOWROOM, "/api/hub/provision");
  assert.equal(TOOL_META.AR_SHOWROOM.secretEnv, "HUB_SECRET_AR_SHOWROOM");
  assert.equal(TOOL_META.AR_SHOWROOM.apiEnv, "AR_SHOWROOM_API_URL");
  assert.equal(TOOL_META.AR_SHOWROOM.appEnv, "AR_SHOWROOM_APP_URL");
  // The AR panel only accepts next pages under /admin.
  for (const page of Object.values(TOOL_META.AR_SHOWROOM.pages ?? {})) assert.match(page, /^\/admin(\/|$)/);
  const p = BUILT_IN_PRODUCTS.find((x) => x.key === "ar-showroom");
  assert.equal(p?.connect, "AUTO"); assert.equal(p?.hubTool, "AR_SHOWROOM");
  assert.deepEqual(toolsFromProducts([{ connect: "AUTO", hubTool: "AR_SHOWROOM" }, { connect: "AUTO", hubTool: "WAYNERING" }]), ["WAYNERING", "AR_SHOWROOM"]);
  const item = switcherItems(["AR_SHOWROOM"]).find((i) => i.id === "ar-showroom");
  assert.equal(item?.enabled, true); assert.equal(item?.href, "/api/hub/open/ar-showroom");
  assert.equal(switcherItems([]).find((i) => i.id === "ar-showroom")?.enabled, false);
});

test("AR Showroom sends WhatsApp to the owner only (new-lead alerts)", () => {
  assert.equal(WA_TOOLS["ar-showroom"], "AR_SHOWROOM");
  assert.ok(OWNER_ONLY_TOOLS.includes("AR_SHOWROOM"));
  assert.deepEqual(contactTools(["AR_SHOWROOM", "LOYVEXA"]), ["LOYVEXA"]);
  const now = new Date("2026-12-04T10:00:00Z");
  assert.equal(ownerSendCheck({ to: "919000011111", ownerDigits: ["919000022222"], kind: "template", lastInboundAt: null, now })?.code, "NOT_OWNER");
  assert.equal(ownerSendCheck({ to: "919000022222", ownerDigits: ["919000022222"], kind: "text", lastInboundAt: null, now })?.code, "OUTSIDE_WINDOW");
  assert.equal(ownerSendCheck({ to: "919000022222", ownerDigits: ["919000022222"], kind: "template", lastInboundAt: null, now }), null);
  const t = TOOL_TEMPLATE_DEFS.find((d) => d.name === "loopdesk_ar_lead");
  assert.equal(t?.tool, "AR_SHOWROOM");
  assert.deepEqual(lintBody(t!.bodies.en!, 1), []);
});
