# Tracker sync design

How the app's own list and the external lists (AniList, Shikimori, MyAnimeList) are kept in step.
Companion to `external-lists-implementation.md` and `shikimori-myanimelist.md`.

Product decisions recorded 2026-12-15 (section 3); everything else is the proposed design.

## Status (2026-12-15, `dev`)

Stage 1 is implemented (`242f048e`): migration 0023 adds `tracker_links.mal_id`,
`tracker_links.tracking` and `tracker_sync_state`, and the pure planners `planListSync` /
`planAppSync` (with `priority.ts`) are covered by 22 tests.

Not written yet: applying a plan to the services, the preview UI, the AniList provider under the
same contract, pull marking episodes watched, the Tracking switch, and the outbox.

## 1. Scope and principles

- All three services go through one system. AniList is not a special case: it gets the same
  provider contract as MAL and Shikimori.
- Two separate syncs, never one button: **service <-> service** and **app <-> service**.
- Progress is never lowered. Nothing is ever deleted on a service by a sync.
- Every write run is previewed first (what will change, per title) and can be cancelled.
- One sync at a time across all trackers, like imports.

## 2. The two syncs

### 2.1 Service <-> service

1. Fetch the lists (two services, or all three), merge by MAL id (`shared/externalList.ts`).
2. Build a plan - a pure diff, no writes:
   `Frieren: Shikimori 10 -> 12 eps (MAL 12); status watching -> completed`.
3. Show the preview with per-row checkboxes.
4. Apply the checked rows one by one through each provider's own queue (Shikimori
   90 rpm, MAL ~1/s, AniList 90 rpm), with progress and cancel.
5. Re-read both lists and show a report.

### 2.2 App <-> service

- **Only manually linked titles** (`trackerLinks.linkedBy = "user"`). Auto-matched links are for
  display/import, not for writing to someone's account.
- **Push (app -> service)**: a finished episode or a category change goes to every linked service.
  The existing AniList rules (`rules.ts`) are reused; MAL/Shikimori get the same through
  `TrackerProvider.save`.
- **Pull (service -> app)**: updates the library category **and marks episodes watched** in the
  app's progress (the owner's decision), never lowering progress.
- **Tracking** switch on the title page. While it is on, watching an episode in the app pushes to
  that title's linked services automatically. Off means only explicit sync.

## 3. Conflict rules (decided)

| Field | Rule |
| --- | --- |
| Progress | Target is the maximum. 7 and 8 become 8 on both. Never lower. |
| Status | Priority: **dropped = on_hold > completed = rewatching > watching > planned**. Rewatching is compared as completed and on_hold as dropped; on a tie the exact label of the newer entry is kept. The winning status is written to every service. |
| Score | Compared in 0-10 (AniList scores converted from its account format). Copied only into an empty score, and only from a newer entry. When both have a score: if they differ by at most 1, the newer one wins; if they differ by more than 1, neither is overwritten. |
| Favourite | Only between services that have it (AniList, Shikimori). MAL v2 has no favourites API. |

Write order per title: **progress -> status -> score**, then re-read. Shikimori adjusts
`episodes`/`status` itself after a write, so its answer is authoritative.

## 4. Triggers

- **Refresh** button: forces a network fetch (bypasses the 12 h disk cache). Already exists.
- **Sync** button: plan -> preview -> apply.
- **Tracking** switch on the title page: continuous push while watching.
- Background/periodic sync: later, over the same plan.

## 5. Data model

```sql
ALTER TABLE tracker_links ADD COLUMN mal_id INTEGER;         -- the shared key
ALTER TABLE tracker_links ADD COLUMN tracking INTEGER NOT NULL DEFAULT 0; -- per link

-- `sync_state` itself is the device-sync table; this one is the trackers'.
CREATE TABLE tracker_sync_state (
  tracker        TEXT NOT NULL,
  remote_media   INTEGER NOT NULL,
  synced_at      INTEGER NOT NULL,
  -- the service's values at the last sync: the "base" of a three-way merge
  remote_progress INTEGER NOT NULL,
  remote_status   TEXT,
  remote_score    INTEGER,
  remote_updated  INTEGER,
  -- the app's values at the last sync; null for an unlinked title
  local_progress  INTEGER,
  local_category  TEXT,
  PRIMARY KEY (tracker, remote_media)
);
```

A later **outbox** table would make continuous writes survive a crash; the current per-title queue
is in memory.

## 6. Identity

- MAL id is the hub: AniList `idMal`, Shikimori `malId`, MAL's own media id.
- Service <-> service sync needs no app links at all.
- App <-> service sync needs a manual link. Auto-linking may suggest one, but a write requires the
  person's pick.
- Entries without a MAL id stay separate rows; names are never used to merge them.

## 7. Pull into the app

- Category from the merged status (`importedCategory`).
- Progress: write the missing episodes as watched in the app's progress store.
- Never lower what the app already has.
- Needs a decision on whether this creates history/XP/achievements (open questions).

## 8. Modules

```
core/tracking/sync/planListSync.ts   merged rows + sync state -> actions
core/tracking/sync/planAppSync.ts    local/remote/base -> push | pull | conflict
core/tracking/sync/apply.ts         runs a plan through providers (I/O, not unit-tested)
```

The planners are pure and tested against the rules in section 3 before anything writes.

## 9. Edge cases

- Shikimori `rewatching` resets episodes: never write it as part of a bulk sync.
- Setting `completed` may fill progress to the episode count (Shikimori) - plan that value first.
- AniList scores are 0-100 internally (or 0-10 by the user's format); convert to/from the app's
  0-10.
- MAL rotates its refresh token: single-flight refresh (already implemented).
- 429/5xx: back off and retry; auth errors stop the run and ask for sign-in.
- A cancelled run leaves the writes already made - they are idempotent (same values), so a rerun
  is safe.
- Two entries that disagree by more than a point on score stay as they are - visible, not hidden.

## 10. UI

- `/external`: the three service lists, the **Sync** button with its preview sheet, the **Refresh**
  button. Accounts stay in Settings.
- Title page: link state (per tracker), the **Tracking** switch, and the entries' status/progress.
- Settings: accounts and imports only.

## 11. Phases

1. Schema (`mal_id`, `tracking`, `sync_state`) + pure `planListSync` / `planAppSync` with tests.
2. AniList provider under the same contract, so all three services enter one plan.
3. Service <-> service apply + preview (AniList, MAL, Shikimori).
4. App -> service push with the Tracking switch.
5. Service -> app pull (category + watched episodes).
6. Outbox / background sync.

## 12. Resolved details

- **Pulled episodes are marked as real history**: watchProgress rows and a completed count in
  dailyActivity, with no invented watch time and no push back to the services (that would loop).
  XP and achievements then follow the app's normal stats path - AniList-tier unlocks record their
  XP exactly as they do for episodes watched in the player.
- **Scores are compared on a 0-10 scale**, converted per service. MAL and Shikimori are integers
  0-10. AniList uses the account's `scoreFormat` (read from the Viewer): reading `POINT_100` 85 →
  8.5, `POINT_5` 4 stars → 8, `POINT_3` 2 → ~6.7 (that format loses precision); writing 8 → 80
  (`POINT_100`), 8.0 (decimal), 8 (`POINT_10`), 4 stars (`POINT_5`), 2 (`POINT_3`, rounded). The
  app shows 0-10, rounded to an integer in its own field.
