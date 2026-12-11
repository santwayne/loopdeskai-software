import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentMember } from "@/lib/session";
import { MetaError, readPage } from "@/lib/social/meta";
import { saveMetaPage } from "@/lib/social/save";

const schema = z.object({ pageId: z.string().trim().regex(/^\d{5,25}$/, "Page ID is digits only"), token: z.string().trim().min(20).max(1000) });

/**
 * POST /api/social/meta/manual — team setup without Facebook Login: a Page id
 * and a Page token (or a system-user token from Business Manager). Checked
 * with Facebook before it's saved. Owner only.
 */
export async function POST(req: NextRequest) {
  const member = await getCurrentMember();
  if (!member?.isOwner) return NextResponse.json({ error: "Only the owner can do this." }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the form." }, { status: 400 });
  try {
    const page = await readPage(parsed.data.pageId, parsed.data.token);
    await saveMetaPage(member.business.id, page, `user:${member.user.id}`);
    return NextResponse.json({ ok: true, page: page.name, instagram: page.igUsername });
  } catch (err) {
    return NextResponse.json({ error: err instanceof MetaError ? `Facebook says: ${err.message}` : "Couldn't check that token." }, { status: 400 });
  }
}
