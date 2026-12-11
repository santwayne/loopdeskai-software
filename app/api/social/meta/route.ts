import { NextResponse } from "next/server";
import { getCurrentMember } from "@/lib/session";
import { clearMetaPage } from "@/lib/social/save";

/** DELETE /api/social/meta — disconnect Facebook + Instagram (owner only). */
export async function DELETE() {
  const member = await getCurrentMember();
  if (!member?.isOwner) return NextResponse.json({ error: "Only the owner can disconnect." }, { status: 403 });
  await clearMetaPage(member.business.id, `user:${member.user.id}`);
  return NextResponse.json({ ok: true });
}
