import { createHash } from "node:crypto";
import { EncryptJWT, SignJWT, jwtDecrypt, jwtVerify } from "jose";

/**
 * Short-lived links for connecting Facebook + Instagram without the dashboard
 * (the owner gets one on WhatsApp: "facebook connect karo"), and the sealed
 * Facebook user token between Facebook Login and the "pick your Page" screen
 * (encrypted, so the token is never readable in the URL).
 */

const key = () => {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET env var is not set");
  return createHash("sha256").update(`loopdesk-social:${secret}`).digest();
};

export type ConnectClaim = { b: string; by: string; ret: "dashboard" | "whatsapp" };

/** "Connect Facebook" link / OAuth state: which business, who started it, where to go back to. */
export async function signConnect(c: ConnectClaim, minutes = 30): Promise<string> {
  return new SignJWT({ ...c, p: "meta-connect" }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(`${minutes}m`).sign(key());
}

export async function verifyConnect(token: string | null | undefined): Promise<ConnectClaim | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key());
    if (payload.p !== "meta-connect" || typeof payload.b !== "string" || typeof payload.by !== "string") return null;
    return { b: payload.b, by: payload.by, ret: payload.ret === "whatsapp" ? "whatsapp" : "dashboard" };
  } catch {
    return null;
  }
}

/** The long-lived Facebook user token, sealed for the Page picker (15 minutes). */
export async function sealUserToken(c: ConnectClaim, userToken: string): Promise<string> {
  return new EncryptJWT({ ...c, t: userToken }).setProtectedHeader({ alg: "dir", enc: "A256GCM" }).setIssuedAt().setExpirationTime("15m").encrypt(key());
}

export async function openUserToken(sealed: string | null | undefined): Promise<(ConnectClaim & { t: string }) | null> {
  if (!sealed) return null;
  try {
    const { payload } = await jwtDecrypt(sealed, key());
    if (typeof payload.t !== "string" || typeof payload.b !== "string") return null;
    return { b: payload.b, by: String(payload.by ?? ""), ret: payload.ret === "whatsapp" ? "whatsapp" : "dashboard", t: payload.t };
  } catch {
    return null;
  }
}

export const connectPageUrl = (token: string, appUrl = process.env.APP_URL) => `${(appUrl ?? "").replace(/\/$/, "")}/connect/meta?t=${encodeURIComponent(token)}`;
