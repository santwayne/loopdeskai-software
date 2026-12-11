import type { Business, Location } from "@prisma/client";
import { socialSetup } from "@/lib/social/posts";
import { metaLoginConfigured } from "@/lib/social/meta";
import { channelWords } from "@/lib/social/channels";
import { BrandConnectionsForm } from "@/components/brand-connections-form";

const SOCIAL_MSG: Record<string, { ok: boolean; text: string }> = {
  done: { ok: true, text: "Facebook + Instagram connected. Approved posts now go there too." },
  error: { ok: false, text: "Facebook didn't connect. Try again and allow every permission; if it keeps failing, tell the Loopdesk team." },
  "not-configured": { ok: false, text: "Facebook Login isn't switched on for this server yet. The Loopdesk team can connect your Page (Team setup below)." },
};

/**
 * Dashboard home: the branding every post carries and the channels posts go
 * to (Google, Facebook, Instagram), with Connect buttons. Owner and managers
 * both see and edit it; the owner can do the same on WhatsApp
 * ("connections", "address: …", a photo captioned "logo").
 */
export async function BrandConnections({ business, isOwner, socialMessage }: { business: Business & { locations: Location[] }; isOwner: boolean; socialMessage?: string }) {
  const { conns, studio } = await socialSetup(business);
  const msg = socialMessage ? SOCIAL_MSG[socialMessage] : null;
  const chip = (ok: boolean, label: string) => <span className={`rounded-full px-2 py-0.5 text-xs ${ok ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-800"}`}>{label}</span>;
  return (
    <section id="connections" className="space-y-4 rounded-card border border-gray-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- the business's own uploaded logo */}
          {business.brandLogoMediaId ? <img src={`/api/media/offers/${business.brandLogoMediaId}`} alt="Logo" className="h-14 w-14 rounded-lg border border-gray-200 bg-white object-contain p-1" />
            : <div className="flex h-14 w-14 items-center justify-center rounded-lg border border-dashed border-gray-300 text-xs text-gray-400">Logo</div>}
          <div>
            <h2 className="font-semibold">{business.name}</h2>
            {business.brandTagline && <p className="text-sm text-gray-600">{business.brandTagline}</p>}
            <p className="text-xs text-gray-500">{[conns.address, conns.phone, conns.website].filter(Boolean).join(" · ") || "Add your address, phone and website below"}</p>
          </div>
        </div>
        <a href="/dashboard/posts" className="rounded-full bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800">Posts →</a>
      </div>

      {msg && <p className={`rounded-input px-3 py-2 text-sm ${msg.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700"}`}>{msg.text}</p>}
      {conns.error && <p className="rounded-input bg-red-50 px-3 py-2 text-sm text-red-700">⚠️ {conns.error}</p>}

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1 rounded-input border border-gray-100 p-3">
          <div className="flex items-center justify-between"><span className="text-sm font-medium">Google Profile</span>{chip(conns.google.connected, conns.google.connected ? "Connected" : conns.google.inPlan ? "Not connected" : "Not in plan")}</div>
          <p className="text-xs text-gray-500">{conns.google.connected ? "Posts and review replies go to your Google listing." : conns.google.inPlan ? "Open Google Profile and connect your listing." : "Ask us to add Google Profile to your plan."}</p>
          {conns.google.inPlan && !conns.google.connected && <a href="/api/hub/open/gmb" target="_blank" rel="noopener" className="inline-block text-sm text-brand-700 underline">Connect Google ↗</a>}
        </div>
        <div className="space-y-1 rounded-input border border-gray-100 p-3">
          <div className="flex items-center justify-between"><span className="text-sm font-medium">Facebook Page</span>{chip(conns.facebook.connected, conns.facebook.connected ? "Connected" : "Not connected")}</div>
          <p className="text-xs text-gray-500">{conns.facebook.connected ? conns.facebook.name : "Photos and videos you approve are posted on your Page."}</p>
        </div>
        <div className="space-y-1 rounded-input border border-gray-100 p-3">
          <div className="flex items-center justify-between"><span className="text-sm font-medium">Instagram</span>{chip(conns.instagram.connected, conns.instagram.connected ? "Connected" : "Not connected")}</div>
          <p className="text-xs text-gray-500">{conns.instagram.connected ? `@${conns.instagram.username}` : conns.facebook.connected ? "Link your Instagram (Business/Creator) to this Facebook Page, then reconnect." : "Connects together with your Facebook Page."}</p>
        </div>
      </div>

      <p className="text-sm text-gray-600">
        {conns.channels.length ? <>Approved posts go to <b>{channelWords(conns.channels, "en")}</b>.</> : <>No channel is connected yet, so posts can only be saved.</>}
        {studio ? " AI photos and videos come from AI Video Studio with this branding." : ""}
      </p>

      <BrandConnectionsForm
        isOwner={isOwner}
        metaLogin={metaLoginConfigured()}
        metaConnected={conns.facebook.connected}
        managerPostsNeedOwner={business.managerPostsNeedOwner}
        kit={{
          brandLogoMediaId: business.brandLogoMediaId, brandPrimary: business.brandPrimary, brandSecondary: business.brandSecondary,
          brandPhone: business.brandPhone, brandWebsite: business.brandWebsite, brandInstagram: business.brandInstagram,
          brandAddress: business.brandAddress, brandTagline: business.brandTagline, brandMapsUrl: business.brandMapsUrl, pin: conns.pin,
        }}
        missing={conns.missing.filter((m) => ["logo", "address", "phone", "website"].includes(m))}
      />
    </section>
  );
}
