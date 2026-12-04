import { obj, str, TIMEOUT_MS, type DeliveryProvider, type ProviderConfig } from "@/lib/delivery/providers/types";

/**
 * Shiprocket Quick (hyperlocal: Ola, Borzo, LoadShare… through one account).
 *
 * Sign-in works like the rest of Shiprocket: an API user (Settings → API →
 * Add New API User) logs in at https://apiv2.shiprocket.in/v1/external/auth/login
 * and gets a token. Shiprocket Quick's own quote / book / track endpoints are
 * given to API customers on request and are not public, so this adapter
 * signs in and then says plainly that booking isn't wired yet.
 *
 * TO FINISH (≈ half a day once the docs arrive): fill quote(), book(),
 * track(), cancel() and parseWebhook() from Shiprocket Quick's API document,
 * the same way providers/porter.ts does. Nothing else in Loopdesk changes.
 */

export const SHIPROCKET_LOGIN = "https://apiv2.shiprocket.in/v1/external/auth/login";
const PENDING = "Shiprocket Quick booking isn't connected yet — we're waiting for its API document. Use Porter or the test partner for now.";

export function shiprocketProvider(cfg: ProviderConfig): DeliveryProvider {
  const f = cfg.fetchImpl ?? fetch;
  /** Checks the API user's email + password; returns a token or an error. */
  async function login(): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
    if (!cfg.apiUser || !cfg.apiKey) return { ok: false, error: "Shiprocket API user email and password are not set (Delivery → Settings)." };
    try {
      const res = await f(SHIPROCKET_LOGIN, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: cfg.apiUser, password: cfg.apiKey }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const d = obj(await res.json().catch(() => ({})));
      return res.ok && str(d.token) ? { ok: true, token: str(d.token) } : { ok: false, error: `Shiprocket sign-in failed: ${str(d.message) || `HTTP ${res.status}`}` };
    } catch (err) {
      return { ok: false, error: `Shiprocket sign-in failed: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  return {
    id: "SHIPROCKET",
    configured: () => !!cfg.apiUser && !!cfg.apiKey,
    async quote() {
      const l = await login();
      return l.ok ? { ok: false, error: PENDING } : l;
    },
    async book() {
      return { ok: false, error: PENDING };
    },
    async track() {
      return { ok: false, error: PENDING };
    },
    async cancel() {
      return { ok: false, error: PENDING };
    },
    parseWebhook() {
      return null;
    },
  };
}
