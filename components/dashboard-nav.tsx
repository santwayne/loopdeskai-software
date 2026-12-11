"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BUNDLE_NAME } from "@/lib/brand";
import { AppHeader, type HeaderLink, type SwitcherItem } from "@/components/app-header";
import { isRegularsPage } from "@/lib/hub/catalog-rules";

const LINKS = [
  { href: "/dashboard", label: "Overview" },
  { href: "/dashboard/growth", label: "Growth AI", ownerOnly: true },
  { href: "/dashboard/customers", label: "Customers" },
  { href: "/dashboard/offers", label: "Offers" },
  { href: "/dashboard/posts", label: "Posts" },
  { href: "/dashboard/counter", label: "Counter" },
  { href: "/dashboard/delivery", label: "Delivery", delivery: true },
  { href: "/dashboard/table-orders", label: "Table orders", tableOrders: true },
  { href: "/dashboard/report", label: "Report", ownerOnly: true },
  { href: "/dashboard/reviews", label: "Reviews", ownerOnly: true },
  { href: "/dashboard/outlets", label: "Outlets", ownerOnly: true },
  { href: "/dashboard/inbox", label: "Inbox" },
  { href: "/dashboard/qr", label: "QR codes" },
  { href: "/dashboard/calling-scripts", label: "Calling scripts", ownerOnly: true },
  { href: "/dashboard/team", label: "Team", ownerOnly: true },
  { href: "/dashboard/billing", label: "Billing", ownerOnly: true },
  { href: "/dashboard/settings", label: "Settings", ownerOnly: true },
];

export function DashboardNav({
  businessName,
  isSuperAdmin,
  isManager = false,
  regularsPages = true,
  delivery = false,
  tableOrders = false,
  bundle,
}: {
  businessName: string;
  isSuperAdmin?: boolean;
  /** Managers see only the pages they work in (no billing, settings, team, Growth AI). */
  isManager?: boolean;
  /** False when the client's bundle doesn't include Regulars: its pages are hidden. */
  regularsPages?: boolean;
  /** Loopdesk Delivery add-on is on for this business. */
  delivery?: boolean;
  /** Table QR ordering add-on is on for this business. */
  tableOrders?: boolean;
  /** Bundle A: one menu for every tool; tools in other apps open with single sign-on. */
  bundle?: { calls: boolean; jobs: boolean; switcher: SwitcherItem[] };
}) {
  const pathname = usePathname();
  const links = (isManager ? LINKS.filter((l) => !l.ownerOnly) : LINKS)
    .filter((l) => regularsPages || !isRegularsPage(l.href))
    .filter((l) => !("delivery" in l) || delivery)
    .filter((l) => !("tableOrders" in l) || tableOrders)
    .map(({ href, label }) => ({ href, label }));

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    // Full page load: drops Next's client cache so the next account never sees this one's pages (bug B0).
    window.location.assign("/login");
  }

  const navLinks: HeaderLink[] = bundle
    ? links
        .filter((l) => l.href !== "/dashboard/calling-scripts")
        .map((l) => (l.href === "/dashboard" ? { ...l, label: "Home" } : l.href === "/dashboard/growth" ? { ...l, label: "Growth Manager" } : l))
    : links;
  if (bundle && !isManager) {
    if (bundle.calls) navLinks.push({ href: "/api/hub/open/wayneRing?page=calls", label: "Calls ↗", external: true });
    if (bundle.jobs) navLinks.push({ href: "/api/hub/open/field-service", label: "Jobs ↗", external: true });
  }

  return (
    <AppHeader
      wordmark={BUNDLE_NAME}
      homeHref="/dashboard"
      links={navLinks}
      activeHref={pathname}
      switcher={bundle && !isManager ? bundle.switcher : undefined}
      right={
        <>
          {isSuperAdmin && (
            <Link href="/admin" className="font-medium text-white hover:underline">
              Admin panel
            </Link>
          )}
          <span title={businessName} className="hidden max-w-[16rem] truncate font-medium text-white sm:block">{businessName}</span>
          <button onClick={logout} className="font-medium text-brand-200 hover:text-white">
            Log out
          </button>
        </>
      }
    />
  );
}
