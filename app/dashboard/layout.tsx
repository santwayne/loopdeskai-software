import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentBusiness, getCurrentUser } from "@/lib/session";
import { DashboardNav } from "@/components/dashboard-nav";
import { businessTools, isRegularsPage } from "@/lib/hub/catalog-rules";
import { regularsPagesFor } from "@/lib/hub/catalog";
import { switcherItems } from "@/lib/hub/switcher";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) {
    // Not /login: a stale cookie would bounce back here from the middleware.
    redirect("/api/auth/clear-session");
  }

  const business = await getCurrentBusiness();
  if (!business) {
    // A super admin has no Business of their own — send them to their
    // actual home page instead of erroring on a missing business.
    redirect(user.role === "SUPER_ADMIN" ? "/admin" : "/api/auth/clear-session");
  }

  // Regulars is a tool, not part of every bundle: its pages here are only for
  // clients whose bundle includes it (step 1 of the split, Nov 2026).
  const regularsPages = await regularsPagesFor(business);
  if (!regularsPages && isRegularsPage((await headers()).get("x-pathname"))) redirect("/dashboard?hub=no-regulars");

  return (
    <div className="min-h-screen bg-gray-50">
      <DashboardNav
        businessName={business.name}
        isSuperAdmin={user.role === "SUPER_ADMIN"}
        isManager={business.ownerId !== user.id}
        regularsPages={regularsPages}
        delivery={business.deliveryAddon}
        tableOrders={business.tableOrderAddon}
        bundle={business.bundleStatus === "NONE" ? undefined : {
          calls: businessTools(business).includes("WAYNERING"),
          jobs: businessTools(business).includes("FIELD_SERVICE"),
          switcher: switcherItems(businessTools(business)),
        }}
      />
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {business.status === "SUSPENDED" && (
          <div className="mb-6 rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            This account has been suspended, so messages and follow-ups are off. Please contact support.
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
