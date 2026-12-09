import { getOwnerBusinessOrRedirect } from "@/lib/session";
import { formatDate } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { BundleCheckout } from "@/components/bundle-checkout";
import { RENEWAL_REMINDER_WINDOW_DAYS } from "@/lib/billing";
import { BUNDLE_PLANS, GRACE_DAYS, currencyFor, isBundlePlan } from "@/lib/hub/plans";
import { ONLINE_PAYMENTS, bundlePlan, customerPlans, planLabel, showPlanPicker, type CustomerPlan } from "@/lib/hub/customer-plans";
import { PlanRequest } from "@/components/plan-request";
import type { Business } from "@prisma/client";

export const dynamic = "force-dynamic";

export default async function BillingPage() {
  const business = await getOwnerBusinessOrRedirect();
  if (!business) return null;
  // Plans are activated by our team; no online payment (NEXT_PUBLIC_ONLINE_PAYMENTS=true brings Razorpay back).
  if (!ONLINE_PAYMENTS) return <ManualBilling business={business} />;

  // ── Custom bundle (Admin → Products & Bundles): billed by our team ──────
  if (business.customBundleId && business.bundleStatus !== "NONE") {
    const [bundle, payments] = await Promise.all([
      prisma.bundle.findUnique({ where: { id: business.customBundleId }, select: { name: true, priceInr: true, priceCad: true, interval: true } }),
      prisma.payment.findMany({ where: { businessId: business.id, kind: "BUNDLE" }, orderBy: { createdAt: "desc" }, take: 12 }),
    ]);
    const until = business.bundlePaidUntil;
    const days = until ? Math.ceil((until.getTime() - Date.now()) / 86400000) : null;
    const price = bundle ? (business.country === "IN" ? bundle.priceInr : bundle.priceCad) : null;
    const per = bundle?.interval === "YEARLY" ? "year" : "month";
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
          <p className="text-sm text-gray-500">
            {business.bundleStatus === "ACTIVE" && until && `${bundle?.name ?? "Your bundle"} is paid until ${formatDate(until, business.country)}.`}
            {business.bundleStatus === "LAPSED" && "Your bundle has ended and your tools are paused. Nothing has been deleted."}
            {business.bundleStatus === "PENDING_PAYMENT" && `${bundle?.name ?? "Your bundle"} starts as soon as it's paid.`}
          </p>
        </div>
        <div className="rounded-card border border-gray-200 bg-white p-5 text-sm">
          <p className="font-medium">{bundle?.name ?? "Your bundle"}</p>
          {price != null && <p className="text-gray-600">{business.country === "IN" ? `₹${price.toLocaleString("en-IN")}` : `C$${price}`} / {per}</p>}
          <p className="mt-2 text-gray-600">This bundle is billed by Wayne E Solutions directly. To renew or change it, message your account manager.</p>
          {business.bundleStatus === "ACTIVE" && days !== null && days <= RENEWAL_REMINDER_WINDOW_DAYS && (
            <p className="mt-2 text-amber-700">{days <= 0 ? `It ended ${-days} day(s) ago — tools pause ${GRACE_DAYS} days after the end date.` : `It ends in ${days} day(s).`}</p>
          )}
        </div>
        {payments.length > 0 && (
          <div className="overflow-x-auto rounded-card border border-gray-200 bg-white">
            <table className="w-full min-w-[480px] text-sm">
              <thead className="bg-gray-50 text-left text-gray-500"><tr><th className="px-4 py-2 font-medium">Date</th><th className="px-4 py-2 font-medium">Amount</th><th className="px-4 py-2 font-medium">Status</th></tr></thead>
              <tbody>{payments.map((p) => (
                <tr key={p.id} className="border-t border-gray-100">
                  <td className="px-4 py-2">{formatDate(p.paidAt ?? p.createdAt, business.country)}</td>
                  <td className="px-4 py-2">{(p.amountInPaise / 100).toLocaleString("en-CA", { style: "currency", currency: p.currency })}</td>
                  <td className="px-4 py-2">{p.status === "PAID" ? "Paid" : p.status === "FAILED" ? "Failed" : "Not completed"}</td>
                </tr>))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  // ── Bundle A: one bill for every tool ──────────────────────────────────
  if (isBundlePlan(business.frontDeskPlan) && business.bundleStatus !== "NONE") {
    const payments = await prisma.payment.findMany({ where: { businessId: business.id, kind: "BUNDLE" }, orderBy: { createdAt: "desc" }, take: 12 });
    const until = business.bundlePaidUntil;
    const days = until ? Math.ceil((until.getTime() - Date.now()) / 86400000) : null;
    const plan = BUNDLE_PLANS[business.frontDeskPlan];
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
          <p className="text-sm text-gray-500">
            {business.bundleStatus === "PENDING_PAYMENT" && `One payment sets up everything in ${plan.name}: your AI receptionist, follow-ups${plan.tools.length > 1 ? ", CRM and Google profile" : ""}.`}
            {business.bundleStatus === "ACTIVE" && until && `${plan.name} is paid until ${formatDate(until, business.country)}.`}
            {business.bundleStatus === "LAPSED" && "Your plan has ended and your tools are paused. Nothing has been deleted — pay to switch everything back on."}
          </p>
        </div>
        {business.bundleStatus === "ACTIVE" && days !== null && days <= RENEWAL_REMINDER_WINDOW_DAYS && (
          <div className="rounded-card border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            {days <= 0 ? `Your plan ended ${-days} day(s) ago. Tools stay on for ${GRACE_DAYS} days after the end date, then pause.` : (business.autopayStatus === "ON" ? `Your plan renews automatically in ${days} day(s).` : `Your plan ends in ${days} day(s). Turn on automatic payment or pay below to keep it running.`)}
          </div>
        )}
        {business.autopayStatus === "FAILED" && (
          <div role="alert" className="rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            We couldn&apos;t charge your card. Turn automatic payment off and on again with a working card, or pay once below, to keep your tools running.
          </div>
        )}
        <BundleCheckout currentPlan={business.frontDeskPlan} status={business.bundleStatus} currency={currencyFor(business.country)} autopay={business.autopayStatus} autopayPlan={business.autopayPlan} paidUntil={until ? formatDate(until, business.country) : null} />
        {payments.length > 0 && (
          <div className="overflow-x-auto rounded-card border border-gray-200 bg-white">
            <table className="w-full min-w-[480px] text-sm">
              <thead className="bg-gray-50 text-left text-gray-500"><tr><th className="px-4 py-2 font-medium">Date</th><th className="px-4 py-2 font-medium">Plan</th><th className="px-4 py-2 font-medium">Amount</th><th className="px-4 py-2 font-medium">Status</th></tr></thead>
              <tbody>{payments.map((p) => (
                <tr key={p.id} className="border-t border-gray-100">
                  <td className="px-4 py-2">{formatDate(p.paidAt ?? p.createdAt, business.country)}</td>
                  <td className="px-4 py-2">{isBundlePlan(p.plan) ? BUNDLE_PLANS[p.plan].name : p.plan}</td>
                  <td className="px-4 py-2">{(p.amountInPaise / 100).toLocaleString("en-CA", { style: "currency", currency: p.currency })}</td>
                  <td className="px-4 py-2">{p.status === "PAID" ? "Paid" : p.status === "FAILED" ? "Failed" : "Not completed"}</td>
                </tr>))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-gray-500">Automatic payment charges your card each month until you turn it off here. Turning it off stops future charges, and your plan runs to the end of what you&apos;ve paid for.</p>
      </div>
    );
  }

  // A client without a bundle (e.g. added by hand): our team sets one up.
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
      <div className="rounded-card border border-gray-200 bg-white p-5 text-sm text-gray-600">
        No plan is set up for this account yet. Message your account manager to choose a bundle.
      </div>
    </div>
  );
}

/** Billing without online payment: the client's own plan and its dates; our team activates and changes plans. */
async function ManualBilling({ business }: { business: Business }) {
  const picker = showPlanPicker(business);
  const [bundles, payments, custom] = await Promise.all([
    // The full list only for an account with no plan yet (Dogra bug 2).
    picker
      ? prisma.bundle.findMany({
          where: { active: true, showToCustomers: true }, orderBy: { name: "asc" },
          include: { items: { include: { product: { select: { name: true, description: true, connect: true, active: true, sortOrder: true } } } } },
        })
      : Promise.resolve([]),
    prisma.payment.findMany({ where: { businessId: business.id, kind: "BUNDLE", status: "PAID" }, orderBy: { createdAt: "desc" }, take: 12 }),
    business.customBundleId
      ? prisma.bundle.findUnique({
          where: { id: business.customBundleId },
          include: { items: { include: { product: { select: { name: true, description: true, connect: true, active: true, sortOrder: true } } } } },
        })
      : null,
  ]);
  const plans = customerPlans(bundles);
  // The client's own plan: their custom bundle (even if it isn't on the public list) or a built-in plan.
  const own: CustomerPlan | null = custom
    ? bundlePlan(custom)
    : isBundlePlan(business.frontDeskPlan)
      ? customerPlans([]).find((p) => p.key === business.frontDeskPlan) ?? null
      : null;
  const currency = currencyFor(business.country);
  const price = own?.price[currency] ?? null;
  const until = business.bundlePaidUntil;
  const days = until ? Math.ceil((until.getTime() - Date.now()) / 86400000) : null;
  const requested = picker ? planLabel(business.planRequest, plans) : null;
  const active = business.bundleStatus === "ACTIVE";
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
        <p className="text-sm text-gray-500">Your plan is activated by our team. No card or online payment is needed here.</p>
      </div>
      <div className="rounded-card border border-gray-200 bg-white p-5 text-sm">
        <p className="font-medium">{own?.name ?? "No plan yet"}</p>
        {price != null && <p className="text-gray-600">{currency === "INR" ? `₹${price.toLocaleString("en-IN")}` : `C$${price}`} / {own?.per ?? "month"}</p>}
        {active && until && <p className="text-gray-600">Active until {formatDate(until, business.country)}.</p>}
        {active && days !== null && days <= RENEWAL_REMINDER_WINDOW_DAYS && (
          <p className="mt-1 text-amber-700">{days <= 0 ? `It ended ${-days} day(s) ago — tools pause ${GRACE_DAYS} days after the end date.` : `It ends in ${days} day(s). Our team will contact you to renew.`}</p>
        )}
        {business.bundleStatus === "PENDING_PAYMENT" && <p className="text-amber-700">Waiting for activation. Our team will call you, confirm the details and switch everything on.</p>}
        {business.bundleStatus === "LAPSED" && <p className="text-red-700">Your plan has ended and your tools are paused. Nothing has been deleted. Message your account manager and our team will reactivate it.</p>}
        {own && own.features.length > 0 && (
          <ul className="mt-3 list-disc space-y-0.5 pl-5 text-gray-600">{own.features.map((f) => <li key={f}>{f}</li>)}</ul>
        )}
        {own && <p className="mt-3 text-gray-500">To add a tool or change your plan, message your account manager.</p>}
        {requested && business.planRequestedAt && (
          <p className="mt-2 text-gray-600">You asked for <span className="font-medium">{requested}</span> on {formatDate(business.planRequestedAt, business.country)}. Our team will activate it.</p>
        )}
      </div>
      {picker && (
        <div>
          <h2 className="mb-2 text-lg font-semibold">Choose your plan</h2>
          <PlanRequest plans={plans} current={business.planRequest ?? "GROW"} currency={currency} label="Ask our team to activate this plan" />
        </div>
      )}
      {payments.length > 0 && (
        <div className="overflow-x-auto rounded-card border border-gray-200 bg-white">
          <table className="w-full min-w-[480px] text-sm">
            <thead className="bg-gray-50 text-left text-gray-500"><tr><th className="px-4 py-2 font-medium">Date</th><th className="px-4 py-2 font-medium">Plan</th><th className="px-4 py-2 font-medium">Amount</th></tr></thead>
            <tbody>{payments.map((p) => (
              <tr key={p.id} className="border-t border-gray-100">
                <td className="px-4 py-2">{formatDate(p.paidAt ?? p.createdAt, business.country)}</td>
                <td className="px-4 py-2">{isBundlePlan(p.plan) ? BUNDLE_PLANS[p.plan].name : p.plan.replace(/^CUSTOM:/, "")}</td>
                <td className="px-4 py-2">{(p.amountInPaise / 100).toLocaleString("en-CA", { style: "currency", currency: p.currency })}</td>
              </tr>))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
