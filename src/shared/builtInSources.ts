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
        titleI18n: { ru: "Аккаунт YummyAnime", uk: "Акаунт YummyAnime", es: "Cuenta de YummyAnime", pt: "Conta do YummyAnime", id: "Akun YummyAnime", fr: "Compte YummyAnime" },
        webLoginUrl: "https://ru.yummyani.me/#login",
        webLoginSuccessCookie: "yummy_token",
      },
      {
        key: "syncLibrary",
        type: "LIBRARY_SYNC",
        title: "Sync library to your account",
        description: "Sends a title's status and score to YummyAnime when you change them here. You choose what happens to what is already in both places when you turn this on.",
        default: false,
        titleI18n: { ru: "Синхронизировать библиотеку с аккаунтом", uk: "Синхронізувати бібліотеку з акаунтом", es: "Sincronizar la biblioteca con la cuenta", pt: "Sincronizar a biblioteca com a conta", id: "Sinkronkan pustaka dengan akun", fr: "Synchroniser la bibliothèque avec le compte" },
        descriptionI18n: {
          ru: "Отправляет статус и оценку тайтла в YummyAnime, когда вы меняете их здесь. При включении вы сами выбираете, что делать с тем, что уже есть с обеих сторон.",
          uk: "Надсилає статус і оцінку тайтла до YummyAnime, коли ви змінюєте їх тут. Під час увімкнення ви самі обираєте, що робити з тим, що вже є з обох боків.",
          es: "Envía a YummyAnime el estado y la puntuación de un título cuando los cambias aquí. Al activarlo, tú decides qué hacer con lo que ya hay en ambos lados.",
          pt: "Envia ao YummyAnime o status e a nota de um título quando você os muda aqui. Ao ativar, você decide o que fazer com o que já existe dos dois lados.",
          id: "Mengirim status dan nilai judul ke YummyAnime saat kamu mengubahnya di sini. Saat mengaktifkannya, kamu memilih apa yang terjadi dengan data yang sudah ada di kedua sisi.",
          fr: "Envoie à YummyAnime le statut et la note d’un titre quand vous les changez ici. À l’activation, vous choisissez quoi faire de ce qui existe déjà des deux côtés.",
        },
      },
      {
        key: "syncActivity",
        type: "ACTIVITY_SYNC",
        title: "Send watch activity",
        description: "Counts an episode and the minutes you actually watched on your YummyAnime profile, and keeps its day streak going.",
        default: true,
        titleI18n: { ru: "Отправлять активность просмотра", uk: "Надсилати активність перегляду", es: "Enviar la actividad de visualización", pt: "Enviar a atividade de exibição", id: "Kirim aktivitas menonton", fr: "Envoyer l’activité de visionnage" },
        descriptionI18n: {
          ru: "Засчитывает эпизод и реально просмотренные минуты в вашем профиле YummyAnime и поддерживает его дневной стрик.",
          uk: "Зараховує епізод і справді переглянуті хвилини у вашому профілі YummyAnime та підтримує його денний стрик.",
          es: "Cuenta el episodio y los minutos que realmente viste en tu perfil de YummyAnime y mantiene su racha de días.",
          pt: "Conta o episódio e os minutos realmente assistidos no seu perfil do YummyAnime e mantém a sequência de dias dele.",
          id: "Mencatat episode dan menit yang benar-benar kamu tonton di profil YummyAnime dan menjaga hari beruntunnya.",
          fr: "Compte l’épisode et les minutes réellement regardées sur votre profil YummyAnime, et entretient sa série de jours.",
        },
      },
      {
        key: "syncHistory",
        type: "HISTORY_SYNC",
        title: "Add what you watched on the site to History",
        description: "Episodes watched on YummyAnime appear in History and Continue watching, with the place you stopped at. They do not count towards your level or statistics.",
        default: false,
        titleI18n: { ru: "Добавлять просмотренное на сайте в историю", uk: "Додавати переглянуте на сайті до історії", es: "Añadir al historial lo visto en el sitio", pt: "Adicionar ao histórico o que foi assistido no site", id: "Tambahkan tontonan di situs ke riwayat", fr: "Ajouter à l’historique ce qui a été vu sur le site" },
        descriptionI18n: {
          ru: "Серии, которые вы смотрели на YummyAnime, появятся в истории и в «Продолжить просмотр» с местом, где вы остановились. На уровень и статистику они не влияют.",
          uk: "Серії, які ви дивилися на YummyAnime, з’являться в історії та в «Продовжити перегляд» із місцем, де ви зупинилися. На рівень і статистику вони не впливають.",
          es: "Los episodios que viste en YummyAnime aparecerán en el historial y en «Seguir viendo», con el punto donde paraste. No cuentan para tu nivel ni tus estadísticas.",
          pt: "Os episódios que você assistiu no YummyAnime vão aparecer no histórico e em “Continuar assistindo”, com o ponto em que você parou. Eles não contam para seu nível nem para as estatísticas.",
          id: "Episode yang kamu tonton di YummyAnime akan muncul di riwayat dan di “Lanjut menonton”, dengan titik terakhir kamu berhenti. Tidak dihitung untuk level atau statistikmu.",
          fr: "Les épisodes regardés sur YummyAnime apparaîtront dans l’historique et dans « Reprendre la lecture », à l’endroit où vous vous êtes arrêté. Ils ne comptent ni pour votre niveau ni pour vos statistiques.",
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
