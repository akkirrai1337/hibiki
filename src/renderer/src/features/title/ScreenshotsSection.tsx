import { useTranslation } from "react-i18next";
import { HorizontalScrollRow } from "@/components/HorizontalScrollRow";
import { SmoothImage } from "@/components/SmoothImage";

export function ScreenshotsSection({ screenshots, setScreenshotPreview, setFailedScreenshots }: {
  screenshots: string[];
  setScreenshotPreview: (url: string) => void;
  setFailedScreenshots: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>;
}) {
  const { t } = useTranslation();
  return (
    <div className="px-(--page-pad-x) pt-10 mobile:px-4 mobile:pt-8">
      <h2 className="mb-4 text-xl font-bold tracking-[-.02em] text-text mobile:mb-3 mobile:text-lg">{t("detail.screenshots")}</h2>
      <HorizontalScrollRow
        items={screenshots}
        getKey={(url) => url}
        cardWidthClassName="w-[calc((100%-3*0.625rem)/3.3)] mobile:w-[72vw]"
        arrowAspectClassName="aspect-video"
        renderItem={(url) => (
          <button onClick={() => setScreenshotPreview(url)} className="group block w-full overflow-hidden rounded-xl bg-surface ring-1 ring-border">
            <div className="aspect-video w-full">
              <SmoothImage
                lazy
                src={url}
                alt=""
                onError={() => setFailedScreenshots((prev) => new Set(prev).add(url))}
                className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.035]"
              />
            </div>
          </button>
        )}
      />
    </div>
  );
}
