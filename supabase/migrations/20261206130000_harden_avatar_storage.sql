-- Harden avatar storage: users may only write, overwrite and delete their own avatar objects.
--
-- Before this migration any signed-in user could upload anywhere in `recipient-avatars`, and
-- overwrite or delete any object in `avatars`. Ownership is now decided by the object path,
-- matching every naming convention the app has used:
--
--   recipient-avatars  <user id>/<anything>               current convention (recipient, self and
--                                                          imported photos all live in the owner's folder)
--                      recipient-<user id>-<anything>     legacy flat names (update/delete only)
--   avatars            user-<user id>-<anything>          personal account photo (current)
--                      <user id>/<anything>               folder convention (future-proof)
--
-- Both buckets stay public: images keep loading through their public URLs, which are served
-- without consulting RLS. Listing and API reads are limited to the owner's own objects, so a
-- signed-in user can no longer enumerate other people's photos.
--
-- Backward compatible: no objects are moved, renamed or deleted, and every existing file keeps
-- working. The size and type limits apply to new uploads only.

begin;

-- Drop the broad policies (production names carry a generated suffix; local mirrors do not).
drop policy if exists "Allow public read of recipient avatars 1lwutty_0" on storage.objects;
drop policy if exists "Allow users to upload recipient avatars 1lwutty_0" on storage.objects;
drop policy if exists "Allow public read of recipient avatars" on storage.objects;
drop policy if exists "Allow users to upload recipient avatars" on storage.objects;
drop policy if exists "Public avatar reads" on storage.objects;
drop policy if exists "Authenticated avatar uploads" on storage.objects;
drop policy if exists "Authenticated avatar updates" on storage.objects;
drop policy if exists "Authenticated avatar deletes" on storage.objects;

-- Re-runnable: drop the new policies before creating them.
drop policy if exists "Avatar owners can read their objects" on storage.objects;
drop policy if exists "Avatar owners can upload their objects" on storage.objects;
drop policy if exists "Avatar owners can update their objects" on storage.objects;
drop policy if exists "Avatar owners can delete their objects" on storage.objects;

-- Read (needed for upsert and for the owner's own list/download calls).
create policy "Avatar owners can read their objects"
  on storage.objects for select to authenticated
  using (
    (bucket_id = 'recipient-avatars' and (
      name like (select auth.uid())::text || '/%'
      or (name like 'recipient-' || (select auth.uid())::text || '-%' and position('/' in name) = 0)
    ))
    or (bucket_id = 'avatars' and (
      (name like 'user-' || (select auth.uid())::text || '-%' and position('/' in name) = 0)
      or name like (select auth.uid())::text || '/%'
    ))
  );

-- Upload: only the current conventions; legacy flat recipient names cannot be created anymore.
create policy "Avatar owners can upload their objects"
  on storage.objects for insert to authenticated
  with check (
    (bucket_id = 'recipient-avatars' and name like (select auth.uid())::text || '/%')
    or (bucket_id = 'avatars' and (
      (name like 'user-' || (select auth.uid())::text || '-%' and position('/' in name) = 0)
      or name like (select auth.uid())::text || '/%'
    ))
  );

-- Overwrite (upsert): the object must be the user's before and after the update.
create policy "Avatar owners can update their objects"
  on storage.objects for update to authenticated
  using (
    (bucket_id = 'recipient-avatars' and (
      name like (select auth.uid())::text || '/%'
      or (name like 'recipient-' || (select auth.uid())::text || '-%' and position('/' in name) = 0)
    ))
    or (bucket_id = 'avatars' and (
      (name like 'user-' || (select auth.uid())::text || '-%' and position('/' in name) = 0)
      or name like (select auth.uid())::text || '/%'
    ))
  )
  with check (
    (bucket_id = 'recipient-avatars' and (
      name like (select auth.uid())::text || '/%'
      or (name like 'recipient-' || (select auth.uid())::text || '-%' and position('/' in name) = 0)
    ))
    or (bucket_id = 'avatars' and (
      (name like 'user-' || (select auth.uid())::text || '-%' and position('/' in name) = 0)
      or name like (select auth.uid())::text || '/%'
    ))
  );

create policy "Avatar owners can delete their objects"
  on storage.objects for delete to authenticated
  using (
    (bucket_id = 'recipient-avatars' and (
      name like (select auth.uid())::text || '/%'
      or (name like 'recipient-' || (select auth.uid())::text || '-%' and position('/' in name) = 0)
    ))
    or (bucket_id = 'avatars' and (
      (name like 'user-' || (select auth.uid())::text || '-%' and position('/' in name) = 0)
      or name like (select auth.uid())::text || '/%'
    ))
  );

-- New uploads: images only, at most 5 MB (the limit the app already enforces in the browser).
-- SVG is excluded because it can carry script.
update storage.buckets
set file_size_limit = 5242880,
    allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif']
where id in ('avatars', 'recipient-avatars');

commit;
