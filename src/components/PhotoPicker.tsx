"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

const MAX = 2 * 1024 * 1024;
const SIDE = 320;

/** Crop to a centered square and shrink on the device, so uploads are small and fast. */
async function shrink(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => bad(new Error("We couldn't open that photo. Please try a JPG or PNG."));
      i.src = url;
    });
    const s = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement("canvas");
    c.width = c.height = SIDE;
    const ctx = c.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, SIDE, SIDE);
    return await new Promise<Blob>((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error("We couldn't process that photo."))), "image/jpeg", 0.86));
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function PhotoPicker({
  hasPhoto, upload, remove, personId,
}: {
  hasPhoto: boolean;
  upload: (fd: FormData) => Promise<{ ok: boolean; message: string }>;
  remove: (fd: FormData) => Promise<{ ok: boolean; message: string }>;
  personId?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();

  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (f.size > MAX) { setMsg({ ok: false, text: `That photo is ${(f.size / 1024 / 1024).toFixed(1)} MB. Please pick one under 2 MB.` }); return; }
    if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(f.type)) { setMsg({ ok: false, text: "Please pick a photo (JPG, PNG or WebP)." }); return; }
    setMsg(null);
    start(async () => {
      try {
        const small = await shrink(f);
        const fd = new FormData();
        fd.set("photo", new File([small], "photo.jpg", { type: "image/jpeg" }));
        if (personId) fd.set("personId", personId);
        const r = await upload(fd);
        setMsg({ ok: r.ok, text: r.message });
        if (r.ok) router.refresh();
      } catch (err) {
        setMsg({ ok: false, text: (err as Error).message });
      }
    });
  };

  return (
    <div className="photo-picker">
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" hidden onChange={pick} />
      <div className="row">
        <button type="button" className="btn secondary sm" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? "Uploading…" : hasPhoto ? "Change photo" : "Add a photo"}
        </button>
        {hasPhoto && (
          <button type="button" className="btn ghost sm" disabled={busy} onClick={() => start(async () => {
            const fd = new FormData();
            if (personId) fd.set("personId", personId);
            const r = await remove(fd);
            setMsg({ ok: r.ok, text: r.message });
            if (r.ok) router.refresh();
          })}>Remove</button>
        )}
      </div>
      <div className="hint">JPG, PNG or WebP, up to 2 MB. We crop it to a square.</div>
      {msg && <div className={`hint ${msg.ok ? "ok-text" : "err-text"}`} role="status">{msg.text}</div>}
    </div>
  );
}
