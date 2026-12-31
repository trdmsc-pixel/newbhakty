-- Owner-only personal documents. Review and apply through the normal migration path.
-- Never attach these objects to studio_assets or any client portal record.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('studio-owner-documents','studio-owner-documents',false,5242880,array['application/pdf']);

-- Defense in depth: even a future permissive policy cannot grant storage access
-- to this bucket to public/anon/authenticated users. Only the server service
-- role, which bypasses RLS, may access it after owner verification.
create policy owner_documents_server_only on storage.objects as restrictive
for all to public
using (bucket_id <> 'studio-owner-documents')
with check (bucket_id <> 'studio-owner-documents');
