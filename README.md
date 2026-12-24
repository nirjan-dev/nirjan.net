# nirjan.net

## Media diary

Log films on Letterboxd, books on Hardcover, TV and albums on Popfeed. Write independent long-form reviews in Sveltia. Astro fetches activity at build time. Visitors never contact the services. No worker or automated Git commits.

### Movies

Use **Log** on [Letterboxd](https://letterboxd.com/nirjan/) with a watched date. Connect the account in Filmfeed and import history once. Check that new watches arrive in Filmfeed before troubleshooting the website: a rebuild reads the public Eurosky repository, not Letterboxd. Filmfeed sync may require opening the app. No PDS password or separate movie store is needed.

The diary shows dated viewings, ratings, rewatches and linked written reviews. The movie shelf also includes watched films without dates and the public watchlist. Custom lists are excluded. Two viewings on the same day are separate unless explicitly paired in `src/content/overlaps.json`. Each pair hides the specified copy only while its original exists and the copy still has the recorded CID. This never changes the PDS.

### Books

Confirm permission to publish your own activity under [Hardcover’s API rules](https://github.com/hardcoverapp/hardcover-docs/blob/main/src/content/docs/api/Getting-Started.mdx#commercial-api-use). Create a [scoped API key](https://hardcover.app/account/api/keys/new) with `read:me:content` and `read:library:public`. In Vercel, select the site, **Settings**, **Environment Variables**, **Production**. Save the `hc_pat_` token as sensitive `HARDCOVER_TOKEN` and set `HARDCOVER_PUBLISH=true`. Keep credentials out of PR previews. Until enabled, Hardcover stays off the site. No StoryGraph or Popfeed books are imported.

Only public books from a public account appear. Astro loads changed books, checks for removals and visibility changes on every build, and keeps ratings and reviews on the title rather than duplicating them across rereads. To refresh catalog-only edits, clear the build cache.

### TV and music

Use Popfeed for TV shows, seasons, episodes and albums. Astro checks the public Eurosky repository revision on each build. It reuses an unchanged library and reconciles additions, edits and removals when the revision changes.

### Artwork and refresh

If you have permission to republish artwork, set `POPFEED_COVERS=true` for movies, TV and albums, `HARDCOVER_COVERS=true` for books. Check [Hardcover’s takedown requirements](https://github.com/hardcoverapp/hardcover-docs/blob/main/src/content/docs/api/Getting-Started.mdx#public-data-warning) first. Covers are optional; not all entries have an image. Keep tokens and local settings in `.env`, never in `PUBLIC_` variables.

New activity appears on the next build. In Vercel **Settings**, **Git**, **Deploy Hooks**, create a [deploy hook](https://vercel.com/docs/deploy-hooks) for `main`. Save the full URL as the repository Actions secret `VERCEL_DEPLOY_HOOK`. **Refresh media diary** requests a build daily at 23:32 UTC (05:17 Kathmandu) and supports **Run workflow** on `main`. A green run confirms Vercel accepted the job; check the deployment for the build result.

- `/log` shows activity by local calendar day, newest first. Each date links to that entry.
- `/movies`, `/tv`, `/books` and `/music` list titles, including ones without entries. Each title has its own history.
- `/reviews` includes dated reviews alongside Markdown. Reviews without a publication date appear only on the title page. Reading progress and watched episodes are separate from dated diary entries.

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

Use Node 24 and pnpm 9. Run `pnpm dev` for local editing, `node --test tests/*.test.ts` for diary and import behavior and `pnpm build` to refresh media, validate references and generate the site.