# 0006. SQLite migrations

Status: Accepted. Recorded 2026-12-01 from code comments; the decisions predate this record. Decision 6 added 2026-12-31.

## Context

Traders' data lives in one `bun:sqlite` file on the instance's volume. AGENTS.md records the rules everyone needs: migrations are numbered entries in `MIGRATIONS`, tracked in `user_version`; add a new one, never edit a shipped one; tables are STRICT, with foreign keys on. This record covers how `migrate` runs them and the connection settings, all in `src/server/db/database.ts`.

## Decisions

### 1. A build refuses a database newer than itself

If `user_version` is higher than the number of migrations the build knows, `migrate` throws instead of opening it: an older build against a newer file would read columns it doesn't know about wrongly, or drop them. Where: `migrate`.

### 2. A table is changed by rebuilding it

SQLite can't change a `CHECK` constraint in place. Migration 2 (Moxfield as a list source) creates `lists_new` with the same columns in the same order, copies the rows (`INSERT … SELECT *`), drops `lists`, renames, and recreates its indexes. Where: `MIGRATIONS`.

### 3. Migrations run with foreign keys off, and are checked before they commit

Dropping a table that others refer to, with foreign keys on, would delete every referring row (`ON DELETE CASCADE`): rebuilding `lists` would empty `list_cards`. So, as SQLite's own procedure for rebuilding a table says, `migrate` turns foreign keys off for the run (the pragma can't change inside a transaction), runs each migration in its own transaction, and fails that migration if `PRAGMA foreign_key_check` finds rows pointing at nothing. The previous setting is restored afterwards. Where: `migrate`.

### 4. WAL journal mode

Searches read the database while the list refresher writes it; in WAL mode the writer doesn't block readers. `busy_timeout` is 5 s. Where: `openDatabase`.

### 5. Comments inside a shipped migration's SQL are frozen with it

A migration string is never edited once shipped, comments included. A comment there that goes out of date stays; the current meaning belongs in the code that reads the column, or in a later migration.

### 6. A deleted row's id is never given out again

A plain `INTEGER PRIMARY KEY` gives the highest id out again once its row is deleted. A page left open, or a job already running, could then act on a different row: approve a list nobody looked at, ban another person, or save one list's cards under another. So `users`, `lists` and `watches` have `AUTOINCREMENT` ids since migration 14, which keeps the last id given in SQLite's own `sqlite_sequence` table. Tables whose ids never leave the database (`searches`, `clicks`, the channels' offers and posts) don't need it.

## Consequences

- A rebuild has to list every column in the same order (for `SELECT *`), and recreate the table's indexes; check `foreign_key_check` passes in a test.
- Rolling back a deploy that ran a new migration fails at start until the newer build is back (or the file is restored).
- Known out-of-date comment: migration 1's `edited_at` says only ManaBox gives an edit date, but the Moxfield parser (`src/server/lists/parsers/moxfield.ts`) sets `editedAt` too. Migration 2's rebuilt `lists` has no column comments.
