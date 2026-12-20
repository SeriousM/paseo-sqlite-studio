# SQLite Studio for Paseo

I look at SQLite files most days and got tired of leaving Paseo to do it. So this is a plugin that
puts a database browser in the sidebar: schema tree, row grid, read-only SQL console, exports, and
row editing when you ask for it.

The daemon does all the database work through `node:sqlite`. Only results cross the wire, which is
why a multi-gigabyte file opens right away and why a database on a remote host behaves the same as
one sitting next to you.

Up front: I used AI to write a good part of the code and to help with the docs. The ideas, the
feature list and the trade-offs are mine. Read the source like any third-party code, especially
before you turn on editing.

## Screens

Open a database from the sidebar entry: type a path, start from a recent workspace, or pick a
recent file.

![Open panel with the path field, recent workspaces, a directory listing and recents](assets/screenshot-open.png)

Or click a `.db` file in a workspace's file explorer and it opens as a tab.

![A database opened as a file tab beside the workspace file explorer](assets/screenshot-file-tab.png)

Data and structure:

| Data | Structure |
| --- | --- |
| ![Data grid with the schema tree beside it](assets/screenshot-data.png) | ![Columns, indexes, foreign keys and the DDL for a table](assets/screenshot-structure.png) |

The read-only SQL console, and exports to a file on the daemon:

| SQL | Export |
| --- | --- |
| ![Grouped query results with statement history below](assets/screenshot-sql.png) | ![Export dialog with formats and the target file](assets/screenshot-export.png) |

Row editing, once you switch it on for that file:

![Row editor for one product with a changed stock value](assets/screenshot-edit.png)

Attach a table to a prompt, so the agent gets its schema and a few sample rows:

![Attachment picker listing tables, then the attached table in the composer](assets/screenshot-attach.png)

## What it does

- Opens `.db`, `.sqlite`, `.sqlite3`, `.db3`, `.s3db` and `.gpkg` files: type a path, use the file
  browser (it starts from your recent workspaces) or pick from recents.
- Schema tree for tables, views, virtual tables with their shadow tables, indexes and triggers,
  with counts per group.
- Drag the edge of the schema tree to resize it (80 to 640 px); the width is kept per daemon.
  Contributed by heshiming.
- Per-object structure: columns with declared type and affinity, `NOT NULL`, defaults, primary key
  position, uniqueness, generated and hidden columns; index origin and columns; foreign keys with
  their actions; the original DDL.
- Virtualized row grid with sorting, global search and per-column filters (`=`, `≠`, `<`, `≤`,
  `>`, `≥`, `contains`, `not contains`, `starts with`, `ends with`, `is empty`, `is not empty`,
  `is NULL`, `is not NULL`).
- Full cell view: long text scrolls, blobs show as base64 with their size, `NULL` is not an empty
  string.
- SQL console with history and saved queries; `Mod+Enter` runs, rebindable in Settings → Shortcuts.
  Export a result as CSV, TSV, JSON, JSONL, Markdown, SQL inserts or HTML. An export you walk away
  from ends with a Paseo notification.
- Insert, update and delete rows after you enable editing for that database. Open a cell and pick
  Edit row, or click the pencil in the row gutter; the form opens on the column you clicked.
- Archive check: archiving a workspace waits for your confirmation while an export writes into it or
  one of its databases is open for editing.
- Attachment source that puts a table's schema, keys and sample rows into a composer prompt.
- Read-only agent tools `sqlite_schema` and `sqlite_query`, attached to every agent whose provider
  accepts plugin tools (pi and omp do). Switch them off in the plugin's settings.

## How it works

Databases open read-only. If another process holds a write lock, the plugin copies the file to a
snapshot in the daemon's temp directory, says so in the header and reads the copy. Editing stays
off until you enable it for a specific path; that setting is remembered.

Slow or unpredictable statements run in a worker thread as a job you can cancel, so one bad query
doesn't freeze the rest of the panel.

## Install

```sh
paseo plugin add git:SeriousM/paseo-sqlite-studio
```

Or from a checkout:

```sh
paseo plugin install /absolute/path/to/this/repository
```

Plugins run trusted and unsandboxed with the daemon user's access to the machine, files included.
Read the source before installing.

## Requirements

- Paseo 0.22.0 or later, on the daemon and in the app.
- Node 22.13 or newer on the daemon host. The desktop app bundles a suitable runtime; a daemon from
  npm or Docker uses the Node on that machine. The plugin says clearly when `node:sqlite` is
  missing.

## Development

```sh
pnpm install
pnpm typecheck
pnpm test
node tools/make-fixtures.mjs scratch   # sample databases for manual checks
paseo plugin reload paseo-sqlite-studio
```

`scratch/` holds generated databases and screenshots, and is not committed.

The listing images come from a throwaway daemon with demo data: `tools/make-demo.mjs` builds the
database, `tools/capture-media.mjs` drives the web app (its header lists the setup) and
`node tools/check-media.mjs` checks the result. The icon source is `assets/icon.svg`.
`pnpm-workspace.yaml` exempts the current Paseo SDK release from pnpm's minimum-release-age policy,
otherwise a freshly published version gets rejected on a clean install.

## Releasing

1. Bump `version` in `package.json` and the number in "Public now".
2. Commit, tag `vX.Y.Z`, push the branch and the tag.
3. `gh release create vX.Y.Z` so every version has a release page.
4. Open a registry submission for the new commit: listings pin a commit and do not bump themselves.

## Public now

The repository is public and this is the 1.2.1 release. I built the thing I wanted, so it follows my
own habits first. Bug reports and patches are welcome, keep them to the point.

## Layout

```
index.client.tsx     app entry: screen, sidebar item, actions and keys, file panel, attachment source, settings
index.server.ts      daemon entry: RPCs, job subscription, agent tools, archive check, notifications
client/              React Native surfaces
server/              engine, introspection, queries, exports, mutations, jobs
shared/              Zod contracts, value encoding, settings, attachment definition
tests/               engine, schema, query, job, mutation, and attachment tests
```

## License

MIT
