// The profile banner: the picture or video itself, and its change/remove actions.
import { useEffect, useRef, useState } from "react";
import { usePageVisible } from "@/lib/mobile";
import { useTranslation } from "react-i18next";
import { Pencil, ImageUp, Trash2, X } from "lucide-react";
import { hibiki, profileBannerUrl } from "@/lib/hibiki";
import { BottomSheet, SheetOption } from "@/components/BottomSheet";

export function mobileCornerButton(banner: string | null) {
  const base = "flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white ring-1 ring-white/10 active:bg-black/70";
  return banner ? base + " backdrop-blur-md" : base;
}

// Kept in sync with EXTENSION_BY_MIME in main/ipc/profileBanner.ts, which is what actually
// enforces this - this is just what keeps the OS picker (and the guard right below it) from
// offering something the main process would only reject anyway.
const ACCEPTED_BANNER_TYPES = new Set(["image/gif", "image/png", "image/jpeg", "image/webp", "video/mp4"]);

function BannerVideo({ filename }: { filename: string }) {
  const visible = usePageVisible();
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video || !visible) return;
    void video.play().catch(() => {});
    return () => video.pause();
  }, [visible]);
  return <video ref={ref} src={profileBannerUrl(filename)} className="h-full w-full object-cover" preload="none" loop muted playsInline />;
}

// A still image, a GIF, or a short muted/looping video behind the whole header - name, level bar
// and all - the way a streaming profile's cover art sits behind everything rather than as its own
// separate strip. Darkened so the text on top of it stays readable regardless of what's under it.
export function BannerMedia({ filename }: { filename: string | null }) {
  if (!filename) return null;
  const isVideo = filename.toLowerCase().endsWith(".mp4");
  return (
    <div className="absolute inset-0">
      {isVideo ? (
        <BannerVideo key={filename} filename={filename} />
      ) : (
        <img key={filename} src={profileBannerUrl(filename)} alt="" className="h-full w-full object-cover" />
      )}
      {/* Darkens the art under it just enough that white text and icons read the same over any
          banner, bright or dark, still or moving. */}
      <div className="absolute inset-0 bg-black/55" />
    </div>
  );
}

// The banner's edit/remove buttons, kept in their own layer on top of everything else in the
// header (see the comment where this is mounted) - `pointer-events-none` on the layer itself so
// the empty space around the two buttons still passes clicks through to whatever is actually
// under it (the avatar, the name field), and `pointer-events-auto` puts it back just on them.
export function BannerActions({ filename, onChange, inline }: { filename: string | null; onChange: (filename: string | null) => void; inline?: boolean }) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  const onPick = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    // The accept attribute already narrows the OS picker to these; this just guards a file
    // dragged in some other way, or renamed to slip past that filter.
    if (!file || !ACCEPTED_BANNER_TYPES.has(file.type)) return;
    setBusy(true);
    try {
      const bytes = await file.arrayBuffer();
      const savedFilename = await hibiki.profile.setBanner(bytes, file.type);
      onChange(savedFilename);
    } finally {
      setBusy(false);
    }
  };

  const onClear = async () => {
    await hibiki.profile.clearBanner();
    onChange(null);
  };

  // Phone: one round button among the header's corner buttons, so they cover as little of the
  // banner as possible - it picks a banner straight away, or with one already set opens a sheet to
  // change or remove it.
  if (inline) {
    return (
      <>
        <button
          type="button"
          onClick={() => (filename ? setSheetOpen(true) : inputRef.current?.click())}
          disabled={busy}
          aria-label={t("profile.editBanner")}
          className={mobileCornerButton(filename)}
        >
          <ImageUp className="h-[18px] w-[18px]" strokeWidth={2} />
        </button>
        <input ref={inputRef} type="file" accept={[...ACCEPTED_BANNER_TYPES].join(",")} onChange={onPick} className="hidden" />
        <BottomSheet open={sheetOpen} onClose={() => setSheetOpen(false)}>
          <SheetOption icon={<ImageUp className="h-5 w-5" strokeWidth={2} />} label={t("profile.editBanner")} onClick={() => { setSheetOpen(false); inputRef.current?.click(); }} />
          <SheetOption icon={<Trash2 className="h-5 w-5" strokeWidth={2} />} label={t("profile.removeBanner")} danger onClick={() => { setSheetOpen(false); void onClear(); }} />
        </BottomSheet>
      </>
    );
  }

  return (
    <div className="pointer-events-none absolute inset-0">
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        aria-label={t("profile.editBanner")}
        title={t("profile.editBanner")}
        className="pointer-events-auto absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-lg bg-black/40 text-text opacity-0 transition-opacity hover:bg-black/60 group-hover/header:opacity-100 mobile:opacity-100"
      >
        <Pencil className="h-4 w-4" strokeWidth={2.25} />
      </button>
      {filename && (
        <button
          type="button"
          onClick={onClear}
          aria-label={t("profile.removeBanner")}
          title={t("profile.removeBanner")}
          className="pointer-events-auto absolute right-14 top-3 flex h-8 w-8 items-center justify-center rounded-lg bg-black/40 text-text opacity-0 transition-opacity hover:bg-black/60 group-hover/header:opacity-100 mobile:opacity-100"
        >
          <X className="h-4 w-4" strokeWidth={2.25} />
        </button>
      )}
      <input ref={inputRef} type="file" accept={[...ACCEPTED_BANNER_TYPES].join(",")} onChange={onPick} className="pointer-events-auto hidden" />
    </div>
  );
}
