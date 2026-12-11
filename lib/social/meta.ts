/**
 * Facebook Page + Instagram publishing through Meta's Graph API (Dec 2026).
 *
 * Connecting: Facebook Login (OAuth) with the Loopdesk Meta app → long-lived
 * user token → the Pages the person manages, each with its Page token (which
 * does not expire when it comes from a long-lived user token) and its linked
 * Instagram professional account. Our team can instead paste a Page id + a
 * Page / system-user token (Admin, or Connections → "Team setup").
 *
 * Publishing:
 *   Facebook   POST /{page}/photos {url, message}       · POST /{page}/videos {file_url, description}
 *   Instagram  POST /{ig}/media {image_url | media_type=REELS + video_url, caption} → wait FINISHED → POST /{ig}/media_publish
 *
 * Permissions the Meta app needs (App Review): pages_show_list,
 * pages_read_engagement, pages_manage_posts, instagram_basic,
 * instagram_content_publish, business_management.
 */

const GRAPH_VERSION = () => process.env.META_GRAPH_VERSION || process.env.WHATSAPP_GRAPH_VERSION || "v21.0";
export const graphBase = () => `https://graph.facebook.com/${GRAPH_VERSION()}`;
export const metaAppId = () => process.env.META_APP_ID || process.env.WHATSAPP_APP_ID || "";
const metaAppSecret = () => process.env.META_APP_SECRET || process.env.WHATSAPP_APP_SECRET || "";
/** Facebook Login is possible on this server (app id + secret + a public APP_URL). */
export const metaLoginConfigured = () => !!(metaAppId() && metaAppSecret() && /^https:\/\//.test(process.env.APP_URL ?? ""));

export const META_SCOPES = ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "instagram_basic", "instagram_content_publish", "business_management"];

export const metaRedirectUri = (appUrl = process.env.APP_URL) => `${(appUrl ?? "").replace(/\/$/, "")}/api/social/meta/callback`;

/** The Facebook Login page. `state` is our signed token (who is connecting). */
export function metaLoginUrl(state: string, appUrl = process.env.APP_URL) {
  const q = new URLSearchParams({ client_id: metaAppId(), redirect_uri: metaRedirectUri(appUrl), state, ...(process.env.META_LOGIN_CONFIG_ID ? { config_id: process.env.META_LOGIN_CONFIG_ID } : { scope: META_SCOPES.join(",") }), response_type: "code" });
  return `https://www.facebook.com/${GRAPH_VERSION()}/dialog/oauth?${q.toString()}`;
}

export class MetaError extends Error {
  constructor(message: string, public code: number | null = null, public subcode: number | null = null) { super(message); }
  /** Token expired / revoked / missing permission: the owner must reconnect. */
  get needsReconnect() { return this.code === 190 || this.code === 10 || this.code === 200 || (this.code != null && this.code >= 200 && this.code < 300); }
}

type GraphError = { error?: { message?: string; code?: number; error_subcode?: number; error_user_msg?: string } };

async function graph<T>(method: "GET" | "POST", path: string, params: Record<string, string | number | boolean | null | undefined>, timeoutMs = 30000): Promise<T> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v != null && v !== "") q.set(k, String(v));
  const url = `${graphBase()}/${path.replace(/^\//, "")}`;
  const res = await fetch(method === "GET" ? `${url}?${q}` : url, {
    method,
    headers: method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : undefined,
    body: method === "POST" ? q.toString() : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = (await res.json().catch(() => ({}))) as T & GraphError;
  if (!res.ok || data.error) {
    const e = data.error ?? {};
    throw new MetaError(e.error_user_msg || e.message || `Facebook HTTP ${res.status}`, e.code ?? null, e.error_subcode ?? null);
  }
  return data;
}

// ── Connecting ────────────────────────────────────────────────────────────

export type MetaPage = { id: string; name: string; token: string; igUserId: string | null; igUsername: string | null };

/** OAuth code → long-lived user token. */
export async function exchangeCode(code: string, appUrl = process.env.APP_URL): Promise<string> {
  const short = await graph<{ access_token: string }>("GET", "oauth/access_token", { client_id: metaAppId(), client_secret: metaAppSecret(), redirect_uri: metaRedirectUri(appUrl), code });
  const long = await graph<{ access_token: string }>("GET", "oauth/access_token", { grant_type: "fb_exchange_token", client_id: metaAppId(), client_secret: metaAppSecret(), fb_exchange_token: short.access_token });
  return long.access_token;
}

/** The Pages this person manages, with Page tokens and linked Instagram accounts. */
export async function listPages(userToken: string): Promise<MetaPage[]> {
  const r = await graph<{ data?: Array<{ id: string; name: string; access_token: string; instagram_business_account?: { id: string; username?: string } }> }>(
    "GET", "me/accounts", { fields: "id,name,access_token,instagram_business_account{id,username}", limit: 100, access_token: userToken });
  return (r.data ?? []).map((p) => ({ id: p.id, name: p.name, token: p.access_token, igUserId: p.instagram_business_account?.id ?? null, igUsername: p.instagram_business_account?.username ?? null }));
}

/** Team setup: a Page id + a token someone pasted. Checks it and finds the Page's Instagram. */
export async function readPage(pageId: string, token: string): Promise<MetaPage> {
  const p = await graph<{ id: string; name: string; access_token?: string; instagram_business_account?: { id: string; username?: string } }>(
    "GET", pageId, { fields: "id,name,access_token,instagram_business_account{id,username}", access_token: token });
  // A system-user / user token can read the Page's own token; a Page token is already the one.
  return { id: p.id, name: p.name, token: p.access_token || token, igUserId: p.instagram_business_account?.id ?? null, igUsername: p.instagram_business_account?.username ?? null };
}

// ── Publishing ────────────────────────────────────────────────────────────

export type Published = { id: string; url: string | null };
export type MediaRef = { kind: "IMAGE" | "VIDEO"; url: string };

export async function publishFacebook(page: { id: string; token: string }, media: MediaRef | null, caption: string): Promise<Published> {
  if (media?.kind === "VIDEO") {
    const r = await graph<{ id: string }>("POST", `${page.id}/videos`, { file_url: media.url, description: caption, access_token: page.token }, 120000);
    return { id: r.id, url: `https://www.facebook.com/${page.id}/videos/${r.id}` };
  }
  if (media?.kind === "IMAGE") {
    const r = await graph<{ id: string; post_id?: string }>("POST", `${page.id}/photos`, { url: media.url, message: caption, access_token: page.token }, 60000);
    return { id: r.post_id ?? r.id, url: `https://www.facebook.com/${r.post_id ?? r.id}` };
  }
  const r = await graph<{ id: string }>("POST", `${page.id}/feed`, { message: caption, access_token: page.token });
  return { id: r.id, url: `https://www.facebook.com/${r.id}` };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Instagram: make a container, wait until Instagram has fetched and processed
 * the file (a Reel takes up to a few minutes), then publish it.
 */
export async function publishInstagram(ig: { id: string; token: string }, media: MediaRef, caption: string, opts: { pollMs?: number; maxWaitMs?: number } = {}): Promise<Published> {
  const params = media.kind === "VIDEO"
    ? { media_type: "REELS", video_url: media.url, caption, share_to_feed: true, access_token: ig.token }
    : { image_url: media.url, caption, access_token: ig.token };
  const container = await graph<{ id: string }>("POST", `${ig.id}/media`, params, 60000);
  const pollMs = opts.pollMs ?? 5000;
  const until = Date.now() + (opts.maxWaitMs ?? (media.kind === "VIDEO" ? 8 * 60 * 1000 : 60 * 1000));
  for (;;) {
    const s = await graph<{ status_code?: string; status?: string }>("GET", container.id, { fields: "status_code,status", access_token: ig.token });
    if (s.status_code === "FINISHED" || s.status_code === "PUBLISHED") break;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new MetaError(`Instagram couldn't use the ${media.kind === "VIDEO" ? "video" : "picture"} (${s.status || s.status_code})`);
    if (Date.now() > until) throw new MetaError("Instagram is still processing the video; try Publish again in a few minutes");
    await sleep(pollMs);
  }
  const done = await graph<{ id: string }>("POST", `${ig.id}/media_publish`, { creation_id: container.id, access_token: ig.token }, 60000);
  const link = await graph<{ permalink?: string }>("GET", done.id, { fields: "permalink", access_token: ig.token }).catch(() => ({ permalink: undefined }));
  return { id: done.id, url: link.permalink ?? null };
}
