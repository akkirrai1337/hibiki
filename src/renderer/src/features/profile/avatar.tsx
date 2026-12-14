// The profile avatar and its picker.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence } from "motion/react";
import { Pencil, User } from "lucide-react";
import { ImageCropper } from "@/components/ImageCropper";

// A real canvas 2D resample (imageSmoothingQuality: "high"), not just a plain <img> - AnimeCard's
// own SmoothImage dropped exactly this technique (see that file) because doing it per-poster made
// a whole scrolling catalog of hundreds of cards expensive to keep smooth. None of that applies to
// a single always-mounted avatar, so there's no reason not to still do it here - this is a picked
// user file of whatever size/quality they happened to have, unlike a source's own catalog artwork,
// so it's much more likely to actually need real resampling instead of just being displayed at
// close to its native resolution already.
function ResampledAvatar({ src }: { src: string }) {
  const imageRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [loadedSrc, setLoadedSrc] = useState("");

  useEffect(() => {
    const img = imageRef.current;
    const canvas = canvasRef.current;
    if (!img || !canvas) return;
    let frame = 0;
    const draw = () => {
      canvas.style.opacity = "0";
      if (!img.complete || !img.naturalWidth || !img.naturalHeight) return;
      const width = img.clientWidth;
      const height = img.clientHeight;
      if (!width || !height) return;
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      const context = canvas.getContext("2d");
      if (!context) return;
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      // Centered object-cover, matching the fallback <img> below without stretching it - this
      // still runs (unlike SmoothImage's old upscale bail-out) even when the picked file is
      // smaller than the 80x80 slot: canvas interpolation can't invent missing detail, but it
      // still smooths the transition between source pixels noticeably better than a plain <img>
      // occasionally does for a `data:` URL at an odd scale ratio.
      const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight);
      const sourceWidth = width / scale;
      const sourceHeight = height / scale;
      context.drawImage(img,
        (img.naturalWidth - sourceWidth) / 2, (img.naturalHeight - sourceHeight) / 2,
        sourceWidth, sourceHeight, 0, 0, canvas.width, canvas.height);
      canvas.style.opacity = "1";
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(img);
    window.addEventListener("resize", schedule);
    let density: MediaQueryList;
    const trackDensity = () => {
      density?.removeEventListener("change", trackDensity);
      density = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      density.addEventListener("change", trackDensity);
      schedule();
    };
    trackDensity();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      density.removeEventListener("change", trackDensity);
    };
  }, [src, loadedSrc]);

  return (
    <span className="relative block h-full w-full overflow-hidden">
      <img
        ref={imageRef}
        src={src}
        alt=""
        className="h-full w-full object-cover"
        onLoad={(event) => setLoadedSrc(event.currentTarget.currentSrc)}
      />
      <canvas key={src} ref={canvasRef} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" style={{ opacity: 0 }} />
    </span>
  );
}

export function AvatarPicker({ avatarDataUrl, onChange }: { avatarDataUrl: string | null; onChange: (dataUrl: string | null) => void }) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  // The picked picture waiting in ImageCropper to be framed; a GIF skips it, framing would stop it.
  const [cropping, setCropping] = useState<string | null>(null);
  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    // A data: URL, not a blob: one - the page's CSP lets images load only from the former.
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : null;
      if (dataUrl && file.type !== "image/gif") setCropping(dataUrl);
      else onChange(dataUrl);
    };
    reader.readAsDataURL(file);
  };
  const closeCropper = () => setCropping(null);
  return (
    <>
      <AnimatePresence>
        {cropping && <ImageCropper src={cropping} onCancel={closeCropper} onDone={(dataUrl) => { onChange(dataUrl); closeCropper(); }} />}
      </AnimatePresence>
      <button onClick={() => inputRef.current?.click()} aria-label={t("profile.editAvatar")} className="group relative h-20 w-20 shrink-0 overflow-hidden rounded-full bg-text/[.06] ring-2 ring-border">
        {avatarDataUrl ? <ResampledAvatar src={avatarDataUrl} /> : <div className="flex h-full w-full items-center justify-center"><User className="h-8 w-8 text-muted" strokeWidth={1.5} /></div>}
        <div className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 transition-opacity group-hover:opacity-100">
          <Pencil className="h-5 w-5 text-text" strokeWidth={2} />
        </div>
        <input ref={inputRef} type="file" accept="image/*" onChange={onPick} className="hidden" />
      </button>
    </>
  );
}
