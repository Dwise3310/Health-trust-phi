-- Sure Health · 31 · accept official hospital logo formats
-- The branding bucket previously allowed only PNG and SVG, which rejected
-- valid JPEG/JPG and WebP files from the hospital's logo pack.

update storage.buckets
set file_size_limit = 5242880,
    allowed_mime_types = array[
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/avif',
      'image/svg+xml'
    ]::text[]
where id = 'branding';

do $verify$
declare
  size_limit bigint;
  allowed text[];
begin
  select file_size_limit, allowed_mime_types
  into size_limit, allowed
  from storage.buckets
  where id = 'branding';

  if size_limit <> 5242880
     or not ('image/jpeg' = any(allowed))
     or not ('image/png' = any(allowed))
     or not ('image/webp' = any(allowed))
     or not ('image/svg+xml' = any(allowed)) then
    raise exception 'Branding bucket logo formats were not updated';
  end if;
end;
$verify$;
