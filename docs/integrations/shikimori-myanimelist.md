# Shikimori and MyAnimeList API documentation

Reference for the list-integration work (user rates / anime list) in Hibiki. Written in English to
match the rest of the repository.

Collected 2026-12-15 from the official MyAnimeList API reference, the archived Shikimori API
documentation (shikimori.one refuses non-browser requests, so the Wayback Machine copy was used),
and the public Shikimori source code (github.com/shikimori/shikimori).

---

## 1. Current state in the Hibiki repository

There is no integration documentation for Shikimori or MyAnimeList in the repository yet - only
code and comments:

| Location | What is there |
| --- | --- |
| `src/shared/types.ts:780` | Tracking section: `TrackerId = "anilist"`, comment "AniList now, MyAnimeList later". Shared types `TrackerAccount`, `TrackerMedia`, `TrackerLink`, `TrackerImportReport`, and `TrackerStatus` (`watching \| planned \| completed \| dropped \| on_hold \| rewatching`). |
| `src/core/tracking/tracker.ts` | All AniList tracking logic: session, title links, progress/status pushes, library import. Comments at the top state the safety rules (forward-only, never delete, auto-link only on a confident match). |
| `src/core/tracking/anilist.ts` | AniList HTTP client (GraphQL). `idMal` from AniList is already used to find the MAL id for AniSkip. |
| `src/core/tracking/matching.ts` | Title matching between a source and a tracker (pure and testable). |
| `src/core/tracking/rules.ts` | Rules for category-to-status transitions and forward-only progress. |
| `src/core/api/tracking.ts` | `only(tracker)` currently allows only `"anilist"`; every call already takes a `TrackerId`, so MAL/Shikimori can join without changing the renderer API shape. |
| `src/core/skipTimes.ts` | MAL id is resolved through AniList `idMal` (cached in the renderer under `hibiki-mal-ids`). |

Key takeaway: the database (`trackerLinks`, `tracker` column) and the IPC contract are already
tracker-agnostic. A new tracker needs: an extended `TrackerId`, a module implementing the same
functions, a branch in `only()`, redirect handling in the deep-link handlers, and UI changes.

---

## 2. Shikimori API

### 2.1 Overview

- Base URL: `https://shikimori.one` (HTTPS only).
- API versions: GraphQL (recommended), REST v2, and the outdated REST v1.
- Rate limits: **5 requests per second / 90 requests per minute**.
- A `User-Agent` header with the OAuth application's name is required. Do not mimic a browser;
  requests without a proper `User-Agent` may get the IP banned.
- Unauthorized error: `401 {"error":"invalid_token","error_description":"The access token is invalid","state":"unauthorized"}`.

### 2.2 OAuth2

Register an application at `https://shikimori.one/oauth/applications`.

1. Authorization Code request (redirect the user to):

```
https://shikimori.one/oauth/authorize?client_id=CLIENT_ID&redirect_uri=REDIRECT_URI&response_type=code&scope=
```

2. Exchange the code for tokens:

```bash
curl -X POST "https://shikimori.one/oauth/token" \
  -H "User-Agent: APPLICATION_NAME" \
  -F grant_type="authorization_code" \
  -F client_id="CLIENT_ID" \
  -F client_secret="CLIENT_SECRET" \
  -F code="AUTHORIZATION_CODE" \
  -F redirect_uri="REDIRECT_URI"
```

3. The access token expires after **1 day**. Refresh it with:

```bash
curl -X POST "https://shikimori.one/oauth/token" \
  -H "User-Agent: APPLICATION_NAME" \
  -F grant_type="refresh_token" \
  -F client_id="CLIENT_ID" \
  -F client_secret="CLIENT_SECRET" \
  -F refresh_token="REFRESH_TOKEN"
```

4. Use the token as `Authorization: Bearer ACCESS_TOKEN`.

Writing to the list requires the **`user_rates`** OAuth scope (checked by
`Api::V2::UserRatesController`).

### 2.3 Current user

- `GET /api/v1/users/whoami` - brief info about the current user. The OAuth guide shows the same
  call as `GET /api/users/whoami`.
- `GET /api/v1/users/:id` - user profile (`is_nickname=1` looks the user up by nickname).
- `GET /api/v1/users/:id/info` - brief info.

### 2.4 User rates (the list): REST v2

Base path: `/api/v2/user_rates`.

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/v2/user_rates` | List rates. Filters: `user_id`, `target_id`, `target_type` (`Anime` or `Manga`), `status`, `page`, `limit` (max 1000). With `user_id` set, pagination and `limit` are ignored. `target_id` requires `target_type`. Without `user_id`, `target_id`, or `target_type` the request fails. Multiple values can be comma-separated (up to 10). |
| GET | `/api/v2/user_rates/:id` | Show one rate. |
| POST | `/api/v2/user_rates` | Create a rate - or update the existing one for the same `user_id` + `target_id` + `target_type`. Body: `user_rate{ user_id, target_id, target_type, status, score, episodes, chapters, volumes, rewatches, text }`. Requires the `user_rates` scope. |
| PATCH/PUT | `/api/v2/user_rates/:id` | Update: `user_rate{ status, score, episodes, chapters, volumes, rewatches, text }`. |
| POST | `/api/v2/user_rates/:id/increment` | Increment episodes (anime) or chapters/volumes (manga) by 1. |
| DELETE | `/api/v2/user_rates/:id` | Delete the rate. Returns `204 No Content`. |

Response example (`GET /api/v2/user_rates`):

```json
[
  {
    "id": 13,
    "user_id": 23456789,
    "target_id": 12,
    "target_type": "Anime",
    "score": 0,
    "status": "completed",
    "rewatches": 0,
    "episodes": 0,
    "volumes": 0,
    "chapters": 0,
    "text": null,
    "text_html": "",
    "created_at": "2022-11-26T17:19:28.708+03:00",
    "updated_at": "2022-11-26T17:19:28.708+03:00"
  }
]
```

### 2.5 Legacy v1 list endpoints

Still served, but the v2 endpoints above are preferred:

- `GET /api/v1/users/:id/anime_rates` - a user's anime list. Params: `page`, `limit` (max 5000),
  `status`, `censored=true` (hide hentai/yaoi/yuri).
- `GET /api/v1/users/:id/manga_rates` - the same for manga.
- `GET/POST/PATCH/PUT/DELETE /api/v1/user_rates...` - marked deprecated.
- `DELETE /api/v1/user_rates/:type/cleanup` - delete the entire list and its history (`type`:
  `anime` or `manga`).
- `DELETE /api/v1/user_rates/:type/reset` - reset all scores to 0.

### 2.6 Anime catalog

Base path: `/api/v1/animes`.

- `GET /api/v1/animes` - list/search. `limit` max 50, `page`. Key params: `search`, `ids`,
  `exclude_ids`, `kind`, `status`, `season` (e.g. `summer_2017`, `2016`, `2014_2016`, `199x`),
  `score` (minimal), `duration`, `rating`, `genre` / `genre_v2` (ids), `studio`, `franchise`,
  `censored=true|false`, `mylist` (status in the current user's list), `order`.
  - Most params accept comma-separated lists, negation with `!`, and combined modes
    (`season=2016,!summer_2016`).
  - `order` values: `id`, `id_desc`, `ranked`, `kind`, `popularity`, `name`, `aired_on`,
    `episodes`, `status`, `random`, `ranked_random`, `ranked_shiki`, `created_at`,
    `created_at_desc` (`ranked_*` are marked for removal).
- `GET /api/v1/animes/:id` - full profile.
- `GET /api/v1/animes/:id/roles`, `/similar`, `/related`, `/screenshots`, `/franchise`,
  `/external_links`, `/topics` (`page`, `limit`, `kind`, `episode`).
- `GET /api/v1/animes/search` - deprecated, use the list endpoint with `search`.
- `GET /api/v1/animes/:id/videos` - deprecated, use the Videos API.
- `GET /api/v1/animes/neko` - minimal catalog dump (id, genre ids, episodes, duration, year,
  franchise).

List item shape (`AnimeSerializer`):

```
id, name, russian, image { original, preview, x96, x48 }, url, kind, score,
status, episodes, episodes_aired, aired_on, released_on
```

### 2.7 Favourites

- `POST /api/v1/favorites/:linked_type/:linked_id(/:kind)` - add a favourite.
  `linked_type` is one of `Favourite.linked_type` values; `kind` is required for `Person`.
- `DELETE /api/v1/favorites/:linked_type/:linked_id` - remove.
- `POST /api/v1/favorites/:id/reorder` - change position.

### 2.8 GraphQL

- Endpoint: `https://shikimori.one/api/graphql` (documentation: `https://shikimori.one/api/doc/graphql`).
- Shikimori recommends GraphQL over REST v2/v1 where possible.
- The schema exposes `Anime.malId` (`Types::Concerns::DbEntryFields`), which is a direct bridge to
  the MyAnimeList id used by MAL itself and by AniList's `idMal`. It is a cross-reference, not a
  shared record id: Shikimori's own anime `id` (the `target_id` of its list API) is a different
  number.
- Also exposed: `Anime.userRate`, `UserRate` types. Mutations are limited (`Types::MutationType`),
  so list writes are safer through REST v2.

### 2.9 Data model notes

From `app/models/user_rate.rb` (public source):

```
status: planned=0, watching=1, completed=2, on_hold=3, dropped=4, rewatching=9
score: 0..10 (0 = no score)
episodes/volumes/chapters: 0..9999
text: up to 4096 characters
```

The server mutates neighbouring fields on save (`UserRate#smart_process_changes`):

- status `completed` sets `episodes` to the title's episode count;
- status `rewatching` resets `episodes` to 0;
- `episodes == total episodes` automatically marks the title `completed`;
- `episodes` going from 0 to a positive number sets `watching`;
- `episodes` going back to 0 sets `planned`;
- a score outside 0..10 is clamped, a blank score becomes 0.

Therefore, always re-read the response after a write instead of assuming only the sent fields
changed.

---

## 3. MyAnimeList API

### 3.1 Overview

- Base URL: `https://api.myanimelist.net/v2` (the version is part of the path).
- The API is officially in beta; the version is bumped only for backwards-incompatible changes.
  Adding endpoints, optional params, new response fields, or changing `*_formatted` contents are
  considered compatible.
- Paginated responses:

```json
{
  "data": [ { } ],
  "paging": { "previous": "https://xxx", "next": "https://xxx" }
}
```

- Date formats: ISO 8601 date-time (`2015-03-02T06:03:11+00:00`), date (`2017-10-23`, `2017-10`,
  `2017`), time (`01:35`).
- Error format:

```json
{ "error": "invalid_token", "message": "token is invalid" }
```

- Common status codes: `400` invalid parameters, `401` invalid/expired token, `403` (e.g. DoS
  detection), `404` not found.
- Common list params: `limit`, `offset`.
- Field selection: `fields=a,b,c` and nested `fields=my_list_status{priority,comments}`.
- NSFW content is hidden by default; control it with `nsfw=true|false`.

### 3.2 Authentication

- OAuth2 **Authorization Code Grant with PKCE**. Only the `plain` code-challenge method is
  supported; `code_challenge` must be 43-128 characters.
- Access token lifetime: **1 hour**. Refresh token lifetime: **1 month**.
- Register a client at `https://myanimelist.net/apiconfig`.
- Client-only auth (search/details without a user): header `X-MAL-CLIENT-ID: <client_id>`.
- User auth: `Authorization: Bearer <access_token>`, scope `write:users`.
- The API reference's auth summary also lists an implicit flow, but the official authorization
  guide documents Authorization Code + PKCE - use the latter.

Authorization request:

```
GET https://myanimelist.net/v1/oauth2/authorize?
  response_type=code&client_id=...&state=...&redirect_uri=...
  &code_challenge=...&code_challenge_method=plain
```

Token request (client credentials via HTTP Basic, or `client_id`/`client_secret` in the body):

```http
POST https://myanimelist.net/v1/oauth2/token
Content-Type: application/x-www-form-urlencoded

client_id=...&client_secret=...&grant_type=authorization_code
&code=...&redirect_uri=...&code_verifier=...
```

Response:

```json
{ "token_type": "Bearer", "expires_in": 2415600, "access_token": "...", "refresh_token": "..." }
```

Refresh: `grant_type=refresh_token&refresh_token=...` with the same client authentication.
An expired token answers `401` with `WWW-Authenticate: Bearer error="invalid_token"`.

### 3.3 Anime endpoints

| Method | Path | Params | Notes |
| --- | --- | --- | --- |
| GET | `/anime` | `q`, `limit` (max 100), `offset`, `fields` | Search. Auth: user token or `X-MAL-CLIENT-ID`. |
| GET | `/anime/{anime_id}` | `fields` | Details. `fields` includes `id,title,main_picture,alternative_titles,start_date,end_date,synopsis,mean,rank,popularity,num_list_users,num_scoring_users,nsfw,created_at,updated_at,media_type,status,genres,my_list_status,num_episodes,start_season,broadcast,source,average_episode_duration,rating,pictures,background,related_anime,related_manga,recommendations,studios,statistics`. |
| GET | `/anime/ranking` | `ranking_type` (required), `limit` (max 500), `offset`, `fields` | `ranking_type`: `all`, `airing`, `upcoming`, `tv`, `ova`, `movie`, `special`, `bypopularity`, `favorite`. |
| GET | `/anime/season/{year}/{season}` | `sort` (`anime_score` or `anime_num_list_users`), `limit` (max 500), `offset`, `fields` | Seasons: `winter` (Jan-Mar), `spring` (Apr-Jun), `summer` (Jul-Sep), `fall` (Oct-Dec). |
| GET | `/anime/suggestions` | `limit` (max 100), `offset`, `fields` | Suggested anime for the authorized user; empty for a new user. User token required. |

### 3.4 Anime list endpoints

| Method | Path | Params | Notes |
| --- | --- | --- | --- |
| GET | `/users/{user_name}/animelist` | `status`, `sort`, `limit` (default 100, max 1000), `offset` | `user_name` may be `@me`. `status`: `watching`, `completed`, `on_hold`, `dropped`, `plan_to_watch`. `sort`: `list_score`, `list_updated_at`, `anime_title`, `anime_start_date`, `anime_id` (under development). |
| PUT | `/anime/{anime_id}/my_list_status` | form body, see below | Adds or updates the entry; only sent fields are changed. The reference sometimes labels it PATCH, but the documented sample uses PUT. Requires `write:users`. |
| DELETE | `/anime/{anime_id}/my_list_status` | - | Removes the entry. Returns `404` when it was not on the list - be careful with retries. |

PUT body (`application/x-www-form-urlencoded`):

```
status: watching | completed | on_hold | dropped | plan_to_watch
is_rewatching: boolean
score: 0..10
num_watched_episodes: integer
priority: 0..2
num_times_rewatched: integer
rewatch_value: 0..5
tags: string
comments: string
```

Example:

```bash
curl 'https://api.myanimelist.net/v2/anime/17074/my_list_status' \
  -X PUT -d status=completed -d score=8 -d num_watched_episodes=3 \
  -H 'Authorization: Bearer YOUR_TOKEN'
```

The entry itself is returned by details/list when `fields=my_list_status` is requested (nested
fields work, e.g. `my_list_status{priority,comments}`).

### 3.5 Manga endpoints

| Method | Path | Params | Notes |
| --- | --- | --- | --- |
| GET | `/manga` | `q`, `limit` (max 100), `offset`, `fields` | Search. |
| GET | `/manga/{manga_id}` | `fields` | Details (same field style as anime, plus `num_volumes`, `num_chapters`, `authors`, `serialization`). |
| GET | `/manga/ranking` | `ranking_type` (required), `limit` (max 500), `offset`, `fields` | Types: `all`, `novels`, `oneshots`, `doujin`, `manhwa`, `manhua`, `bypopularity`, `favorite`. |

### 3.6 Manga list endpoints

| Method | Path | Params | Notes |
| --- | --- | --- | --- |
| GET | `/users/{user_name}/mangalist` | `status`, `sort`, `limit` (max 1000), `offset` | `status`: `reading`, `completed`, `on_hold`, `dropped`, `plan_to_read`. `sort`: `list_score`, `list_updated_at`, `manga_title`, `manga_start_date`, `manga_id` (under development). |
| PUT | `/manga/{manga_id}/my_list_status` | form body | Fields: `status`, `is_rereading`, `score`, `num_volumes_read`, `num_chapters_read`, `priority`, `num_times_reread`, `reread_value`, `tags`, `comments`. Statuses: `reading`, `completed`, `on_hold`, `dropped`, `plan_to_read`. |
| DELETE | `/manga/{manga_id}/my_list_status` | - | `404` when absent. |

### 3.7 User

- `GET /users/@me` - own profile (`fields`, e.g. `anime_statistics`). Only `@me` is accepted for
  the user id on this endpoint.

### 3.8 Forum

| Method | Path | Params |
| --- | --- | --- |
| GET | `/forum/boards` | - |
| GET | `/forum/topics` | `board_id`, `subboard_id`, `limit` (max 100), `offset`, `sort` (only `recent`), `q`, `topic_user_name`, `user_name` |
| GET | `/forum/topic/{topic_id}` | `limit` (max 100), `offset` |

### 3.9 Status field reference

```
MAL anime: watching, completed, on_hold, dropped, plan_to_watch  (+ is_rewatching)
MAL manga: reading, completed, on_hold, dropped, plan_to_read    (+ is_rereading)
```

---

## 4. Mapping onto Hibiki

### 4.1 Status mapping

| Hibiki (`TrackerStatus`) | Shikimori | MAL |
| --- | --- | --- |
| `watching` | `watching` | `watching` |
| `planned` | `planned` | `plan_to_watch` |
| `completed` | `completed` | `completed` |
| `dropped` | `dropped` | `dropped` |
| `on_hold` | `on_hold` | `on_hold` |
| `rewatching` | `rewatching` | `is_rewatching: true` (plus the current status) |

### 4.2 Minimal change plan

1. `src/shared/types.ts`: `TrackerId = "anilist" | "shikimori" | "myanimelist"`.
2. Split `core/tracking/tracker.ts` into a shared layer plus `anilist.ts` / `shikimori.ts` /
   `myanimelist.ts`, each implementing the same interface (`getAccount`, `beginSignIn`, `signOut`,
   `getLink`, `search`, `setLink`, `removeFromList`, `setFavourite`, `importLibrary`).
3. `src/core/api/tracking.ts`: replace `only()` with a tracker registry.
4. Deep-link redirects: `handleTrackingRedirect` currently knows only `hibiki://anilist-auth`.
   Add schemes/hosts for the new trackers (and Android intent filters).
5. Sessions: one file per tracker (`tracking/<tracker>.json`, already encrypted through
   `secureStore`).
6. UI: settings and the title page must show multiple trackers (they currently assume one).

### 4.3 Cross-tracker matching

The MAL id is the shared key: AniList exposes it as `idMal`, Shikimori GraphQL as `malId`, and it
is MAL's own media id. The record ids stay per service (Shikimori's `target_id`, AniList's entry
id, MAL's anime id), and `trackerLinks` (keyed by `tracker + sourceId + animeId`) keeps a separate
link per tracker. Because the MAL id is exact, a link made on one tracker can pre-fill the others
without title matching.

### 4.4 Safety rules to keep

From `tracker.ts` - especially important for MAL, where DELETE is irreversible:

- progress moves forward only; never delete without an explicit user action;
- push a status only when the local category actually changed;
- auto-link only on a near-certain match; never overwrite a manual pick;
- MAL: retrying a DELETE for an entry that is already gone returns 404 - do not retry blindly;
- Shikimori: re-read the rate after PUT/PATCH, because the server adjusts `episodes` and `status`.

---

## 5. Sources

- MAL API reference: https://myanimelist.net/apiconfig/references/api/v2
- MAL authorization: https://myanimelist.net/apiconfig/references/authorization
- Shikimori API doc: https://shikimori.one/api/doc
  (archived: https://web.archive.org/web/20241227003207/https://shikimori.one/api/doc)
- Shikimori OAuth guide: https://shikimori.one/oauth
  (archived: https://web.archive.org/web/20251109100139/https://shikimori.one/oauth)
- Shikimori source (public since 2022): https://github.com/shikimori/shikimori
  - `app/controllers/api/v2/user_rates_controller.rb`
  - `app/controllers/api/v1/{animes,users,user_rates,favorites}_controller.rb`
  - `app/models/user_rate.rb`
  - `app/serializers/anime_serializer.rb`
  - `app/graphql/types/concerns/db_entry_fields.rb`
