// Sources that are part of the app rather than installed from a repository (core/builtin). What the
// interface has to know of one even while it is switched off.
import type { MarketplaceExtension, RepositoryFetchResult, SourceInfo } from "./types";

export const YUMMY_ID = "yummy-anime";
// The Aniyomi extension that plays YummyAnime's video: the app installs and hides it itself
// (core/builtin/videoPackage), so it is never a source of its own to pick.
export const YUMMY_VIDEO_PACKAGE = "eu.kanade.tachiyomi.animeextension.ru.yummyanime";
export const BUILT_IN_VIDEO_PACKAGES = new Set([YUMMY_VIDEO_PACKAGE]);
// Yummy fetches genres, but the supported orders are known before the request.
// "votes" and "comments" return HTTP 400.
export const YUMMY_SORTS = ["relevance", "top", "title", "year", "rating", "rating_counters", "views", "random", "id"];

export type BuiltInSourceInfo = Omit<SourceInfo, "version">;

export const BUILT_IN_SOURCES: BuiltInSourceInfo[] = [
  {
    id: YUMMY_ID,
    name: "YummyAnime",
    iconUrl: "https://yummyani.me/favicon.ico",
    lang: "ru",
    isNsfw: false,
    builtIn: true,
    website: "https://ru.yummyani.me",
    capabilities: ["LATEST_RELEASES", "PLAYBACK", "RELATED_TITLES", "SIMILAR_TITLES", "ACCOUNT", "COMMENTS", "REVIEWS", "LIBRARY_SYNC", "ACTIVITY_SYNC", "HISTORY_SYNC", "NOTIFICATIONS"],
    commentSorts: ["new", "nice", "old"],
    settings: [
      {
        key: "account",
        type: "ACCOUNT",
        title: "YummyAnime account",
        titleI18n: { ru: "Аккаунт YummyAnime", uk: "Акаунт YummyAnime" },
        webLoginUrl: "https://ru.yummyani.me/#login",
        webLoginSuccessCookie: "yummy_token",
      },
      {
        key: "syncLibrary",
        type: "LIBRARY_SYNC",
        title: "Sync library to your account",
        description: "Sends a title's status and score to YummyAnime when you change them here. You choose what happens to what is already in both places when you turn this on.",
        default: false,
        titleI18n: { ru: "Синхронизировать библиотеку с аккаунтом", uk: "Синхронізувати бібліотеку з акаунтом" },
        descriptionI18n: {
          ru: "Отправляет статус и оценку тайтла в YummyAnime, когда вы меняете их здесь. При включении вы сами выбираете, что делать с тем, что уже есть с обеих сторон.",
          uk: "Надсилає статус і оцінку тайтла до YummyAnime, коли ви змінюєте їх тут. Під час увімкнення ви самі обираєте, що робити з тим, що вже є з обох боків.",
        },
      },
      {
        key: "syncActivity",
        type: "ACTIVITY_SYNC",
        title: "Send watch activity",
        description: "Counts an episode and the minutes you actually watched on your YummyAnime profile, and keeps its day streak going.",
        default: true,
        titleI18n: { ru: "Отправлять активность просмотра", uk: "Надсилати активність перегляду" },
        descriptionI18n: {
          ru: "Засчитывает эпизод и реально просмотренные минуты в вашем профиле YummyAnime и поддерживает его дневной стрик.",
          uk: "Зараховує епізод і справді переглянуті хвилини у вашому профілі YummyAnime та підтримує його денний стрик.",
        },
      },
      {
        key: "syncHistory",
        type: "HISTORY_SYNC",
        title: "Add what you watched on the site to History",
        description: "Episodes watched on YummyAnime appear in History and Continue watching, with the place you stopped at. They do not count towards your level or statistics.",
        default: false,
        titleI18n: { ru: "Добавлять просмотренное на сайте в историю", uk: "Додавати переглянуте на сайті до історії" },
        descriptionI18n: {
          ru: "Серии, которые вы смотрели на YummyAnime, появятся в истории и в «Продолжить просмотр» с местом, где вы остановились. На уровень и статистику они не влияют.",
          uk: "Серії, які ви дивилися на YummyAnime, з’являться в історії та в «Продовжити перегляд» із місцем, де ви зупинилися. На рівень і статистику вони не впливають.",
        },
      },
    ],
  },
];

export function builtInSource(id: string): BuiltInSourceInfo | null {
  return BUILT_IN_SOURCES.find((source) => source.id === id) ?? null;
}

/** A built-in source in the shape lists and `sources.install` take; installing it switches it on. */
export function builtInAsExtension(id: string): MarketplaceExtension | null {
  const source = builtInSource(id);
  if (!source) return null;
  return {
    id,
    name: source.name,
    version: "",
    iconUrl: source.iconUrl,
    website: source.website,
    lang: source.lang ?? "",
    capabilities: source.capabilities,
    resolverDependencies: [],
    isNsfw: source.isNsfw,
    type: "source",
    manifestUrl: "",
  };
}

/** Stands where a repository's address does: the built-in sources are listed as a repository of their own. */
export const BUILT_IN_REPOSITORY = "built-in";

export const builtInRepository: RepositoryFetchResult & { ok: true } = {
  url: BUILT_IN_REPOSITORY,
  ok: true,
  extensions: BUILT_IN_SOURCES.map((source) => builtInAsExtension(source.id)!),
};
