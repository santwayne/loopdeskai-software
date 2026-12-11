import QRCode from "qrcode";
import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { getCurrentMember } from "@/lib/session";
import { outletFor, tableOrderingAllowed } from "@/lib/table-order/service";
import { PrintButton } from "@/components/print-button";

export const dynamic = "force-dynamic";

/** The address diners' phones open: the same host the staff use (Loopdesk or Regulars portal). */
async function baseUrl() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? (/^(localhost|127\.)/.test(host) ? "http" : "https");
  return host ? `${proto}://${host}` : (process.env.APP_URL ?? "").replace(/\/$/, "");
}

/** Printable sheet: one QR card per table (cut and put in a stand). */
export default async function TableQrSheet({ searchParams: searchParamsPromise }: { searchParams: Promise<{ locationId?: string; tableId?: string }> }) {
  const searchParams = await searchParamsPromise;
  const member = await getCurrentMember();
  if (!member || !tableOrderingAllowed(member.business)) return null;
  const outlet = await outletFor(member.business, searchParams.locationId);
  if (!outlet) return <p className="text-sm text-gray-600">Outlet not found.</p>;
  const tables = await prisma.diningTable.findMany({
    where: { locationId: outlet.id, active: true, ...(searchParams.tableId ? { id: searchParams.tableId } : {}) },
    orderBy: { createdAt: "asc" },
  });
  const base = await baseUrl();
  const cards = await Promise.all(tables.map(async (t) => {
    const url = `${base}/t/${t.token}`;
    return { t, url, svg: await QRCode.toString(url, { type: "svg", margin: 1, width: 220, errorCorrectionLevel: "M" }) };
  }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Table QR codes · {outlet.name}</h1>
          <p className="mt-1 max-w-2xl text-sm text-gray-600">Print, cut and put one on each table. Each QR only works for its own table.</p>
        </div>
        <PrintButton />
      </div>
      {cards.length === 0 && <p className="text-sm text-gray-600">No tables yet. Add them in Table orders → Tables &amp; QR.</p>}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 print:grid-cols-3">
        {cards.map(({ t, url, svg }) => (
          <div key={t.id} className="break-inside-avoid rounded-card border-2 border-gray-300 bg-white p-4 text-center">
            <p className="font-bold">{member.business.name}</p>
            <div className="mx-auto my-2 w-48" dangerouslySetInnerHTML={{ __html: svg }} />
            <p className="text-lg font-bold">Table {t.name}</p>
            <p className="text-sm font-medium">Scan to see the menu &amp; order</p>
            <p className="mt-1 text-xs text-gray-500">Pay at the counter</p>
            <a href={url} className="mt-1 block break-all text-[10px] text-gray-400 print:hidden">{url}</a>
          </div>
        ))}
      </div>
    </div>
  );
}
