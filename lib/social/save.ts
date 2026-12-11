import { prisma } from "@/lib/prisma";
import { logEvent } from "@/lib/logger";
import type { MetaPage } from "@/lib/social/meta";

/** Keeps the chosen Facebook Page (and its Instagram) on the business. */
export async function saveMetaPage(businessId: string, page: MetaPage, by: string) {
  const b = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, select: { brandInstagram: true } });
  await prisma.business.update({
    where: { id: businessId },
    data: {
      fbPageId: page.id, fbPageName: page.name, fbPageToken: page.token, igUserId: page.igUserId, igUsername: page.igUsername,
      metaConnectedAt: new Date(), metaError: null,
      ...(!b.brandInstagram && page.igUsername ? { brandInstagram: page.igUsername } : {}),
    },
  });
  await logEvent({ businessId, source: "SOCIAL", level: "INFO", message: `Facebook Page connected: ${page.name}${page.igUsername ? ` + Instagram @${page.igUsername}` : " (no Instagram linked to this Page)"}`, meta: { by, pageId: page.id } });
}

export async function clearMetaPage(businessId: string, by: string) {
  await prisma.business.update({ where: { id: businessId }, data: { fbPageId: null, fbPageName: null, fbPageToken: null, igUserId: null, igUsername: null, metaConnectedAt: null, metaError: null } });
  await logEvent({ businessId, source: "SOCIAL", level: "INFO", message: "Facebook / Instagram disconnected", meta: { by } });
}
