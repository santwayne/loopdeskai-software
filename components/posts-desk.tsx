"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Channel } from "@/lib/social/channels";

export type DeskPost = {
  id: string; source: string; brief: string; mediaKind: string; mediaUrl: string | null; thumbUrl: string | null; title: string; body: string; hashtags: string;
  channels: Channel[]; status: string; results: Partial<Record<Channel, { ok: boolean; url?: string | null; error?: string }>>; error: string | null;
  createdAt: string; publishedAt: string | null;
};

const ALL: Channel[] = ["GOOGLE", "FACEBOOK", "INSTAGRAM"];
const NAME: Record<Channel, string> = { GOOGLE: "Google", FACEBOOK: "Facebook", INSTAGRAM: "Instagram" };
const STATUS: Record<string, { label: string; tone: string }> = {
  MAKING: { label: "Being made…", tone: "bg-amber-50 text-amber-800" },
  READY: { label: "Ready to publish", tone: "bg-blue-50 text-blue-800" },
  PUBLISHING: { label: "Publishing…", tone: "bg-amber-50 text-amber-800" },
  PUBLISHED: { label: "Published", tone: "bg-green-50 text-green-800" },
  PARTIAL: { label: "Partly published", tone: "bg-amber-50 text-amber-800" },
  FAILED: { label: "Failed", tone: "bg-red-50 text-red-700" },
  REJECTED: { label: "Rejected", tone: "bg-gray-100 text-gray-600" },
};
const KIND: Record<string, string> = { POSTER: "Poster", AI_PHOTO: "AI photo", AI_VIDEO: "AI video", NONE: "Text post" };

async function send(url: string, body: unknown, method = "PATCH") {
  const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  return res.ok ? { ok: true as const, data } : { ok: false as const, error: typeof data.error === "string" ? data.error : "Something went wrong." };
}

export function PostsDesk({ posts, connected, studio, ads, isOwner, needOwner, missingBrand }: {
  posts: DeskPost[]; connected: Channel[]; studio: boolean; ads: boolean; isOwner: boolean; needOwner: boolean; missingBrand: string[];
}) {
  const router = useRouter();
  const busyAny = posts.some((p) => p.status === "MAKING" || p.status === "PUBLISHING");
  // Keep the list fresh while something is being made or published.
  useEffect(() => {
    if (!busyAny) return;
    const t = setInterval(() => router.refresh(), 8000);
    return () => clearInterval(t);
  }, [busyAny, router]);

  return (
    <div className="space-y-6">
      {missingBrand.length > 0 && (
        <p className="rounded-card border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Posts look better with your {missingBrand.join(", ")}. Add them on the <a href="/dashboard#connections" className="underline">Overview page → Brand &amp; connections</a>.
        </p>
      )}
      {!connected.length && (
        <p className="rounded-card border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          No channel is connected yet. Connect Google, Facebook or Instagram on the <a href="/dashboard#connections" className="underline">Overview page</a>; until then posts can only be made and saved.
        </p>
      )}
      <NewPost connected={connected} studio={studio} onDone={() => router.refresh()} />
      {posts.length === 0 ? <p className="text-sm text-gray-500">No posts yet. The owner&apos;s WhatsApp posts show up here too.</p>
        : <div className="grid gap-4 md:grid-cols-2">{posts.map((p) => <PostCard key={p.id} post={p} connected={connected} ads={ads} isOwner={isOwner} needOwner={needOwner} onDone={() => router.refresh()} />)}</div>}
    </div>
  );
}

function NewPost({ connected, studio, onDone }: { connected: Channel[]; studio: boolean; onDone: () => void }) {
  const [kind, setKind] = useState<"POSTER" | "AI_PHOTO" | "AI_VIDEO">(studio ? "AI_PHOTO" : "POSTER");
  const [brief, setBrief] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [video, setVideo] = useState<string | null>(null);
  const [channels, setChannels] = useState<Channel[]>(connected);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function upload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    setBusy(true); setMsg(null);
    for (const f of files) {
      const fd = new FormData(); fd.append("file", f);
      const res = await fetch("/api/offers/media", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setMsg({ ok: false, text: typeof data.error === "string" ? data.error : "Upload failed." }); continue; }
      if (data.media?.kind === "VIDEO") setVideo(data.media.id); else setPhotos((p) => [...p, data.media.id].slice(0, 10));
    }
    setBusy(false);
    e.target.value = "";
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const r = await send("/api/posts", { mediaKind: kind, brief, photoIds: photos, videoMediaId: kind === "AI_VIDEO" ? video : null, channels }, "POST");
    setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
    setMsg({ ok: true, text: kind === "POSTER" ? "Poster ready below. Check it and publish." : `AI ${kind === "AI_VIDEO" ? "video" : "photo"} is being made (${kind === "AI_VIDEO" ? "3–10" : "1–3"} min). It appears below when ready.` });
    setBrief(""); setPhotos([]); setVideo(null);
    onDone();
  }

  const kinds: Array<["POSTER" | "AI_PHOTO" | "AI_VIDEO", string, string]> = [
    ["POSTER", "Poster", "Your photos + logo, ready in a minute"],
    ...(studio ? ([["AI_PHOTO", "AI photo", "AI Video Studio designs it"], ["AI_VIDEO", "AI video / Reel", "15-second video with music"]] as Array<["AI_PHOTO" | "AI_VIDEO", string, string]>) : []),
  ];
  return (
    <form onSubmit={create} className="space-y-3 rounded-card border border-gray-200 bg-white p-5">
      <h2 className="font-medium">New post</h2>
      <div className="flex flex-wrap gap-2">
        {kinds.map(([k, label, hint]) => (
          <button type="button" key={k} onClick={() => setKind(k)} className={`rounded-input border px-3 py-2 text-left text-sm ${kind === k ? "border-brand-600 bg-brand-50" : "border-control hover:bg-gray-50"}`}>
            <span className="block font-medium">{label}</span><span className="block text-xs text-gray-500">{hint}</span>
          </button>
        ))}
      </div>
      <textarea value={brief} onChange={(e) => setBrief(e.target.value)} rows={3} placeholder="What's it about? e.g. Weekend special: 20% off on all pre-wedding shoots, book on WhatsApp" className="w-full rounded-input border border-control px-3 py-2 text-sm" />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="cursor-pointer rounded-full border border-control px-3 py-1.5 hover:bg-gray-50">
          {kind === "AI_VIDEO" ? "Add photos or a video" : "Add photos"}
          <input type="file" multiple accept={kind === "AI_VIDEO" ? "image/png,image/jpeg,video/mp4" : "image/png,image/jpeg"} onChange={upload} className="hidden" />
        </label>
        {photos.length > 0 && <span className="text-gray-600">{photos.length} photo{photos.length === 1 ? "" : "s"}</span>}
        {video && kind === "AI_VIDEO" && <span className="text-gray-600">1 video</span>}
        {(photos.length > 0 || video) && <button type="button" onClick={() => { setPhotos([]); setVideo(null); }} className="text-xs text-gray-500 underline">clear</button>}
      </div>
      {connected.length > 0 && (
        <div className="flex flex-wrap gap-3 text-sm">
          <span className="text-gray-600">Publish to:</span>
          {connected.map((c) => (
            <label key={c} className="flex items-center gap-1">
              <input type="checkbox" checked={channels.includes(c)} onChange={(e) => setChannels(e.target.checked ? [...channels, c] : channels.filter((x) => x !== c))} />{NAME[c]}
            </label>
          ))}
        </div>
      )}
      <button disabled={busy || brief.trim().length < 3} className="rounded-full bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800 disabled:opacity-50">{busy ? "Working…" : "Make it"}</button>
      {msg && <p className={`text-sm ${msg.ok ? "text-green-700" : "text-red-600"}`}>{msg.text}</p>}
    </form>
  );
}

function PostCard({ post, connected, ads, isOwner, needOwner, onDone }: { post: DeskPost; connected: Channel[]; ads: boolean; isOwner: boolean; needOwner: boolean; onDone: () => void }) {
  const [body, setBody] = useState(post.body);
  const [hashtags, setHashtags] = useState(post.hashtags);
  const [channels, setChannels] = useState<Channel[]>(post.channels.length ? post.channels : connected);
  const [note, setNote] = useState("");
  const [ad, setAd] = useState({ open: false, budget: "", area: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const st = STATUS[post.status] ?? { label: post.status, tone: "bg-gray-100 text-gray-600" };
  const editable = ["READY", "PARTIAL", "FAILED"].includes(post.status);
  const dirty = body !== post.body || hashtags !== post.hashtags || channels.join() !== post.channels.join();

  async function act(payload: Record<string, unknown>, ok: string) {
    setBusy(true); setMsg(null);
    if (dirty && payload.action !== "save") {
      const s = await send(`/api/posts/${post.id}`, { action: "save", body, hashtags, channels });
      if (!s.ok) { setBusy(false); setMsg({ ok: false, text: s.error }); return; }
    }
    const r = await send(`/api/posts/${post.id}`, payload);
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: ok } : { ok: false, text: r.error });
    if (r.ok) onDone();
  }

  return (
    <article className="flex flex-col gap-3 rounded-card border border-gray-200 bg-white p-4">
      <div className="flex items-start justify-between gap-2 text-xs text-gray-500">
        <span>{KIND[post.mediaKind] ?? post.mediaKind} · {post.source === "WHATSAPP" ? "owner on WhatsApp" : "desk"} · {new Date(post.createdAt).toLocaleString()}</span>
        <span className={`shrink-0 rounded-full px-2 py-0.5 ${st.tone}`}>{st.label}</span>
      </div>
      {post.mediaKind === "AI_VIDEO" && post.mediaUrl
        ? <video src={post.mediaUrl} poster={post.thumbUrl ?? undefined} controls className="max-h-96 w-full rounded-input bg-black object-contain" />
        // eslint-disable-next-line @next/next/no-img-element -- the post's own picture (our server or AI Video Studio)
        : post.mediaUrl ? <img src={post.mediaUrl} alt="" className="max-h-96 w-full rounded-input object-contain" />
        : post.status === "MAKING" ? <div className="flex h-48 items-center justify-center rounded-input bg-gray-50 text-sm text-gray-500">AI Video Studio is making it…</div> : null}
      <p className="text-xs text-gray-500">Asked for: {post.brief}</p>
      {post.error && <p className="text-sm text-red-600">{post.error}</p>}
      {post.status !== "MAKING" && (
        <>
          <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} disabled={!editable} className="w-full rounded-input border border-control px-3 py-2 text-sm disabled:bg-gray-50" />
          <input value={hashtags} onChange={(e) => setHashtags(e.target.value)} disabled={!editable} placeholder="#hashtags (Facebook and Instagram)" className="w-full rounded-input border border-control px-3 py-2 text-sm disabled:bg-gray-50" />
        </>
      )}
      <div className="flex flex-wrap gap-3 text-sm">
        {ALL.map((c) => {
          const r = post.results[c];
          const on = connected.includes(c);
          return (
            <label key={c} className={`flex items-center gap-1 ${on ? "" : "text-gray-400"}`} title={on ? "" : "Not connected"}>
              <input type="checkbox" disabled={!editable || !on || !!r?.ok} checked={channels.includes(c) || !!r?.ok} onChange={(e) => setChannels(e.target.checked ? [...channels, c] : channels.filter((x) => x !== c))} />
              {NAME[c]}
              {r?.ok && (r.url ? <a href={r.url} target="_blank" rel="noopener" className="text-green-700 underline">✓ view</a> : <span className="text-green-700">✓</span>)}
              {r && !r.ok && <span className="text-red-600" title={r.error}>✗</span>}
            </label>
          );
        })}
      </div>
      {Object.entries(post.results).filter(([, r]) => r && !r.ok).map(([c, r]) => <p key={c} className="text-xs text-red-600">{NAME[c as Channel]}: {r!.error}</p>)}
      <div className="flex flex-wrap gap-2">
        {editable && !needOwner && <button disabled={busy} onClick={() => act({ action: "publish", channels }, "Publishing… (Instagram videos take a few minutes)")} className="rounded-full bg-brand-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-brand-800 disabled:opacity-50">{post.status === "READY" ? "Publish" : "Publish again"}</button>}
        {editable && !isOwner && <button disabled={busy} onClick={() => act({ action: "ask_owner" }, "Sent to the owner on WhatsApp (Haan / Badlo / Na).")} className="rounded-full border border-control px-4 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50">Send to owner</button>}
        {editable && dirty && <button disabled={busy} onClick={() => act({ action: "save", body, hashtags, channels }, "Saved.")} className="rounded-full border border-control px-4 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50">Save</button>}
        {ads && post.mediaUrl && ["READY", "PUBLISHED", "PARTIAL"].includes(post.status) && <button disabled={busy} onClick={() => setAd({ ...ad, open: !ad.open })} className="rounded-full border border-control px-4 py-1.5 text-sm hover:bg-gray-50">Run an ad</button>}
        {editable && <button disabled={busy} onClick={() => act({ action: "reject" }, "Rejected.")} className="rounded-full px-4 py-1.5 text-sm text-gray-500 hover:bg-gray-50">Reject</button>}
      </div>
      {editable && (
        <div className="flex gap-2">
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={post.mediaKind.startsWith("AI_") ? "Change it: e.g. bigger text, more energetic, show the price" : "New poster: e.g. blue colours, Hinglish"} className="flex-1 rounded-input border border-control px-3 py-1.5 text-sm" />
          <button disabled={busy || note.trim().length < 2} onClick={() => act({ action: "remake", note }, post.mediaKind.startsWith("AI_") ? "Remaking it in AI Video Studio…" : "New poster made.").then(() => setNote(""))} className="rounded-full border border-control px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50">Remake</button>
        </div>
      )}
      {ad.open && (
        <div className="flex flex-wrap items-end gap-2 rounded-input border border-gray-100 p-3 text-sm">
          <label className="space-y-1"><span className="block text-gray-600">Daily budget (₹)</span><input value={ad.budget} onChange={(e) => setAd({ ...ad, budget: e.target.value.replace(/\D/g, "") })} placeholder="500" className="w-28 rounded-input border border-control px-3 py-1.5" /></label>
          <label className="flex-1 space-y-1"><span className="block text-gray-600">Area (blank = business location)</span><input value={ad.area} onChange={(e) => setAd({ ...ad, area: e.target.value })} placeholder="Model Town, Ludhiana" className="w-full rounded-input border border-control px-3 py-1.5" /></label>
          <button disabled={busy} onClick={() => act({ action: "ad", dailyBudget: ad.budget ? Number(ad.budget) : null, area: ad.area.trim() || null }, "Ads Manager is drafting the ad. The owner gets the preview on WhatsApp to launch it.").then(() => setAd({ open: false, budget: "", area: "" }))} className="rounded-full bg-brand-600 px-4 py-1.5 font-medium text-white disabled:opacity-50">Start ad</button>
        </div>
      )}
      {msg && <p className={`text-sm ${msg.ok ? "text-green-700" : "text-red-600"}`}>{msg.text}</p>}
    </article>
  );
}
