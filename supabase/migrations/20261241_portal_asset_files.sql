-- Portal contacts can open private studio-review files that belong to Hub asset versions shared with them
-- (images approved from the Workspace are stored there), not only deliverables.
drop policy if exists studio_review_portal_asset_read on storage.objects;
create policy studio_review_portal_asset_read on storage.objects for select to authenticated
using (
  bucket_id = 'studio-review'
  and exists (select 1 from public.portal_asset_versions v where v.url = 'storage://studio-review/' || objects.name)
);
