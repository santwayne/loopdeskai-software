import { NextResponse } from "next/server";
import type { ZodSchema } from "zod";
import { getCurrentMember } from "@/lib/session";
import { tableOrderingAllowed } from "@/lib/table-order/service";

/** Staff routes: signed-in owner or manager of a business with the Table QR add-on. */
export async function tableStaff(opts: { ownerOnly?: boolean } = {}) {
  const member = await getCurrentMember();
  if (!member) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) } as const;
  if (!tableOrderingAllowed(member.business)) {
    return { error: NextResponse.json({ error: "Table QR ordering isn't switched on for this account." }, { status: 403 }) } as const;
  }
  if (opts.ownerOnly && !member.isOwner) return { error: NextResponse.json({ error: "Only the owner can do this." }, { status: 403 }) } as const;
  return { member } as const;
}

export async function parseBody<T>(req: Request, schema: ZodSchema<T>): Promise<{ data: T } | { error: NextResponse }> {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return { error: NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the form." }, { status: 400 }) };
  return { data: parsed.data };
}

export const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
