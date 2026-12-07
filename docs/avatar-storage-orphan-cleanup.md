# Historical avatar orphan cleanup (not run)

Before the avatar storage hardening (`supabase/migrations/20261206130000_harden_avatar_storage.sql`),
replacing or removing a photo, deleting a recipient, and deleting an account left the old image in
storage. New code removes a user's own unused photos as they go and cleans up on account deletion.
Files left behind earlier are still there. This note describes how to review and remove them. **It
has not been run against production.** Removing storage objects cannot be undone, so run it only
with explicit approval and after taking a backup.

## Read-only inventory (production, 2026-12-06)

| Bucket              | Referenced by a profile | Not referenced (orphan candidates) |
| ------------------- | ----------------------- | ---------------------------------- |
| `avatars`           | 1 object (968 kB)       | 2 objects (1.7 MB)                 |
| `recipient-avatars` | 6 objects (11 MB)       | 13 objects (44 MB)                 |

Every object belongs to an existing account. 18 of the `recipient-avatars` objects use the legacy
flat name `recipient-<owner user id>-<timestamp>.<ext>`.

## 1. Review candidates (read only)

Run in the SQL editor. The query only reads data.

```sql
set default_transaction_read_only = on;
with refs as (
  select avatar_url as url from public.recipient_profiles where avatar_url is not null
  union
  select avatar_url from public.profiles where avatar_url is not null
)
select o.bucket_id, o.name, o.owner_id, o.created_at, (o.metadata->>'size')::bigint as bytes
from storage.objects o
where o.bucket_id in ('avatars', 'recipient-avatars')
  and o.created_at < now() - interval '1 day'          -- skip uploads still being saved
  and not exists (
    select 1 from refs
    where refs.url like '%/storage/v1/object/public/' || o.bucket_id || '/' || o.name
  )
order by o.bucket_id, o.created_at;
```

Check the list by hand. In particular, look for any URL that may still be cached in an open
browser tab or an email.

## 2. Back up, then remove (needs approval)

1. Download the listed objects (Dashboard → Storage, or `supabase storage cp` with the service role)
   and keep them for at least 30 days.
2. Remove them **through the Storage API**, not by deleting rows from `storage.objects` (that would
   leave the files in the underlying bucket). For example, with the service role on a trusted
   machine:

   ```ts
   await admin.storage.from(bucket).remove(paths); // in batches of 100
   ```

3. Re-run the query in step 1. It should return no rows older than a day.

## Ongoing behavior (already implemented)

- **Photo replaced or removed:** in Settings, recipient editing, or the self profile, the previous
  file is removed once no profile of the same user references it.
- **Recipient deleted:** its photo is removed. This includes an imported recipient's copied photo.
- **Account deleted:** every object in the user's own paths is removed before the auth user. These
  are `<user id>/…` in both buckets, `recipient-<user id>-…`, and `user-<user id>-…`. Photos other
  people imported from this user's shared profile live in the importers' folders and are kept.
- **Cleanup failures** never block the user action. They are logged, and the worst case is an orphan
  that this procedure can clear later.
