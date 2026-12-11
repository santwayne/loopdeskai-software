import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getCurrentMember } from "@/lib/session";
import { tableOrderingAllowed } from "@/lib/table-order/service";
import { TableOrdersBoard } from "@/components/table-orders-board";
import { TableMenuEditor } from "@/components/table-menu-editor";
import { TableTablesManager } from "@/components/table-tables-manager";
import { TablePosLink } from "@/components/table-pos-link";

export const dynamic = "force-dynamic";

const TABS = [
  { id: "orders", label: "Live orders" },
  { id: "menu", label: "Menu" },
  { id: "tables", label: "Tables & QR" },
  { id: "pos", label: "POS link", ownerOnly: true },
] as const;

/** Table QR ordering: diners order from the QR on their table; staff take it from here or from the Offline POS. */
export default async function TableOrdersPage({ searchParams: searchParamsPromise }: { searchParams: Promise<{ tab?: string; locationId?: string }> }) {
  const searchParams = await searchParamsPromise;
  const member = await getCurrentMember();
  if (!member) return null;
  const { business, isOwner } = member;

  if (!tableOrderingAllowed(business)) {
    return (
      <div className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">Table orders</h1>
        <p className="max-w-2xl rounded-card border border-gray-200 bg-white p-4 text-sm text-gray-700">
          With Table QR ordering, diners scan the QR on their table, see your menu and order from their phone. Orders come to this screen (or
          straight into our Offline POS with a KOT). It&apos;s an add-on — ask your Loopdesk account manager to switch it on.
        </p>
      </div>
    );
  }

  const tabs = TABS.filter((t) => !("ownerOnly" in t) || isOwner);
  const tab = tabs.find((t) => t.id === searchParams.tab)?.id ?? "orders";
  const locations = await prisma.location.findMany({
    where: { businessId: business.id, status: "ACTIVE" }, orderBy: { createdAt: "asc" },
    select: { id: true, name: true, posLinkKeyPrefix: true, posLinkSeenAt: true },
  });
  const outlets = locations.map((l) => ({ id: l.id, name: l.name, posLinked: !!l.posLinkKeyPrefix, posKeyPrefix: l.posLinkKeyPrefix, posSeenAt: l.posLinkSeenAt?.toISOString() ?? null }));
  const locationId = outlets.find((o) => o.id === searchParams.locationId)?.id ?? outlets[0]?.id;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Table orders</h1>
        <p className="mt-1 max-w-2xl text-sm text-gray-600">
          Diners scan the QR on their table, order from their phone and pay at the counter. New orders ring here.
        </p>
      </div>
      <nav className="flex flex-wrap gap-2" aria-label="Table orders">
        {tabs.map((t) => (
          <Link
            key={t.id}
            href={`/dashboard/table-orders?tab=${t.id}${locationId ? `&locationId=${locationId}` : ""}`}
            className={`rounded-full px-4 py-1.5 text-sm font-medium ${t.id === tab ? "bg-brand-700 text-white" : "border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {outlets.length > 1 && tab !== "orders" && (
        <form className="flex items-center gap-2 text-sm">
          <input type="hidden" name="tab" value={tab} />
          <label htmlFor="loc" className="text-gray-600">Outlet:</label>
          <select id="loc" name="locationId" defaultValue={locationId} className="rounded-input border border-control px-3 py-1.5">
            {outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
          <button className="rounded-full border border-control bg-white px-3 py-1.5 font-medium hover:bg-gray-50">Show</button>
        </form>
      )}
      {!locationId ? (
        <p className="text-sm text-gray-600">Add an outlet first (Outlets).</p>
      ) : tab === "orders" ? (
        <TableOrdersBoard />
      ) : tab === "menu" ? (
        <TableMenuEditor key={locationId} locationId={locationId} />
      ) : tab === "tables" ? (
        <TableTablesManager key={locationId} locationId={locationId} />
      ) : (
        <TablePosLink outlets={outlets} />
      )}
    </div>
  );
}
