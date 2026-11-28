"use client";

/* eslint-disable @next/next/no-img-element */
import { useRef, useState } from "react";
import { useApp } from "@/components/AppProvider";

export interface PhotoItem {
  key: string;
  preview: string;
  blob: Blob;
  status: "uploading" | "done" | "error";
  progress: number;
  id: string | null;
}

const MAX_RAW = 15 * 1024 * 1024;
const MAX_PHOTOS = 4;
const ACCEPT = ["image/jpeg", "image/png", "image/webp"];

/**
 * Re-encode in the browser: resizes to ≤1600px (fast on mobile data) and drops all metadata,
 * including EXIF GPS, because canvas output never carries it.
 */
async function reencode(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), "image/jpeg", 0.82));
}

function upload(blob: Blob, onProgress: (p: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/evidence");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      try {
        const json = JSON.parse(xhr.responseText);
        if (xhr.status === 201 && json.evidence?.id) resolve(json.evidence.id);
        else reject(new Error(json?.error?.code ?? "upload_failed"));
      } catch {
        reject(new Error("upload_failed"));
      }
    };
    xhr.onerror = () => reject(new Error("network"));
    const fd = new FormData();
    fd.append("file", blob, "photo.jpg");
    xhr.send(fd);
  });
}

export function PhotoAttach({ items, setItems }: { items: PhotoItem[]; setItems: React.Dispatch<React.SetStateAction<PhotoItem[]>> }) {
  const { t } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  const patch = (key: string, p: Partial<PhotoItem>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...p } : i)));

  const send = async (item: PhotoItem) => {
    patch(item.key, { status: "uploading", progress: 0 });
    try {
      const id = await upload(item.blob, (progress) => patch(item.key, { progress }));
      patch(item.key, { status: "done", id, progress: 100 });
    } catch {
      patch(item.key, { status: "error" });
    }
  };

  const onFiles = async (files: FileList | null) => {
    setError(null);
    if (!files) return;
    const room = MAX_PHOTOS - items.length;
    if (files.length > room) setError(t("attach.max"));
    for (const file of Array.from(files).slice(0, Math.max(0, room))) {
      if (!ACCEPT.includes(file.type)) { setError(t("attach.badType")); continue; }
      if (file.size > MAX_RAW) { setError(t("attach.tooLarge")); continue; }
      let blob: Blob;
      try {
        blob = await reencode(file);
      } catch {
        setError(t("attach.badType"));
        continue;
      }
      const item: PhotoItem = { key: crypto.randomUUID(), preview: URL.createObjectURL(blob), blob, status: "uploading", progress: 0, id: null };
      setItems((list) => [...list, item]);
      void send(item);
    }
    if (input.current) input.current.value = "";
  };

  const remove = async (item: PhotoItem) => {
    setItems((list) => list.filter((i) => i.key !== item.key));
    URL.revokeObjectURL(item.preview);
    if (item.id) await fetch(`/api/evidence/${item.id}`, { method: "DELETE" }).catch(() => undefined);
  };

  return (
    <div className="attach-block">
      <div className="attach-head">
        <div>
          <h3>{t("attach.photos")}</h3>
          <p className="meta">{t("attach.photosHelp")}</p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => input.current?.click()} disabled={items.length >= MAX_PHOTOS}>
          {t("attach.photos")}
        </button>
        <input ref={input} type="file" accept={ACCEPT.join(",")} multiple hidden onChange={(e) => onFiles(e.target.files)} aria-label={t("attach.photos")} />
      </div>
      {items.length > 0 && (
        <ul className="thumbs" style={{ listStyle: "none", padding: 0 }}>
          {items.map((item, idx) => (
            <li key={item.key} className="thumb" data-state={item.status}>
              <img src={item.preview} alt={`${t("field.evidence")} ${idx + 1}`} />
              <button type="button" className="thumb-remove" onClick={() => remove(item)} aria-label={`${t("attach.remove")} ${idx + 1}`}>
                <svg width="12" height="12" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
              {item.status === "uploading" && (
                <>
                  <span className="thumb-state" aria-live="polite">{t("attach.uploading", { p: item.progress })}</span>
                  <span className="progress" style={{ width: `${item.progress}%` }} />
                </>
              )}
              {item.status === "error" && (
                <button type="button" className="thumb-state" style={{ border: 0, textAlign: "left", width: "100%" }} onClick={() => send(item)}>
                  {t("attach.failed")} · {t("attach.retry")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p className="field-error" role="alert">{error}</p>}
      <p className="help">{t("attach.privacy")}</p>
    </div>
  );
}
