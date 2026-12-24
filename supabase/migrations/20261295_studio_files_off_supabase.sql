-- 1. Saved links now point at the studio's own server. Only links change; reverse by swapping the two addresses.
do $$
declare
  a constant text := 'https://kiynfcgdtmfcfmkgsyxo\.supabase\.co/storage/v1/object/public/(images|videos|chat-media)/';
  b constant text := 'https://thechantingstudio.in/api/files/public/\1/';
begin
  update public.studio_prompts set
    results = regexp_replace(results::text, a, b, 'g')::jsonb,
    "references" = regexp_replace("references"::text, a, b, 'g')::jsonb,
    generation = regexp_replace(generation::text, a, b, 'g')::jsonb
  where concat(results::text, "references"::text, generation::text) ~ a;
  update public.chat_messages set media_url = regexp_replace(media_url, a, b) where media_url ~ a;
end $$;

-- 2. No new files in Supabase Storage. Reading and deleting old files still works. Reverse by dropping these two policies.
create policy "no_new_files" on storage.objects as restrictive for insert to public with check (false);
create policy "no_changed_files" on storage.objects as restrictive for update to public using (false) with check (false);
