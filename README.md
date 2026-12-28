# nirjan.net

## Writing

Use Sveltia **Blog posts**, **Notes** or **Reviews** to write in Markdown.
Only the note body is required for a quick note; titles are optional. Insert
images in the body. Saving a draft opens or updates a **public** GitHub PR.
Check the preview and choose **Publish** to merge. Dates determine order,
not publication time. To remove an entry, choose **Delete** in the editor options,
review the pending deletion and confirm it. Git history is not erased.

Under **Pages**, edit Home, About or Now. Home includes the introduction,
links and **These days**. Use `[text](/path)` for inline links.

For a standalone review, select Film, TV, Book or Album. Search **Diary title**
to optionally link it to a public work of the same medium. Both pages link
to each other. A review survives removal of its diary title. Edit imported
reviews in the source app, not in Sveltia.

## Media diary

Log films on Letterboxd, books on Hardcover, TV and albums on Popfeed. Write independent long-form reviews in Sveltia. Astro fetches activity at build time. Visitors never contact the services. No worker or automated Git commits.

### Movies

Use **Log** on [Letterboxd](https://letterboxd.com/nirjan/) with a watched date. Connect the account in Filmfeed and import history once. Check that new watches arrive in Filmfeed before troubleshooting the website: a rebuild reads the public Eurosky repository, not Letterboxd. Filmfeed sync may require opening the app. No PDS password or separate movie store is needed.

The diary shows dated viewings, ratings, rewatches and linked written reviews. The movie shelf also includes watched films without dates and the public watchlist. Custom lists are excluded. Two viewings on the same day are separate unless explicitly paired in `src/content/overlaps.json`. Each pair hides the specified copy only while its original exists and the copy still has the recorded CID. This never changes the PDS.

### Books

Confirm permission to publish your own activity under [Hardcover’s API rules](https://github.com/hardcoverapp/hardcover-docs/blob/main/src/content/docs/api/Getting-Started.mdx#commercial-api-use). Create a [scoped API key](https://hardcover.app/account/api/keys/new) with `read:me:content` and `read:library:public`. In Vercel, select the site, **Settings**, **Environment Variables**, **Production**. Save the `hc_pat_` token as sensitive `HARDCOVER_TOKEN` and set `HARDCOVER_PUBLISH=true`. Keep credentials out of PR previews. Until enabled, Hardcover stays off the site. No StoryGraph or Popfeed books are imported.

Only public books from a public account appear. Astro checks removals, visibility, titles, ratings and review metadata on every build. Ratings and reviews belong to the title, not each reread. Clear the build cache for stale author or artwork details, or edits where Hardcover didn't update the timestamp.

### TV and music

Use Popfeed for whole TV shows, seasons and albums. Episode activity is not published and never counts as a finished season or show. Astro checks the public Eurosky repository revision on each build. It reuses an unchanged library and reconciles additions, edits and removals when the revision changes.

### Artwork and refresh

If you have permission to republish artwork, set `POPFEED_COVERS=true` for movies, TV and albums, `HARDCOVER_COVERS=true` for books. Check [Hardcover’s takedown requirements](https://github.com/hardcoverapp/hardcover-docs/blob/main/src/content/docs/api/Getting-Started.mdx#public-data-warning) first. Covers are optional; not all entries have an image. Keep tokens and local settings in `.env`, never in `PUBLIC_` variables.

New activity appears on the next successful build. The private n8n workflow requests a Vercel build of `main` at 05:17 Kathmandu time. Use **Refresh now** for an earlier update. `/media/refresh.json` reports when the deployed site was built; a deploy hook acknowledgement alone does not confirm publication.

- `/log` shows activity by local calendar day, newest first. Each date links to that entry.
- `/movies`, `/tv`, `/books` and `/music` list titles, including ones without entries. Each title has its own history.
- `/reviews` includes dated reviews alongside Markdown. Imported reviews without a publication date appear only on the title page.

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

- Status: `started`, `progress`, `paused`, `dropped` or `finished`. Add `page` for a book or `season` for TV. Season 0 is for specials.
- `finished` refers to the season or whole title selected. Leave `season` blank to finish the series. Another finish of the same thing counts as a repeat.
- `rating` is optional, from 0 to 10 in half points. The latest whole-title rating stays on the shelf; season ratings stay with their entries.

Use Node 24 and pnpm 9. Run `pnpm dev` for local editing, `node --test tests/*.test.ts` for diary and import behavior and `pnpm build` to refresh media, validate references and generate the site.