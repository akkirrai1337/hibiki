import { useState } from "react";
import { cn } from "@/lib/cn";
import { useLogoSource } from "@/lib/titleLogo";

/**
 * The title's logo, faded in once its picture has loaded, in room the page keeps for it anyway. An ornament
 * next to the name in text, so it is silent to a screen reader; made for a dark page, so the light theme
 * goes without.
 */
export function TitleLogoImage({ url, className, imageClassName }: { url: string | null | undefined; className: string; imageClassName: string }) {
  const { src, onError } = useLogoSource(url);
  const [loaded, setLoaded] = useState<string | null>(null);
  if (!src) return null;
  return <div className={cn("pointer-events-none !hidden dark:!flex", className)}>
    <img
      key={src}
      src={src}
      alt=""
      onLoad={() => setLoaded(src)}
      onError={onError}
      className={cn("drop-shadow-[0_2px_14px_rgba(0,0,0,.6)] transition-opacity duration-500 ease-out motion-reduce:transition-none", imageClassName, loaded === src ? "opacity-100" : "opacity-0")}
    />
  </div>;
}
