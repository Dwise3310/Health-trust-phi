-- Sure Health · 20 · restrict public media bucket uploads
-- Both buckets remain public-read for their intended image assets.
-- Upload constraints are enforced by Storage, not only by the browser UI.

update storage.buckets
set file_size_limit = 5242880,
    allowed_mime_types = array[
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'image/avif'
    ]::text[]
where id = 'avatars';

update storage.buckets
set file_size_limit = 2097152,
    allowed_mime_types = array[
      'image/png',
      'image/svg+xml'
    ]::text[]
where id = 'branding';

do $verify$
declare
  avatar_limit bigint;
  branding_limit bigint;
  avatar_types text[];
  branding_types text[];
begin
  select file_size_limit, allowed_mime_types
  into avatar_limit, avatar_types
  from storage.buckets where id = 'avatars';

  select file_size_limit, allowed_mime_types
  into branding_limit, branding_types
  from storage.buckets where id = 'branding';

  if avatar_limit <> 5242880 or not ('image/jpeg' = any(avatar_types))
     or not ('image/png' = any(avatar_types)) then
    raise exception 'Avatar bucket upload restrictions were not applied';
  end if;

  if branding_limit <> 2097152 or not ('image/png' = any(branding_types))
     or not ('image/svg+xml' = any(branding_types)) then
    raise exception 'Branding bucket upload restrictions were not applied';
  end if;
end;
$verify$;
