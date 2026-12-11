import { prisma } from "@/lib/prisma";
import { BUNDLE_NAME } from "@/lib/brand";
import { listPages, metaLoginConfigured } from "@/lib/social/meta";
import { openUserToken, verifyConnect } from "@/lib/social/link-token";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  expired: "This link has expired. Ask for a new one: write \"connections\" on WhatsApp, or use the dashboard.",
  denied: "Facebook Login was cancelled or permission wasn't given. Try again and allow every permission (posting to the Page and Instagram).",
  "no-pages": "This Facebook account doesn't manage any Page. Log in with the account that is admin of the business's Facebook Page.",
  failed: "Facebook didn't connect. Try again in a minute; if it keeps failing, tell the Loopdesk team.",
};

/**
 * /connect/meta — connect Facebook + Instagram without logging in to the
 * dashboard: from the owner's WhatsApp link (?t=), the Page picker after
 * Facebook Login (?s=), and the result (?done=1 / ?error=).
 */
export default async function ConnectMetaPage({ searchParams: searchParamsPromise }: { searchParams: Promise<{ t?: string; s?: string; done?: string; error?: string }> }) {
  const searchParams = await searchParamsPromise;
  const card = (children: React.ReactNode) => (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-12">
      <div className="w-full max-w-md space-y-4 rounded-card border border-gray-200 bg-white p-6 shadow-sm">
        <p className="text-xs font-medium uppercase tracking-wide text-brand-700">{BUNDLE_NAME}</p>
        {children}
      </div>
    </main>
  );

  if (searchParams.done) {
    return card(<>
      <h1 className="text-xl font-semibold">Facebook + Instagram connected ✅</h1>
      <p className="text-sm text-gray-600">Approved posts will now go to your Facebook Page and Instagram too. You can close this page and go back to WhatsApp.</p>
    </>);
  }
  if (searchParams.error) {
    return card(<>
      <h1 className="text-xl font-semibold">Couldn&apos;t connect</h1>
      <p className="text-sm text-gray-600">{ERRORS[searchParams.error] ?? ERRORS.failed}</p>
    </>);
  }

  if (searchParams.s) {
    const sealed = await openUserToken(searchParams.s);
    if (!sealed) return card(<p className="text-sm text-gray-600">{ERRORS.expired}</p>);
    const pages = await listPages(sealed.t).catch(() => []);
    const business = await prisma.business.findUnique({ where: { id: sealed.b }, select: { name: true } });
    return card(<>
      <h1 className="text-xl font-semibold">Which Page is {business?.name ?? "your business"}?</h1>
      <p className="text-sm text-gray-600">Posts go to this Page and the Instagram account linked to it.</p>
      <div className="space-y-2">
        {pages.map((p) => (
          <form key={p.id} action="/api/social/meta/page" method="post">
            <input type="hidden" name="s" value={searchParams.s} />
            <input type="hidden" name="pageId" value={p.id} />
            <button className="flex w-full items-center justify-between rounded-input border border-control px-4 py-3 text-left text-sm hover:bg-gray-50">
              <span className="font-medium">{p.name}</span>
              <span className="text-xs text-gray-500">{p.igUsername ? `+ Instagram @${p.igUsername}` : "no Instagram linked"}</span>
            </button>
          </form>
        ))}
      </div>
    </>);
  }

  const claim = await verifyConnect(searchParams.t);
  if (!claim) return card(<p className="text-sm text-gray-600">{ERRORS.expired}</p>);
  const business = await prisma.business.findUnique({ where: { id: claim.b }, select: { name: true } });
  if (!metaLoginConfigured()) {
    return card(<p className="text-sm text-gray-600">Facebook Login isn&apos;t switched on for this server yet. The Loopdesk team will connect your Page for you.</p>);
  }
  return card(<>
    <h1 className="text-xl font-semibold">Connect Facebook + Instagram for {business?.name ?? "your business"}</h1>
    <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-600">
      <li>Log in with the Facebook account that is admin of your business Page.</li>
      <li>Allow every permission (it lets {BUNDLE_NAME} post what you approve).</li>
      <li>Pick your Page. Its linked Instagram connects with it.</li>
    </ol>
    <p className="text-xs text-gray-500">Instagram must be a Business or Creator account linked to the Page (Instagram app → Settings → Account type).</p>
    <a href={`/api/social/meta/connect?t=${encodeURIComponent(searchParams.t ?? "")}`} className="block rounded-full bg-[#1877F2] px-4 py-2.5 text-center text-sm font-medium text-white hover:opacity-90">Continue with Facebook</a>
  </>);
}
