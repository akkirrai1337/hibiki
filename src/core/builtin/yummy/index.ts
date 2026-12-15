// YummyAnime, built into the app: the catalogue, the account and everything it unlocks come from the
// site's API here; only the video is opened by an Aniyomi extension.
import type { AnimeTitle, SearchRequest } from "@shared/types";
import { YUMMY_ID } from "@shared/builtInSources";
import type { ExtensionMethod } from "../../extensions/methods";
import type { BuiltInSource, SourceContext } from "../types";
import * as account from "./account";
import * as catalog from "./catalog";
import * as community from "./community";
import * as history from "./history";
import * as notifications from "./notifications";
import * as playback from "./playback";

const own = (title: AnimeTitle): AnimeTitle => ({ ...title, sourceId: YUMMY_ID });

type Handler = (context: SourceContext, ...args: never[]) => Promise<unknown>;

const handlers: Partial<Record<ExtensionMethod, Handler>> = {
  search: async (context, request: SearchRequest) => (await catalog.search(context, request)).map(own),
  latest: async (context, limit: number) => (await catalog.latest(context, limit)).map(own),
  getById: async (context, id: string, part?: string) => own(await catalog.getById(context, id, part)),
  getTitleExtras: catalog.titleExtras,
  getSettings: catalog.filterCatalog,
  getPlaybackGroups: playback.playbackGroups,
  getPlayerLinks: playback.playerLinks,
  loginWeb: account.loginWeb,
  logout: account.logout,
  getAccount: account.getAccount,
  listLibrary: account.listLibrary,
  syncLibraryEntry: account.syncLibraryEntry,
  reportPlayback: account.reportPlayback,
  pingOnline: account.pingOnline,
  listComments: community.listComments,
  postComment: community.postComment,
  voteComment: community.voteComment,
  editComment: community.editComment,
  deleteComment: community.deleteComment,
  listNotifications: notifications.listNotifications,
  readNotifications: notifications.readNotifications,
  getSubscription: notifications.getSubscription,
  setSubscription: notifications.setSubscription,
  listWatched: history.listWatched,
  listReviews: community.listReviews,
  postReview: community.postReview,
};

export const yummy: BuiltInSource = {
  id: YUMMY_ID,
  videoPackage: "eu.kanade.tachiyomi.animeextension.ru.yummyanime",
  call(method, args, context) {
    const handler = handlers[method];
    if (!handler) return Promise.reject(new Error(`YummyAnime does not support ${method}()`));
    return handler(context, ...(args as never[]));
  },
};
