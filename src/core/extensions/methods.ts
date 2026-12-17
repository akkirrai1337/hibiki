// Every call the runtime makes of a source: a built-in one (core/builtin) or an APK source.
export type ExtensionMethod =
  | "search"
  | "latest"
  | "getById"
  | "getTitleExtras"
  | "getPlaybackGroups"
  // One group's episodes, for a source that lists its groups lazily (an APK source's seasons).
  | "getGroupEpisodes"
  | "getPlayerLinks"
  | "getSettings"
  // One player of an episode opened on its own, asked of an APK source only: how a built-in
  // source's video is played (core/builtin).
  | "getHosterLinks"
  // Account and the things an account unlocks: a source that declares none of the matching
  // capabilities never gets asked.
  | "login"
  // A source whose ACCOUNT setting declares `webLoginUrl` gets this instead of/alongside "login" -
  // the cookies harvested from a real sign-in window (see BrowserPort.login) rather than
  // a login+password pair, since the host never collected or even saw either of those here.
  | "loginWeb"
  | "logout"
  | "getAccount"
  | "listComments"
  | "postComment"
  | "voteComment"
  | "editComment"
  | "deleteComment"
  | "listNotifications"
  | "readNotifications"
  | "getSubscription"
  | "setSubscription"
  | "listWatched"
  | "listReviews"
  | "postReview"
  | "syncLibraryEntry"
  | "listLibrary"
  | "reportPlayback"
  | "pingOnline";
