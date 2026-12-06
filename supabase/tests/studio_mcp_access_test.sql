-- Run after 20261252 in a disposable database. All fixtures roll back.
begin;
do $$
declare
  s text[];
  target constant text := 'https://example.invalid/api/mcp';
begin
  if has_table_privilege('anon','public.studio_mcp_access_tokens','SELECT') or
     has_table_privilege('authenticated','public.studio_mcp_access_clients','UPDATE') or
     has_function_privilege('authenticated','public.studio_mcp_access_exchange(text,text,text,text,text,text,text)','EXECUTE') or
     has_function_privilege('anon','public.studio_mcp_access_decide(text,text,text[],text)','EXECUTE') then
    raise exception 'unexpected direct access to authorization storage';
  end if;
  insert into public.studio_mcp_access_clients(id,name,provider,redirect_uri,auth_method)
    values ('test-connector','Test connector','chatgpt','https://example.invalid/callback','none');
  insert into public.studio_mcp_access_requests(id,client_id,state,challenge,resource,requested_scopes,expires_at)
    values ('test-request','test-connector','test-state','right-challenge',target,array['workspace.read','finance.read'],now()+interval '5 minutes');
  if public.studio_mcp_access_decide('test-request','test-code',array['finance.write'],'owner-fixture') then
    raise exception 'consent must not expand requested scopes';
  end if;
  if not public.studio_mcp_access_decide('test-request','test-code',array['workspace.read'],'owner-fixture') then
    raise exception 'could not approve the reduced scope';
  end if;
  if public.studio_mcp_access_decide('test-request','another-code',array['finance.read'],'owner-fixture') then
    raise exception 'consent was reusable';
  end if;
  if public.studio_mcp_access_exchange('test-connector',target,'test-code','wrong-challenge',null,'access-a','refresh-a') is not null or
     public.studio_mcp_access_exchange('test-connector',target||'/different','test-code','right-challenge',null,'access-a','refresh-a') is not null then
    raise exception 'exchange accepted invalid PKCE or resource';
  end if;
  s := public.studio_mcp_access_exchange('test-connector',target,'test-code','right-challenge',null,'access-a','refresh-a');
  if s is distinct from array['workspace.read'] then raise exception 'unexpected grant %', s; end if;
  if public.studio_mcp_access_exchange('test-connector',target,'test-code','right-challenge',null,'access-c','refresh-c') is not null then
    raise exception 'code replay accepted';
  end if;
  s := public.studio_mcp_access_exchange('test-connector',target,null,null,'refresh-a','access-b','refresh-b');
  if s is distinct from array['workspace.read'] then raise exception 'refresh did not preserve scope'; end if;
  if public.studio_mcp_access_exchange('test-connector',target,null,null,'refresh-a','access-c','refresh-c') is not null or
     public.studio_mcp_access_exchange('test-connector',target,null,null,'refresh-b','access-d','refresh-d') is not null then
    raise exception 'refresh replay did not invalidate the active grant';
  end if;
end $$;
rollback;
