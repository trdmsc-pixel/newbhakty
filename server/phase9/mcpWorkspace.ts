import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

const recordViews = {
  assets: { table: 'studio_assets', columns: 'id,project_id,kind,name,description,status,current_version_id,approved_version_id,downloadable,portal_visible,updated_at', date: 'created_at', project: 'project_id', archived: true },
  deliverables: { table: 'studio_deliverables', columns: 'id,project_id,gate_id,title,version,shared_with_client,is_final,updated_at', date: 'created_at', project: 'project_id', archived: true },
  approvals: { table: 'studio_approvals', columns: 'id,project_id,entity_type,entity_id,entity_name,version_id,decision,created_at', date: 'created_at', project: 'project_id', archived: false },
  client_uploads: { table: 'studio_client_uploads', columns: 'id,project_id,client_id,name,size,mime,created_at', date: 'created_at', project: 'project_id', archived: true },
  mail_threads: { table: 'studio_email_threads', columns: 'id,project_id,client_id,subject,last_from,last_message_at,needs_reply', date: 'last_message_at', project: 'project_id', archived: true },
  inbox: { table: 'studio_inbox_items', columns: 'id,source,matched_client_id,matched_project_id,status,suggested_action,received_at', date: 'received_at', project: 'matched_project_id', archived: true },
} as const;
const sections = ['assets', 'deliverables', 'approvals', 'client_uploads', 'mail_threads', 'inbox'] as const;
const list = z.object({ section: z.enum(sections), project_id: z.uuid().optional(), limit: z.number().int().min(1).max(50).default(25), offset: z.number().int().min(0).max(50000).default(0) }).strict();
const assetEdit = z.object({ id: z.uuid(), expected_updated_at: z.iso.datetime({ offset: true }), name: z.string().trim().min(1).max(160).optional(), description: z.string().max(4000).nullable().optional() }).strict();
const tool = <T extends z.ZodType>(name: string, description: string, schema: T, read: boolean) => ({
  name, description, inputSchema: z.toJSONSchema(schema, { io: 'input', target: 'draft-07', unrepresentable: 'any' }),
  annotations: { readOnlyHint: read, destructiveHint: !read, openWorldHint: false },
});
export const MCP_WORKSPACE_TOOLS = [
  tool('studio_list_workspace_records', 'Read scoped metadata for assets, deliverables, approvals, client uploads, mail threads, or inbox. Optional Studio OS project ID and bounded pagination. Does not include raw correspondence, private file URLs, attachments, or integration credentials.', list, true),
  tool('studio_update_internal_asset_description', 'Edit the name or description of an internal draft asset. Use its exact ID and updated_at. Does not publish, change media, or modify a client-visible asset.', assetEdit, false),
];
export async function callMcpWorkspace(sb: SupabaseClient, name: string, input: unknown) {
  if (name === 'studio_list_workspace_records') {
    const parsed = list.safeParse(input);
    if (!parsed.success) throw new Error('Choose a supported section and valid pagination.');
    const a = parsed.data;
    const cfg: { table: string; columns: string; date: string; project: string; archived: boolean } = recordViews[a.section];
    let query = sb.from(cfg.table).select(cfg.columns).order(cfg.date, { ascending: false, nullsFirst: false }).order('id').range(a.offset, a.offset + a.limit);
    if (cfg.archived) query = query.is('archived_at', null);
    if (a.project_id) query = query.eq(cfg.project, a.project_id);
    const result = await query;
    if (result.error) throw new Error('Studio OS could not read this section.');
    const rows = result.data || [];
    return { section: a.section, rows: rows.slice(0, a.limit), next_offset: rows.length > a.limit ? a.offset + a.limit : null };
  }
  if (name === 'studio_update_internal_asset_description') {
    const parsed = assetEdit.safeParse(input);
    if (!parsed.success || (parsed.data.name === undefined && parsed.data.description === undefined)) throw new Error('Provide the asset ID, current updated_at and at least one editable field.');
    const { id, expected_updated_at, ...patch } = parsed.data;
    const result = await sb.from('studio_assets').update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', id).eq('updated_at', expected_updated_at).is('archived_at', null).eq('status', 'draft').eq('portal_visible', false)
      .select('id,project_id,name,description,updated_at').maybeSingle();
    if (result.error) throw new Error('Studio OS could not update the draft asset.');
    if (!result.data) throw new Error('No matching internal draft asset, or it changed since you read it.');
    return { updated: true, record: result.data };
  }
  throw new Error('Unknown workspace tool.');
}
