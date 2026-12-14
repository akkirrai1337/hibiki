import { useTranslation } from "react-i18next";
import { GenreChip } from "@/components/GenreChip";
import type { AnimeTitle } from "@shared/types";
import { RecommendationNote } from "./RecommendationNote";

// What the header leaves out to stay short - the whole description, the genres (as one line of
// links, each to the catalog filtered by it) and why the title was recommended - under the episodes.
export function TitleAbout({ anime, sourceId, animeId }: { anime: AnimeTitle; sourceId: string; animeId: string }) {
  const { t } = useTranslation();
  const genres = anime.genres ?? [];
  if (genres.length === 0 && !anime.description) return null;
  return <section className="max-w-3xl px-8 pt-10 mobile:px-4 mobile:pt-8">
    <h2 className="mb-3 text-xl font-bold tracking-[-.02em] text-text mobile:text-lg">{t("detail.about")}</h2>
    {anime.description && <p className="select-text whitespace-pre-line text-sm leading-6 text-text/70 mobile:text-[13.5px]">{anime.description}</p>}
    {genres.length > 0 && <p className="mt-4 text-sm leading-6 mobile:text-[13.5px]">
      <span className="text-muted">{t("detail.genresLabel")}: </span>
      {genres.map((g, i) => <span key={g}><GenreChip genre={g} sourceId={sourceId} className="text-text/85 underline-offset-4 transition-colors hover:text-text hover:underline" />{i < genres.length - 1 ? ", " : ""}</span>)}
    </p>}
    <RecommendationNote sourceId={sourceId} animeId={animeId} className="mt-2 text-left" />
  </section>;
}

// The title page's own look for a genre chip - see GenreChip for the shared open-the-catalog logic.
// Phone: a denser fill and edge, or the chips melted into a background theme (and artwork) behind them.
