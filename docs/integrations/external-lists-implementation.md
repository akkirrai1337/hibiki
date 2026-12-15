# External Lists: what was built and why

Implementation notes for the list integration on the `dev` branch (2026-12-15).
Companion to `shikimori-myanimelist.md` (API reference) and `integration-plan.md` (design).

## 1. Why

Hibiki had one tracker: AniList. The goal is to let an account from **AniList, Shikimori and
MyAnimeList** be connected, to see each service's list inside the app, and to bring those lists
into the library. Decisions taken along the way:

- accounts are managed in **Settings**, not on the list screen;
- `/external` shows **three separate lists** - one per service - plus an **All** view that merges
  them by MAL id. The merge is additive: it fills gaps, it does not hide disagreements;
- imports run **one service at a time**, plus import from an **XML/JSON file**;
- the **favourite** filter is hidden for now (MAL v2 has no favourites API; Shikimori keeps them
  outside user rates), but the filtering code is in place behind a constant;
- the status chips are shared across services for now, with a TODO for per-service sets;
- the app's own library stays independent from the external lists.

The MAL id is the shared key: AniList exposes it as `idMal`, Shikimori as `malId`, and it is MAL's
own media id. Shikimori's own anime id is a different number, so the id fields are never
interchanged.

## 2. Architecture

```
shared/
  types.ts             TrackerId ("anilist" | "shikimori" | "mal"), TrackerListEntry, tracking types
  trackers.ts          descriptor registry: name, site, availability, capabilities
  externalList.ts      merge of several services' entries into one row (pure, tested)

core/
  api/tracking.ts      dispatcher: per-tracker auth/list/import, one import at a time
  tracking/
    provider.ts        TrackerProvider contract (auth, catalog, list)
    session.ts         one encrypted session file per tracker
    http.ts            per-host JSON client: queue, rate gap, 429/Retry-After
    auth.ts            authorization-code flow, state, PKCE verifier, single-flight refresh
    list.ts            provider list -> TrackerListEntry
    import.ts          generic library import (tracker list or file)
    fileImport.ts      MAL XML / JSON export parsers (pure, tested)
    providers/
      shikimori.ts     REST v2 list, REST v1 catalog, GraphQL malId
      myanimelist.ts   REST v2, PKCE auth, refresh-token rotation
```

`tracker.ts` (the existing AniList orchestration) was not rewritten: AniList keeps its implicit
flow and push/link logic, and the new services plug in beside it. The DB and IPC contract were
already tracker-agnostic (`trackerLinks` is keyed by `(tracker, sourceId, animeId)`).

On the renderer side: the account cards live in `features/settings/TrackingSection.tsx`, the
External Lists screen in `pages/external.tsx` (with `components/FilterChip.tsx` shared with the
library), and the phone's entry into it in `features/profile/MobileProfileLayout.tsx`. Upstream
split the old `pages/settings.tsx` and `pages/profile.tsx` into those feature folders, so this is
where the tracking UI moved when `origin/main` was merged.

## 3. How it works

### 3.1 Sign-in

1. The person presses "Sign in with ..." in Settings -> External Lists.
2. The main process generates a random `state` (hex) and, for every service, a PKCE verifier. They
   are written to the tracker's session file before the browser opens, because Android may kill
   the app while the browser is in front.
3. Shikimori/MAL show their own login page. On desktop the page opens either in the system
   browser or in an in-app window (the "Sign in inside the app" switch), which watches for the
   redirect. On Android the system browser is used and the redirect comes back as a
   `hibiki://...-auth` deep link.
4. The redirect's `state` is checked against the stored one, the code is exchanged for tokens
   (MAL sends the PKCE verifier, Shikimori its client secret), the profile is fetched and stored.
5. Tokens live in `tracking/<tracker>.json`, encrypted through `secureStore` where available.

Refresh rules: an access token is refreshed shortly before it expires, or when the service
answers 401. Refreshes are **single-flight per tracker** and the new refresh token is persisted
before use - MAL rotates it and revokes the old one, so a concurrent double refresh could sign the
user out for a month. A losing refresh never overwrites the token a winning one stored. Only a
refused token (a failed refresh, or a 401 on any call - list, media, save, import) sets "sign in
again"; an expired `expiresAt` alone does not.

### 3.2 Lists

`tracking.list(tracker)` fetches the whole account list:

- AniList: `MediaListCollection` plus favourites, through the existing client;
- Shikimori: `/api/v2/user_rates?user_id=...`, then the anime details in batches of 50 and the
  MAL ids through GraphQL;
- MAL: `/users/@me/animelist` pages of 1000, following `paging.next`.

The renderer caches each service's list with react-query (`staleTime` 5 minutes), invalidated by
`tracking:changed` (sign-in, sign-out, import). The **All** tab merges the cached entries through
`shared/externalList.ts`:

- one row per MAL id (or per service id when the MAL id is unknown - never guessed from names);
- progress is the maximum;
- missing fields are filled from the other service;
- conflicting status/score keep the most recently updated entry, then the larger progress.

The row keeps every source, so the UI can show service badges and, on hover, what each service
says. Filtering by status, search and sorting (updated/title/score) happen in the renderer.

Card loading is lazy twice over: the grid mounts 48 cards, adds another page when a sentinel nears
the viewport, and each cover only downloads when its card is near the screen. A loaded-cover set
keeps posters from fading in again after a tab switch. The cards themselves use the library's
poster size and grid (5 columns on desktop, 3 on a phone).

Opening a card shows a sheet with its poster, synopsis and every service's own numbers. When
several services have the title, one is picked at the top, and the form writes **status, episodes
and score** back to it through the provider's `save` (AniList mutation, Shikimori user rate, MAL
`my_list_status`); the list is refreshed from the service afterwards.

The title page's tracker chip ("Synchronize") uses the same account data two ways: entries from
the account's own list (filterable, sharing the External Lists query cache) or a search. Picking
either links the app title to that media entry.

### 3.3 Imports

- Per tracker: fetch the account list, map each entry to a library category
  (`importedCategory`), match the title on the chosen source with the existing confidence rules
  (`matching.ts`), write the library row and a `trackerLinks` row.
- From a file: MAL XML export (`<myanimelist><anime>...`) or JSON in the shapes that circulate
  (MAL API `{ node, list_status }`, flat MAL-style arrays, Shikimori-style rates). Rows without a
  title are dropped; Shikimori's own ids are never used as MAL ids.
- One import at a time across all trackers, so no external server is hit by two runs at once.
- Shikimori requests are spaced ~700 ms (90 rpm), MAL ~1 s, each host with its own queue.

### 3.4 Caching layers

| Layer | What is cached | Lifetime | Invalidated by |
| --- | --- | --- | --- |
| Renderer (react-query) | account, per-service list, media details, links | lists 5 min stale, accounts 30 s; kept while the page is mounted | `tracking:changed` for that tracker; a save invalidates that tracker's list and the opened media |
| Main process - disk | the last list per tracker (`userData/tracking/lists/<tracker>.json`) | 12 h TTL | cleared on sign-out and after a new sign-in; `refresh` skips it; a save clears it |
| Main process - memory | one in-flight list fetch per tracker | until the fetch settles | - |
| Sessions | token, refresh token, user per tracker | until sign-out or a refused token | refresh / 401 |
| Images | Chromium's HTTP cache; loaded/failed cover sets in the renderer | browser-managed / session | a failed URL is not retried |

Every tracking query key comes from `trackingKeys`, rooted at `["tracking", tracker]`, so one
change event refreshes exactly one service's slice. The backend event carries the tracker id for
that reason.

The disk cache is what makes a restart free: the screen shows the stored list at once and the
service is only asked again after the 12-hour TTL or when the refresh button is pressed. A failed
refresh falls back to the stored list. The cache is per tracker and dropped when the account
changes, so one account never sees another's list.

Covers sit over the vector app mark (`HibikiMark`) until the picture has really loaded, so a slow
or broken image never flashes as an empty or broken frame. A URL that loaded once fades instantly
on a remount; one that failed keeps the mark instead of retrying on every render.

### 3.5 Safety rules kept

- Nothing is written to an external list by the import; it only reads.
- Progress is forward-only, a category is pushed only when it changed locally, and a manual link
  is never replaced (the existing AniList rules).
- MAL deletes treat 404 as "already gone".
- Shikimori's response is authoritative after a write: the server adjusts `episodes`/`status`
  itself.

## 4. Configuration

Build-time values, from the environment, a `.env` file, or `~/.gradle/gradle.properties`
(`scripts/buildSecret.ts`):

| Name | Needed for |
| --- | --- |
| `ANILIST_CLIENT_ID` | AniList sign-in |
| `MAL_CLIENT_ID` | MAL sign-in |
| `MAL_CLIENT_SECRET` | MAL, only if the registered client has a secret |
| `SHIKIMORI_CLIENT_ID` | Shikimori sign-in |
| `SHIKIMORI_CLIENT_SECRET` | Shikimori token exchange |

Registered redirect URIs: `hibiki://anilist-auth`, `hibiki://mal-auth`,
`hibiki://shikimori-auth` (plus whatever AniList has registered).

Without a client id the account card says the build has no key for that service. **A WebView login
alone is not enough**: the services' APIs only accept bearer tokens issued to an OAuth client.
Using the account without OAuth would mean driving the sites' internal web endpoints with session
cookies - fragile, dependent on their pages, and against their terms - so it was not done.

## 5. Verified

- `npm run typecheck` - clean.
- `npm test` (renderer) - 677 passed.
- `npm run test:main` - 489 passed, 18 skipped (all suites).
- Tracking/shared subset: 80 tests, including the merge, the XML/JSON parsers, the list-cache TTL and the sync planners.
- `npx vite build` - production bundle builds.

## 6. Not done yet

- The **sync button** between the lists (the merge function is ready; deciding which side wins for
  writes is not).
- Linking a list row to an app title for continuous sync (`trackerLinks.malId` column).
- Editing notes/text on an entry (the sheet writes status, episodes and score only).
- The favourite filter (needs Shikimori's favourites and cannot exist for MAL).
- Per-service status chips.

## 7. Commits on `dev`

- `78c6cac6` INIT: Anime list start dev
- `dbb48ed6` TRACKING: External Lists page, MAL and Shikimori auth and imports
- `363db2c1` TRACKING: External Lists screen, in-app sign-in for MAL/Shikimori, list and file imports
- `a23d293d` TRACKING: brand icons, lazy card loading and sign-in mode switch
- `d1ec3b06` DOCS: External Lists implementation summary and plan status
- `6b04ed64` ADD: External Lists entry sheet with status/progress/score editing and service icons
- `cc2ec02f` CHANGE: skip the MAL id lookup on Shikimori search to halve import requests
- `dd1a669c` CHANGE: tracker-scoped cache keys, single tracking subscription and list request deduplication
- `fb631663` CHANGE: keep tracker lists on disk so a restart does not refetch them
- `fd516809` ADD: vector app mark as the cover placeholder with session cover caches
- `d09c7e75` FIX: clear the external list cache and validate the backup before restoring
- `cac45317` FIX: refresh the entry number after saving and keep stale list fetches out of the cache
- `242f048e` ADD: tracker sync schema and pure list/app sync planners
- `1fdc4ad3` DOCS: sync design status and the tracker sync table name
- `f62ac616` FIX: portal the shared modal and raise dialog layers above the page
- `6f541bb7` FIX: keep the search spinner in place while it spins
- `450a8019` Merge origin/main into dev (upstream split settings/profile/sources into features)
- `d5274505` FIX: mark refused tokens on every tracker call, keep refresh races from overwriting tokens, merge every title and drop the dead lint script
- `fefe0d15` CHANGE: use the library's card size and grid on External Lists
