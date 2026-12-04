import type { DeliveryStatus } from "@/lib/delivery/rules";
import { obj, splitIndianPhone, str, TIMEOUT_MS, type BookRequest, type DeliveryProvider, type Party, type ProviderConfig, type RiderUpdate } from "@/lib/delivery/providers/types";

/**
 * Porter (porter.in) — same-city 2-wheeler delivery, "Porter API Contract" 1.0.
 *
 *   Live  https://pfe-apigw.porter.in        Test (UAT)  https://pfe-apigw-uat.porter.in
 *   Header  x-api-key: <the restaurant's Porter API key>
 *   POST /v1/get_quote             fare (paise, "minor_amount") + ETA per vehicle
 *   POST /v1/orders/create         books; returns order_id (Porter's CRN)
 *   GET  /v1/orders/<order_id>     status + rider (max 1 call per order per minute)
 *   POST /v1/orders/<order_id>/cancel
 *   Webhook  order_accepted | order_start_trip | order_end_job | order_reopen | order_cancel
 *
 * The exact field names below follow the contract as we know it; check them on
 * UAT with the restaurant's test key before going live (docs/DELIVERY.md).
 * Only 2-wheeler bookings are possible through the API, which suits food.
 */

export function porterBase(testMode: boolean) {
  return testMode ? "https://pfe-apigw-uat.porter.in" : "https://pfe-apigw.porter.in";
}

const coord = (n: number) => Number(n.toFixed(6));

function address(p: Party) {
  const { cc, number } = splitIndianPhone(p.phone);
  return {
    apartment_address: "",
    street_address1: p.address.slice(0, 200),
    street_address2: "",
    landmark: "",
    city: p.city ?? "",
    state: p.state ?? "",
    pincode: p.pincode ?? "",
    country: "India",
    lat: coord(p.lat),
    lng: coord(p.lng),
    contact_details: { name: p.name.slice(0, 60) || "Customer", phone_number: `${cc}${number}` },
  };
}

export function porterQuoteBody(pickup: Party, drop: Party, accountPhone: string) {
  const { cc, number } = splitIndianPhone(accountPhone);
  return {
    pickup_details: { lat: coord(pickup.lat), lng: coord(pickup.lng) },
    drop_details: { lat: coord(drop.lat), lng: coord(drop.lng) },
    customer: { name: pickup.name.slice(0, 60), mobile: { country_code: cc, number } },
  };
}

export function porterCreateBody(req: BookRequest) {
  const lines = [`Order #${req.orderNo}: ${req.items}`, req.notes ? `Note: ${req.notes}` : "", "PREPAID — do not collect cash."].filter(Boolean).join(" | ");
  return {
    // Porter wants a short id without dashes.
    request_id: req.requestId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 32),
    delivery_instructions: { instructions_list: [{ type: "text", description: lines.slice(0, 500) }] },
    pickup_details: { address: address(req.pickup) },
    drop_details: { address: address(req.drop) },
    additional_comments: lines.slice(0, 500),
  };
}

/** The 2-wheeler fare (paise) and ETA from a get_quote reply. */
export function parsePorterQuote(data: unknown): { feePaise: number; etaMinutes: number | null; vehicle: string } | null {
  const vehicles = Array.isArray(obj(data).vehicles) ? (obj(data).vehicles as unknown[]) : [];
  const v = vehicles.map(obj).find((x) => /2\s*wheeler|two\s*wheeler|bike/i.test(str(x.type))) ?? vehicles.map(obj)[0];
  if (!v) return null;
  const fare = Number(obj(v.fare).minor_amount);
  if (!Number.isFinite(fare) || fare <= 0) return null;
  const eta = obj(v.eta);
  const etaVal = Number(eta.value);
  const etaMinutes = Number.isFinite(etaVal) ? Math.round(/sec/i.test(str(eta.unit)) ? etaVal / 60 : /hour/i.test(str(eta.unit)) ? etaVal * 60 : etaVal) : null;
  return { feePaise: Math.round(fare), etaMinutes, vehicle: str(v.type) || "2 Wheeler" };
}

/** Porter's status / webhook event → ours. Porter cancelling the trip leaves the order for staff to re-book. */
export function porterStatus(s: string): { status: DeliveryStatus | null; note?: string } {
  switch (s.toLowerCase()) {
    case "open": case "order_reopen": case "reopened": return { status: "SEARCHING_RIDER" };
    case "accepted": case "order_accepted": return { status: "RIDER_ASSIGNED" };
    case "live": case "order_start_trip": return { status: "PICKED_UP" };
    case "ended": case "completed": case "order_end_job": return { status: "DELIVERED" };
    case "cancelled": case "order_cancel": return { status: "FAILED", note: "Porter cancelled the trip. Book again or cancel the order." };
    default: return { status: null };
  }
}

function riderFrom(data: Record<string, unknown>) {
  const p = obj(data.partner_info ?? obj(data.data).partner_info);
  const m = obj(p.mobile);
  const num = str(m.mobile_number || m.number || p.mobile || p.phone).replace(/\D/g, "");
  const cc = str(m.country_code).replace(/\D/g, "") || "91";
  return { riderName: str(p.name) || null, riderPhone: num ? (num.length === 10 ? cc + num : num) : null };
}

export function parsePorterUpdate(body: unknown): RiderUpdate | null {
  const b = obj(body);
  const d = obj(b.data);
  const id = str(b.order_id || d.order_id || b.crn);
  const event = str(b.event || b.status || d.status || b.event_type);
  if (!id || !event) return null;
  const { status, note } = porterStatus(event);
  return { providerOrderId: id, status, note: note ?? null, trackingUrl: str(b.tracking_url || d.tracking_url) || null, ...riderFrom(b) };
}

export function porterProvider(cfg: ProviderConfig): DeliveryProvider {
  const f = cfg.fetchImpl ?? fetch;
  const base = porterBase(cfg.testMode);
  async function call(method: "GET" | "POST", path: string, body?: unknown) {
    try {
      const res = await f(`${base}${path}`, {
        method,
        headers: { "x-api-key": cfg.apiKey ?? "", "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      return { ok: false, status: 0, data: { message: err instanceof Error ? err.message : String(err) } };
    }
  }
  const errText = (r: { status: number; data: unknown }) => {
    const d = obj(r.data);
    return str(d.message || obj(d.error).message || d.error || d.code) || (r.status ? `HTTP ${r.status}` : "No answer from Porter");
  };

  return {
    id: "PORTER",
    configured: () => !!cfg.apiKey && !!cfg.accountPhone,
    async quote({ pickup, drop }) {
      if (!cfg.apiKey || !cfg.accountPhone) return { ok: false, error: "Porter API key and account mobile are not set (Delivery → Settings)." };
      const r = await call("POST", "/v1/get_quote", porterQuoteBody(pickup, drop, cfg.accountPhone));
      if (!r.ok) return { ok: false, error: `Porter: ${errText(r)}` };
      const q = parsePorterQuote(r.data);
      return q ? { ok: true, ...q } : { ok: false, error: "Porter gave no 2-wheeler price for this address (not serviceable?)." };
    },
    async book(req) {
      if (!cfg.apiKey) return { ok: false, error: "Porter API key is not set." };
      const r = await call("POST", "/v1/orders/create", porterCreateBody(req));
      const d = obj(r.data);
      if (r.ok && str(d.order_id)) {
        const fare = Number(obj(d.estimated_fare_details).minor_amount);
        return { ok: true, providerOrderId: str(d.order_id), trackingUrl: str(d.tracking_url) || null, feePaise: Number.isFinite(fare) ? Math.round(fare) : null };
      }
      const uncertain = r.status === 0 || r.status >= 500 || /duplicate/i.test(JSON.stringify(d));
      return { ok: false, error: `Porter: ${errText(r)}`, uncertain };
    },
    async track(id) {
      const r = await call("GET", `/v1/orders/${encodeURIComponent(id)}`);
      if (!r.ok) return { ok: false, error: `Porter: ${errText(r)}` };
      const u = parsePorterUpdate({ ...obj(r.data), order_id: id });
      return u ? { ok: true, ...u } : { ok: true, providerOrderId: id, status: null };
    },
    async cancel(id) {
      const r = await call("POST", `/v1/orders/${encodeURIComponent(id)}/cancel`);
      return r.ok ? { ok: true } : { ok: false, error: `Porter: ${errText(r)}` };
    },
    parseWebhook: parsePorterUpdate,
  };
}
