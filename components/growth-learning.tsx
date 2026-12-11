"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** Turn a kind of action the AI paused (the owner kept saying no) back on. */
export function GrowthResumeButton({ type }: { type: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function resume() {
    setBusy(true);
    setErr(null);
    const res = await fetch("/api/growth/learning", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ resume: type }) });
    setBusy(false);
    if (!res.ok) setErr("Couldn't turn it back on. Please try again.");
    router.refresh();
  }
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" onClick={resume} disabled={busy} className="rounded-full border border-control px-3 py-1 text-xs font-medium hover:bg-gray-50 disabled:opacity-50">
        {busy ? "Turning on…" : "Turn back on"}
      </button>
      {err && <span className="text-xs text-red-600">{err}</span>}
    </span>
  );
}
