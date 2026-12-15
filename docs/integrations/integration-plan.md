# List integration plan: Shikimori and MyAnimeList

Analysis of how to add the two trackers to Hibiki with the least risk to existing behaviour.
Companion to `shikimori-myanimelist.md` (API reference).

## Status (2026-12-15, `dev`)

Implemented: the tracker registry and `TrackerId`s, per-tracker encrypted sessions, the OAuth
authorization-code flow (state, PKCE for MAL, single-flight refresh), the Shikimori and MAL
providers (auth, catalog, list, entry read/write), the External Lists screen (per-service lists,
merged "All" view, filters, search, sort, lazy cards, a 12-hour disk cache) and imports (per tracker, and from MAL XML /
JSON files), plus a temporary in-app sign-in switch. What and why: see
`external-lists-implementation.md`.

Still to do: the sync button between lists, linking a list row to an app title
(`trackerLinks.malId`), favourites (Shikimori/MAL APIs), per-service chip sets, and editing an
entry's notes/text.

## 1. Recommendation in short

1. **Refactor first, without changing behaviour.** Extract a provider layer from `core/tracking`
   while AniList is the only provider, with tests proving nothing changed. Do not fork
   `tracker.ts` into three copies.
2. **Build the OAuth authorization-code flow (PKCE optional, refresh mandatory) once.** Both new
   trackers need it; AniList's implicit flow stays as a special case.
3. **Build both trackers as one milestone** if the goal is a single list screen with both services
   connected: their data models are compatible enough for that (see 4.7 and 5.4). Keep two
   separate adapters and land them one at a time - Shikimori first (audience fit: Russian-speaking
   users, Russian titles in its catalog, favourites and a real `rewatching` status), then
   MyAnimeList (cleaner API but refresh-token rotation and no favourites API).
4. **Keep orchestration provider-agnostic**: links, per-title queues, safety rules and import
   matching stay in one place; only transport, auth and field mapping live in provider modules.
5. **Do not share one HTTP queue across providers.** Each host gets its own rate limiter.

## 2. What the current architecture already gives us

- `trackerLinks` is keyed by `(tracker, sourceId, animeId)` and `remoteId` is a nullable integer
  (`src/core/db/schema.ts`), so numeric Shikimori and MAL ids fit without a migration.
- The IPC/API surface already passes `TrackerId` on every call (`src/shared/hibikiApi.ts`,
  `src/preload/index.ts`, `src/main/ipc/tracking.ts`).
- `core/tracking/rules.ts` (progress/status/favourite decisions) and `matching.ts` (title
  matching) are already provider-agnostic and fully tested.
- Sessions are stored per tracker path (`tracking/<tracker>.json`) and encrypted through
  `secureStore`; the path already derives from the tracker id.
- The renderer's react-query keys already include the tracker id (`lib/tracking.ts`).

What is AniList-shaped today:

- `tracker.ts` holds both orchestration and AniList session handling, with a module-level
  `TRACKER: TrackerId = "anilist"` and a single `sessionCache`.
- `anilist.ts` mixes transport, auth, status mapping and media conversion.
- `getAccount()` treats an expired `expiresAt` as `needsSignIn` - correct for AniList, wrong for
  trackers that can refresh their token.
- The per-title push queue is keyed by `sourceId/animeId` only; with several trackers it must be
  keyed by `tracker/sourceId/animeId`.
- UI components hardcode `"anilist"` (`TrackerLinkButton`, settings tracking section).

## 3. Provider differences that shape the design

| Concern | AniList | Shikimori | MyAnimeList |
| --- | --- | --- | --- |
| API style | GraphQL | REST v2/v1 (+ GraphQL) | REST v2 |
| OAuth | implicit (token in fragment) | authorization code (+ client secret) | authorization code + PKCE (`plain`) |
| Access token life | ~1 year | 1 day | 1 hour |
| Refresh token | none | yes | yes, rotated on every refresh |
| Client secret | none | required by the documented token call | none for a public PKCE client |
| Rate limit | 90 rpm | 5 rps / 90 rpm | not documented in the reference; be conservative |
| Anime id space | own id, exposes `idMal` | own id, GraphQL exposes `malId` | MAL id (canonical hub) |
| List entry identity | entry id | user rate id | anime id (`my_list_status`) |
| Statuses | 6 incl. repeating | 6 incl. rewatching | 5 + `is_rewatching` |
| Favourites | toggle mutation | favourites endpoints | no favourites API in v2 |
| Delete semantics | delete entry | delete rate (204) | delete by anime id, 404 if absent |
| Server-side surprises | - | saving changes status/episodes (see API doc) | refresh token rotation |

## 4. Target architecture

### 4.1 Layers

```
core/tracking/
  tracker.ts            orchestration: links, queues, push, import, account facade
  session.ts            per-tracker session store: load/save/encrypt, pending auth, refresh
  provider.ts           TrackerProvider interface + provider registry
  http.ts               small rate-limited JSON client factory (per host)
  rules.ts              unchanged (pure)
  matching.ts           unchanged, plus provider-aware name extraction
  providers/
    anilist.ts          GraphQL transport, implicit auth, status/media mapping
    shikimori.ts        REST transport, code auth, status/media mapping
    myanimelist.ts      REST transport, PKCE auth, refresh, status/media mapping
```

The orchestration layer never imports a provider by name; it asks the registry:

```ts
const provider = providerOf(tracker);
```

### 4.2 Provider interface (sketch)

```ts
export interface Tokens {
  accessToken: string;
  refreshToken?: string;
  /** Epoch ms; null when the provider does not tell. */
  expiresAt: number | null;
}

export interface ProviderEntry {
  status: TrackerStatus | null;
  progress: number;
  favourite: boolean;
  /** Provider handle needed for update/delete where the media id is not enough. */
  entryId?: number;
}

export interface ProviderMedia {
  id: number;
  malId?: number | null;
  title: string;
  altTitle: string | null;
  names: string[];
  year: number | null;
  format: string | null;
  episodes: number | null;
  coverUrl: string | null;
  url: string;
}

export interface TrackerProvider {
  readonly id: TrackerId;
  readonly name: string;
  readonly capabilities: {
    favourite: boolean;
    import: boolean;
    refresh: boolean;
  };

  // auth
  configured(): boolean;
  authorizeUrl(state: string, codeChallenge: string | null): string;
  parseRedirect(url: string): RedirectResult | null; // code | token | error | state
  exchangeCode(code: string, codeVerifier: string | null): Promise<Tokens>;
  refreshTokens(refreshToken: string): Promise<Tokens>;
  viewer(token: string): Promise<{ id: number; name: string; avatarUrl: string | null }>;

  // catalog
  search(token: string, query: string, limit: number): Promise<ProviderMedia[]>;
  media(token: string, id: number): Promise<ProviderMedia>;
  namesOfTitle(anime: AnimeTitle): string[]; // Shikimori includes russianName

  // list
  entry(token: string, mediaId: number): Promise<ProviderEntry | null>;
  save(token: string, mediaId: number, change: EntryChange): Promise<ProviderEntry | null>;
  setFavourite?(token: string, mediaId: number, favourite: boolean): Promise<void>;
  remove(token: string, mediaId: number): Promise<void>;
  library(token: string, viewerId: number): Promise<Array<ProviderMedia & { entry: ProviderEntry | null }>>;
}
```

Keep the interface this small. Do not expose every API endpoint - only what orchestration calls.

### 4.3 Session and auth

```ts
interface Session {
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number | null;
  user?: TrackerAccountUser | null;
  needsSignIn?: boolean;
  signInError?: string | null;
  /** Sign-in started here: state and PKCE verifier must survive the browser round trip. */
  pending?: { since: number; state: string; verifier?: string } | null;
}
```

- One session file per tracker; `sessionCache` becomes `Map<TrackerId, Session>`.
- `activeToken()`:
  1. return the token if it is valid;
  2. if it expires soon and a refresh token exists, refresh (single-flight per tracker) and
     persist the result **before** using it;
  3. only if refresh is impossible or fails with `invalid_grant`, set `needsSignIn`.
- `getAccount()` must stop reporting `needsSignIn` just because `expiresAt` passed - otherwise a
  MAL account would look expired every hour. `expiresAt` stays informational; `needsSignIn` is
  driven by the session flag only.
- Validate `state` on redirect for Shikimori/MAL; AniList keeps the existing `pendingSince`
  window because it echoes no state.
- MAL rotates refresh tokens: a concurrent double refresh can revoke the old token and lock the
  user out for a month. The single-flight guard is mandatory, and the new refresh token must be
  written before the next request starts.

### 4.4 HTTP and rate limiting

- `http.ts` exposes `createClient({ minGapMs, retry })` with a queue per provider instance.
- AniList keeps ~700 ms spacing (existing behaviour).
- Shikimori: 90 rpm is the binding limit -> ~700 ms spacing; honour `Retry-After` on 429.
- MAL: conservative ~1 rps, exponential backoff on 429/5xx, no retry on 404 for deletes.
- Never share a queue between providers: a Shikimori import must not delay an AniList push.

### 4.5 Orchestration changes

- `serialize()` keys become `${tracker}/${sourceId}/${animeId}`.
- `onLibraryChanged` and `onEpisodeWatched` iterate over signed-in trackers and enqueue one job
  per tracker; a failure of one tracker never blocks another.
- `removeFromList`, `setLink`, `getLink`, `search`, `importLibrary` already receive or imply a
  tracker; pass it down instead of the module constant.
- Import uses a `withToken()` helper so a long MAL import can refresh mid-run (access token is
  1 hour).
- `importLibrary` stays generic: `provider.library()` -> `importedCategory()` -> match on the
  source with the existing `findOnSource`.

### 4.6 Links and cross-tracker identity

- The shared key is the **MAL id**, not the record id. Shikimori's `target_id` is Shikimori's own
  anime id; its `malId` is a separate cross-reference to MAL. AniList exposes the same MAL id as
  `idMal`, and MAL's own media id is the MAL id.
- Store it with the link from the start: add a nullable `malId` column to `trackerLinks` (one
  migration) and fill it whenever the provider media carries one. A title linked on one tracker
  can then be pre-linked on the others by id instead of by title matching.
- This is the main simplification of the whole task: id matching is exact, while `matching.ts`
  has to stay conservative. Title matching remains only for titles where no provider knows the
  MAL id.
- It also lets AniSkip read the MAL id from any tracker link instead of querying AniList.
- Auto-linking stays per tracker; a manual pick is never replaced.

### 4.7 One list with both trackers

"One list with both services" should mean: one Hibiki library, one tracking screen, and writes
fanned out to every linked tracker - not one merged remote entry.

- **UI**: one screen, but one row/section per tracker. Remote entries can disagree (MAL at
  episode 5, Shikimori at 3), and merging them into a single status would hide that. Show each
  tracker's own status, progress and last-updated time.
- **Writes**: an explicit user action (category change, episode watched) fans out to all linked
  trackers, each through its own queue. Progress is forward-only per tracker, so a lagging tracker
  catches up on the next push without ever moving backwards.
- **Destructive actions**: remove/delete stays per tracker and asks which one, never fan-out.
- **Imports**: prefer importing one tracker at a time. If both are imported into the same library,
  dedupe by the matched source title and let the most recently updated remote entry win; report
  conflicts instead of silently overwriting. A Shikimori list is often a stale copy of MAL (5.4),
  so importing both can otherwise duplicate work and categories.
- **Cross-linking**: when a title is linked on one tracker, resolve the MAL id (AniList `idMal`,
  Shikimori GraphQL `malId`) and offer the counterpart on the other tracker. This is an id match,
  not title matching, so it is much more reliable - still show a confirmation when several
  Shikimori entries share one MAL id.

## 5. Per-provider specifics

### 5.1 AniList (refactor only)

- Move `anilist.ts` behind the provider interface; keep the implicit flow and the `idMal` helper.
- Existing `tracking/anilist.json` sessions must keep working (same path and JSON shape).

### 5.2 Shikimori

- Auth: code flow, `state`, client id + secret from `buildSecret` (`SHIKIMORI_CLIENT_ID`,
  `SHIKIMORI_CLIENT_SECRET`). A desktop app cannot keep a secret; treat it as public. Spike this
  early - if Shikimori rejects a public client, that is the only place a small backend would be
  justified.
- `User-Agent` must carry the application name; set something like `hibiki/<version>`.
- List: `GET/POST/PATCH/DELETE /api/v2/user_rates`, `GET /api/v1/users/whoami` for the viewer id.
- Catalog search: `GET /api/v1/animes?search=...&limit=50`.
- Matching: include `anime.russianName` for Shikimori - unlike AniList/MAL, its catalog holds
  Russian titles. `matching.ts` currently excludes Russian names on purpose; make name extraction
  provider-aware instead of changing the shared rule.
- After every write, use the returned rate (the server may adjust `episodes`/`status`).
- Never send `status=rewatching` casually: the server resets `episodes` to 0.
- Favourites: supported, but reading the current state needs a favourites lookup; start with
  write-only or a capability flag.

### 5.3 MyAnimeList

- Auth: code flow + PKCE (`plain`), `state`, public client (`MAL_CLIENT_ID`; `MAL_CLIENT_SECRET`
  only when the registered client has one).
- Refresh rotation as described in 4.3 - the highest-risk part of this phase.
- List: `GET /users/@me/animelist?fields=list_status&limit=1000&status=...`, follow
  `paging.next`; `PUT/DELETE /anime/{id}/my_list_status`.
- Map `rewatching` <-> `is_rewatching`; `planned` <-> `plan_to_watch`.
- Treat DELETE 404 as success (already gone).
- No favourites capability in v2; hide the favourite action in the UI for MAL.
- Details/search: `fields=alternative_titles,main_picture,media_type,start_date,num_episodes,my_list_status`.

### 5.4 Shikimori <-> MyAnimeList interoperability

Verified against the Shikimori source (`github.com/shikimori/shikimori`):

**True - data compatibility**

- Shikimori stores MAL ids for catalog entries: the `mal_id` field is part of
  `Types::Concerns::DbEntryFields` and is exposed by GraphQL for anime and manga. MAL is the
  canonical id hub (`AniList.idMal` <-> `Shikimori.malId` <-> MAL id).
  The values are a cross-reference, not a shared record id: Shikimori's own anime id (the
  `target_id` of its list API) is a different number from `malId`.
- Status vocabularies map one-to-one:

  | Shikimori | MAL |
  | --- | --- |
  | planned | plan_to_watch |
  | watching | watching |
  | rewatching | is_rewatching (on top of a status) |
  | completed | completed |
  | on_hold | on_hold |
  | dropped | dropped |

- Shikimori can import a MAL list export: `app/services/list_imports/parse_xml.rb` parses the
  `<myanimelist>` XML export, and `app/services/list_imports/xml_status.rb` maps the statuses. This
  is a one-time, manual import on the Shikimori website.

**False - API or sync compatibility**

- The APIs are not compatible: different OAuth flows, endpoints, payloads and id spaces (MAL
  media ids vs Shikimori media ids).
- There is no live two-way sync. Shikimori does not write back to MAL - the MAL code in its source
  is catalog data import (`app/services/db_import/*`, `app/workers/mal_parsers/*`), not list sync.
  After the one-time import, the two lists drift apart unless something keeps writing to both.
- Therefore Hibiki still needs two adapters; the unified list is fan-out from one local library.

## 6. UI plan

- Shared descriptor registry (`shared/trackers.ts`): id, display name, capabilities - used by both
  the main process and the renderer so nothing hardcodes a tracker.
- Settings: one card per tracker (account, sign in/out, import with a tracker selector), instead
  of the single AniList card. Translation keys become generic (`tracking.account.*`) with the
  tracker name as a parameter.
- Title page: one chip per connected tracker is noisy; use a single chip that opens a sheet with
  a section per tracker (linked media, entry status/progress, search/link/unlink, favourite where
  supported, remove). Fetch links with one query per signed-in tracker.
- "Import list" belongs to each tracker card; progress events already carry done/total.

## 7. Database

- MVP: no change. `trackerLinks` already stores a row per tracker.
- Optional later: `malId` bridge column, and making `skipTimes` read the MAL id from any tracker
  link instead of querying AniList.

## 8. Testing

- Per provider: status round-trip, media conversion, redirect parsing (state mismatch, error,
  wrong host), refresh expiry math, PKCE challenge.
- Session: single-flight refresh under two concurrent pushes; refresh failure sets `needsSignIn`;
  rotated refresh token is persisted.
- Import: paging (MAL `next`, Shikimori user_id mode), rate limiter spacing, token refresh in the
  middle, 404 delete tolerance.
- Matching: Shikimori with Russian titles; MAL alternative titles.
- Keep `rules.test.ts` green throughout the refactor.

## 9. Phases

| Phase | Scope | Size | Why | Status |
| --- | --- | --- | --- | --- |
| 0 | Provider layer + session map + queue keys, AniList only | M | Proves the abstraction with zero user risk | Done: per-tracker sessions, per-host HTTP queues |
| 1 | Code-flow auth framework (state, PKCE optional, refresh, redirect hosts) | M | Shared by both trackers | Done: `auth.ts`, in-app window on desktop, Android hosts |
| 2 | Shikimori adapter + malId bridge + settings card + import | L | Highest audience value; the bridge makes later trackers cheap | Done except the `malId` column; the merge itself is done |
| 3 | MyAnimeList adapter + card + import | M-L | Reuses phase 1; rotation risk | Done |
| 4 | Multi-tracker title sheet, linking rows to titles, AniSkip cleanup | M | UX polish | Not done |

Phases 2 and 3 can run as one milestone if the product goal is "one list with both services":
the auth framework is shared and the UI is the same screen with two rows. Land the adapters one
at a time anyway, so a failure is attributable to one provider. If only one is done first,
Shikimori is the better bet for the current Russian-speaking audience; MAL is better for global
reach.

## 10. Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| MAL refresh rotation locks the user out | High | Single-flight refresh, persist before use, tests |
| Shikimori client secret is extractable | Medium | Accept and document; spike whether a public client works |
| Shikimori rate limits slow imports | Medium | Per-host limiter; smaller import concurrency |
| MAL client registration/review delays | Medium | Start the registration early |
| Token expiring during a long import | Medium | `withToken()` refresh before each page |
| UI complexity with 3 trackers | Medium | Capability registry + one section per tracker |
| Shikimori server-side field changes | Low | Always use the response, never assume |
| MAL DELETE 404 on retry | Low | Treat 404 as already deleted |
| Both trackers imported into one library: duplicates and conflicting categories | Medium | Import one at a time, or dedupe by matched title preferring the newer `updated_at` |

## 11. What not to do

- Do not copy `tracker.ts` per provider - the safety rules and import matching must stay single
  source.
- Do not put `if (tracker === ...)` branches inside orchestration; put differences behind the
  provider interface or capability flags.
- Do not share one rate limiter across providers.
- Do not treat `expiresAt` as "signed out" once refresh tokens exist.
- Do not store tokens outside the encrypted session files, and never log them.
- Do not auto-link across trackers without the same confidence rules used today.
- Do not assume the two services are API-compatible or synced; only ids and statuses line up.
- Do not fan out destructive actions (remove/delete) across trackers.
