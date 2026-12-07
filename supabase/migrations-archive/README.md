# Archived migrations (never applied, never to be applied)

The Supabase CLI reads only `supabase/migrations/`. Files here are kept for history and are
ignored by `supabase start`, `db reset`, `db push` and `migration list`.

## `20261017130000_cleanup_legacy_gift_feedback.sql`

**Status.** Retired on 2026-12-07.
- It was never applied to production.
- It is not in production's migration history (`supabase_migrations.schema_migrations`).
- It must **not** be marked applied, and must **not** be run.

**What it does.** It is data-only: no DDL, no table drop. It deletes rows from
`public.recipient_gift_feedback` that `20261017120000_unify_saved_gifts_feedback` had copied into
`public.recipient_gift_feedback_archive`. It then aborts if any rows remain, or if any archived
"converted" row has no matching saved gift.

**Why it was retired.**
1. **It would fail in production.** On 2026-12-07 production had 65 legacy feedback rows: 30
   converted, 30 discarded and 5 duplicates. 2 of the converted rows point at saved gifts that no
   longer exist, so its own safety check raises an exception and the transaction rolls back.
2. **The data is still in use.** The legacy table backs live features. Emptying it would silently
   remove people's like/dislike history. These routes still read and write it:
   - `src/app/api/recipients/[recipientId]/feedback/route.ts`
   - `src/app/api/recipients/[recipientId]/feedback/summary/route.ts`
   - `src/app/api/recipients/[recipientId]/suggestions/[suggestionId]/feedback/route.ts`
3. **Leaving it in `supabase/migrations/` blocks normal deployments.** `supabase db push` would try
   to apply it with every later migration, fail, and stop the push.

**Archiving it is schema-neutral.** This was verified on 2026-12-07 on an isolated local Supabase
stack (GoTrue v2.199.0, the same version as production). Replaying the migration folder with and
without this file produced identical catalog fingerprints: 572 objects (tables, columns,
constraints, indexes, functions, triggers, policies, grants). `supabase db reset` and
`supabase db push --dry-run` work without it, and no other migration references it.

**Future cleanup (optional, not scheduled).** Retiring the legacy table needs its own change:
1. Move the three feedback routes to `recipient_saved_gift_ideas` / the archive table.
2. Decide what happens to the 2 converted rows whose saved gifts were deleted.
3. Then write a **new** migration with a new timestamp. Do not revive this file.

Until then, keep `recipient_gift_feedback` and its data.

## Related fix made at the same time

`supabase/migrations/202502XX_add_recipient_saved_gift_ideas.sql` was renamed to
`20250218120000_add_recipient_saved_gift_ideas.sql`. The content is byte-identical.

The CLI skipped the old name because it doesn't match `<timestamp>_name.sql`. As a result, a fresh
local database failed at `20261016230000`, which needs that table. Production already has the table
with identical columns, constraints, indexes, policies and grants. The deploy runbook therefore
marks this version applied with `migration repair`; it is never run against production.
