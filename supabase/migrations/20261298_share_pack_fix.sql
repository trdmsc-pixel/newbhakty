-- Sharing a pack with a client stopped with "asset_id is ambiguous". Same rules, the name now always means the chosen item.
CREATE OR REPLACE FUNCTION public.studio_share_handoff(p_project uuid, p_kind text, p_title text, p_approver uuid, p_items jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_variable
declare item jsonb; file_id uuid; asset_id uuid;
begin
 if not studio_os_is_owner() then raise exception 'Owner required'; end if;
 if p_approver is not null and not exists(select from studio_client_contacts c join studio_projects p on p.client_id=c.client_id where p.id=p_project and c.id=p_approver and c.is_portal_user and c.archived_at is null and c.portal_role in ('admin','approver')) then raise exception 'Choose a project approver'; end if;
 if jsonb_array_length(p_items)>80 or length(p_items::text)>60000 then raise exception 'Pack is too large'; end if;
 for item in select * from jsonb_array_elements(p_items) loop
  file_id:=(item->>'file')::uuid; asset_id:=(item->>'assetVersion')::uuid;
  if file_id is null and asset_id is null then raise exception 'Select a shared version for each item'; end if;
  if file_id is not null and not exists(select from studio_deliverables where id=file_id and project_id=p_project and shared_with_client and archived_at is null and (p_kind<>'delivery' or is_final)) then raise exception 'File is unavailable or not final'; end if;
  if asset_id is not null and not exists(select from studio_asset_versions v join studio_assets a on a.id=v.asset_id where v.id=asset_id and a.project_id=p_project and a.portal_visible and a.status<>'draft' and a.archived_at is null and v.archived_at is null) then raise exception 'Reference is not shared'; end if;
 end loop;
 insert into studio_handoffs(project_id,kind,title,approver,items) values(p_project,p_kind,trim(p_title),p_approver,p_items);
end $function$;

