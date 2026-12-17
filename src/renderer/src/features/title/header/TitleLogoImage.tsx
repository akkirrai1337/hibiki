import { cn } from "@/lib/cn";
import { useArtSource } from "@/lib/titleLogo";

/**
 * The title's logo, faded in once its picture has loaded, in room the page keeps for it anyway. An ornament
 * next to the name in text, so it is silent to a screen reader; made for a dark page, so the light theme
 * goes without.
 */
export function TitleLogoImage({ url, className, imageClassName }: { url: string | null | undefined; className: string; imageClassName: string }) {
  const { ref, src, onLoad, onError, visible } = useArtSource(url, "logo");
  if (!url) return null;
  return <div ref={ref} className={cn("pointer-events-none hidden! dark:flex!", className)}>
    {src && <img
      key={src} decoding="async"
      src={src}
      alt=""
      onLoad={onLoad}
      onError={onError}
      className={cn("drop-shadow-[0_2px_14px_rgba(0,0,0,.6)] transition-opacity duration-500 ease-out motion-reduce:transition-none", imageClassName, visible ? "opacity-100" : "opacity-0")}
    />}
  </div>;
}
