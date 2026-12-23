# nirjan.net

## Media diary

Log activity and short reviews in Popfeed. Write independent long-form reviews in Sveltia. The site renders local files only: no PDS credentials, tracking apps or metadata services are needed to read or build it.

The sync owns only `popfeed-` files under `src/content/media/`, `src/content/log/` and `public/media/covers/`. Edit those records upstream, not here. Each viewing has a separate log, even for the same movie. Changes and removals affect the current site, not historical public Git commits. Do not publish private material.

- `/log` shows activity by local calendar day, newest first. Each date links to that entry.
- `/movies`, `/tv`, `/books` and `/music` list titles, including ones without entries. Each title has its own history.
- `/reviews` includes linked Popfeed reviews alongside Markdown. Current reading progress and watched episodes are separate from dated diary entries.

### Editing files directly

The filename without `.yml` is the permanent ID. A title can change without changing its ID. Use lowercase letters, numbers, hyphens and underscores. Keep both folders flat.

`src/content/media/a-room.yml`:

```yaml
kind: books
title: A Room of One’s Own
creator: Virginia Woolf
year: 1929
genres: [Essay]
pages: 112
```

Only `kind` and `title` are required. Kinds are `movies`, `tv`, `books` and `music` (albums). `pages` is for books only. An optional `cover` points to an existing image under `/media/covers/` in `public/`. `identifiers` can store external IDs as quoted strings. The site makes no catalog requests.

`src/content/log/2026-12-20-a97bcd31.yml`:

```yaml
media: a-room
date: "2026-12-20"
status: progress
page: 38
thoughts: Read the opening chapter again.
```

Use a date plus eight hexadecimal characters for a manual diary filename. `date` is the day of the activity, not necessarily the day it was recorded. Optional `createdAt` (UTC) orders entries on the same day, with the filename breaking ties.

- Status: `started`, `progress`, `paused`, `dropped` or `finished`. Add `page` for a book or `season` and optionally `episode` for TV. Season 0 is for specials.
- `finished` refers to the episode, season or whole title selected. Leave both TV numbers blank to finish the series. Another finish of the same thing counts as a repeat.
- `rating` is optional, from 0 to 10 in half points. The latest whole-title rating stays on the shelf; episode and season ratings stay with those entries.

Use Node 24 and pnpm 9. Run `pnpm dev` for local editing, `node --test tests/library.test.ts` for diary behavior and `pnpm build` to validate references and generate the site.