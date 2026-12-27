/** The client portal's read-only views. Each is a question already limited to the signed-in client's own projects. */
import { openProjects, ownClient, type Sql, type Who } from "./rules.js";

const text = (sql: string, ...params: any[]): Sql => ({ sql, params });
const jsonNumber = (path: string) => `COALESCE(CAST(JSON_VALUE(inv.doc, '$.${path}') AS DECIMAL(38,12)), 0)`;
const invoiceStatus = "CASE WHEN inv.status='paid' THEN 'paid' WHEN inv.status='partly_paid' THEN 'partly_paid' WHEN inv.due_date IS NOT NULL AND inv.due_date < CURRENT_DATE THEN 'overdue' ELSE 'sent' END";

const BIBLE = "('character','environment','costume','prop','vehicle','brand','background','palette','cinematography','art_direction')";
const ONE_EPISODE = "CASE WHEN JSON_LENGTH(a.episodes)=1 THEN CAST(JSON_VALUE(a.episodes, '$[0]') AS SIGNED) END";
/** Everything a client ever said, in one list. Only the server reads it. */
const FEEDBACK = `SELECT r.*, p.title AS project_title, p.code AS project_code, c.name AS client_name FROM (
  SELECT CONVERT(CONCAT('message:', m.id) USING utf8mb4) AS feedback_id, m.id AS source_id, 'message' AS kind, m.project_id, m.client_id, m.author_name, COALESCE(NULLIF(m.subject, ''), 'Client message') AS title, m.body, m.created_at,
    m.read_by_studio_at AS native_read_at, 'new' AS initial_state, NULL AS decision, 'thread' AS target_kind, COALESCE(m.parent_id, m.id) AS target_id, NULL AS version_id, m.id AS comment_id, NULL AS timecode, NULL AS episode,
    CASE WHEN m.project_id IS NOT NULL THEN 'emails' END AS tab, NULL AS asset_kind
    FROM studio_portal_messages m WHERE m.from_studio=0 AND m.archived_at IS NULL
  UNION ALL SELECT CONVERT(CONCAT('asset_comment:', m.id) USING utf8mb4), m.id, 'asset_comment', a.project_id, COALESCE(ct.client_id, p1.client_id), m.author_name, a.name, m.body, m.created_at, NULL, 'new', NULL,
    CASE WHEN a.kind IN ${BIBLE} THEN 'bible' ELSE 'asset' END, a.id, v.id, m.id, NULL, ${ONE_EPISODE}, 'assets', a.kind
    FROM studio_asset_comments m JOIN studio_assets a ON a.id=m.asset_id AND a.project_id=m.project_id AND a.archived_at IS NULL JOIN studio_projects p1 ON p1.id=a.project_id
    LEFT JOIN studio_client_contacts ct ON ct.id=m.contact_id LEFT JOIN studio_asset_versions v ON v.id=m.version_id AND v.asset_id=a.id AND v.archived_at IS NULL WHERE m.from_client=1
  UNION ALL SELECT CONVERT(CONCAT('review_comment:', m.id) USING utf8mb4), m.id, 'review_comment', d.project_id, COALESCE(ct.client_id, p1.client_id), m.author_name, d.title, m.body, m.created_at, NULL,
    CASE WHEN m.resolved_at IS NOT NULL THEN 'resolved' ELSE 'new' END, NULL, 'deliverable', d.id, NULL, m.id, m.timecode, g.episode, 'deliverables', NULL
    FROM studio_review_comments m JOIN studio_deliverables d ON d.id=m.deliverable_id AND d.project_id=m.project_id AND d.archived_at IS NULL JOIN studio_projects p1 ON p1.id=d.project_id
    LEFT JOIN studio_client_contacts ct ON ct.id=m.contact_id LEFT JOIN studio_gates g ON g.id=d.gate_id AND g.project_id=d.project_id AND g.archived_at IS NULL WHERE m.from_studio=0 AND m.archived_at IS NULL
  UNION ALL SELECT CONVERT(CONCAT('change_request:', q.id) USING utf8mb4), q.id, 'change_request', q.project_id, q.client_id, q.contact_name, q.title, q.description, q.created_at, NULL,
    CASE WHEN q.status IN ('done','rejected','withdrawn') THEN 'resolved' WHEN q.status='accepted' THEN 'in_progress' WHEN q.status IN ('under_review','proposed') THEN 'reviewing' ELSE 'new' END,
    NULL, 'change_request', q.id, NULL, NULL, NULL, NULL, 'changes', NULL FROM studio_change_requests q WHERE q.archived_at IS NULL
  UNION ALL SELECT CONVERT(CONCAT('approval:', y.id) USING utf8mb4), y.id, 'approval', y.project_id, COALESCE(ct.client_id, y.client_id, p1.client_id), y.contact_name, COALESCE(y.entity_name, a.name, g.name, s.title, d.title, cr.title, 'Client decision'), y.comment, y.created_at, NULL, 'new', y.decision,
    CASE WHEN a.id IS NOT NULL AND a.kind IN ${BIBLE} THEN 'bible' WHEN a.id IS NOT NULL THEN 'asset' WHEN g.id IS NOT NULL THEN 'gate' WHEN s.id IS NOT NULL THEN 'shot' WHEN d.id IS NOT NULL THEN 'deliverable' WHEN cr.id IS NOT NULL THEN 'change_request' END,
    COALESCE(a.id, g.id, s.id, d.id, cr.id), CASE WHEN a.id IS NOT NULL THEN v.id ELSE y.version_id END, NULL, NULL, COALESCE(g.episode, s.episode, dg.episode, ${ONE_EPISODE}),
    CASE WHEN a.id IS NOT NULL THEN 'assets' WHEN g.id IS NOT NULL THEN 'approvals' WHEN s.id IS NOT NULL THEN 'production' WHEN d.id IS NOT NULL THEN 'deliverables' WHEN cr.id IS NOT NULL THEN 'changes' ELSE 'overview' END, a.kind
    FROM studio_approvals y JOIN studio_projects p1 ON p1.id=y.project_id LEFT JOIN studio_client_contacts ct ON ct.id=y.contact_id
    LEFT JOIN studio_assets a ON y.entity_type='asset' AND a.id=y.entity_id AND a.project_id=y.project_id AND a.archived_at IS NULL
    LEFT JOIN studio_asset_versions v ON v.id=y.version_id AND v.asset_id=a.id AND v.archived_at IS NULL
    LEFT JOIN studio_gates g ON y.entity_type='gate' AND g.id=y.entity_id AND g.project_id=y.project_id AND g.archived_at IS NULL
    LEFT JOIN studio_shots s ON y.entity_type='deliverable' AND s.id=y.entity_id AND s.project_id=y.project_id AND s.archived_at IS NULL
    LEFT JOIN studio_deliverables d ON y.entity_type='deliverable' AND d.id=y.entity_id AND d.project_id=y.project_id AND d.archived_at IS NULL
    LEFT JOIN studio_gates dg ON dg.id=d.gate_id AND dg.project_id=y.project_id AND dg.archived_at IS NULL
    LEFT JOIN studio_change_requests cr ON y.entity_type='change_request' AND cr.id=y.entity_id AND cr.project_id=y.project_id AND cr.archived_at IS NULL
  UNION ALL SELECT CONVERT(CONCAT('upload:', u.id) USING utf8mb4), u.id, 'upload', u.project_id, u.client_id, u.contact_name, u.name, u.note, u.created_at, NULL, 'new', NULL, 'upload', u.id, NULL, NULL, NULL, NULL, 'deliverables', NULL
    FROM studio_client_uploads u WHERE u.archived_at IS NULL
) r LEFT JOIN studio_projects p ON p.id=r.project_id AND p.archived_at IS NULL LEFT JOIN studio_clients c ON c.id=r.client_id WHERE r.project_id IS NULL OR p.id IS NOT NULL`;

export function viewSql(w: Who, name: string): Sql {
  if (name === "studio_feedback_source") return text(FEEDBACK);
  const open = openProjects(w), mine = (c: string) => ownClient(w, c), inOpen = (c: string) => `${c} IN (${open.sql})`;
  const money = ["admin", "finance"].includes(w.contactRole) ? "1" : "0";
  switch (name) {
    case "portal_projects": { const m = mine("p.client_id"); return text(`SELECT p.id, p.code, p.title, p.client_id, p.type, p.status, p.hard_deadline, p.promised_date, p.promised_date AS forecast_date, p.health, p.cover_image_url, p.emoji,
      p.review_link_url, p.runtime_seconds, p.aspect_ratios, (SELECT g.name FROM studio_gates g WHERE g.id=p.current_gate_id AND g.portal_visible=1 AND g.archived_at IS NULL) AS current_stage, p.updated_at, p.closed_at, p.episode_count
      FROM studio_projects p WHERE p.portal_visible=1 AND p.archived_at IS NULL AND p.status IN ('lead','quoted','active','on_hold','parked','delivered','paid') AND ${m.sql}`, ...m.params); }
    case "portal_gates": return text(`SELECT g.id, g.project_id, g.order_index, g.name, g.needs_client_approval, g.status, g.started_at, g.sent_for_approval_at, g.approved_at, g.revision_round, g.revisions_included, g.client_comment, g.due_date, g.episode
      FROM studio_gates g WHERE g.portal_visible=1 AND g.archived_at IS NULL AND ${inOpen("g.project_id")}`, ...open.params);
    case "portal_deliverables": return text(`SELECT d.id, d.project_id, d.gate_id, d.title, d.url, d.version, d.created_at, d.is_final, CASE WHEN d.downloadable=1 THEN d.download_url END AS download_url, d.client_summary, d.category, d.downloadable
      FROM studio_deliverables d WHERE d.shared_with_client=1 AND d.archived_at IS NULL AND ${inOpen("d.project_id")}`, ...open.params);
    case "portal_revisions": return text(`SELECT t.id, t.project_id, t.gate_id, TRIM(REGEXP_REPLACE(t.title, '^.*? R[0-9]+:[[:space:]]*', '')) AS title, COALESCE(CAST(NULLIF(REGEXP_SUBSTR(t.source_ref, '(?<=:r)[0-9]+$'), '') AS SIGNED), 1) AS round,
      t.status, t.completed_at, t.created_at, t.updated_at FROM studio_tasks t WHERE t.source='portal' AND t.source_ref LIKE 'portal:gate:%' AND t.archived_at IS NULL AND ${inOpen("t.project_id")}`, ...open.params);
    case "portal_shots": return text(`SELECT s.id, s.project_id, s.episode, s.sequence, s.scene, s.shot_code, s.title, s.description, s.camera_angle, s.camera_move, s.duration_s, s.sort, s.updated_at,
      CASE WHEN s.status='not_started' THEN 'not_started' WHEN s.status IN ('in_development','in_production','generating','post_production','internal_review','blocked') THEN 'in_production' WHEN s.status='client_review' THEN 'in_review' WHEN s.status='revision_requested' THEN 'revising' ELSE 'approved' END AS client_status,
      CASE WHEN s.status IN ('client_review','revision_requested','approved','completed') THEN COALESCE(pd.url, s.preview_url) END AS preview_url, CASE WHEN s.status IN ('approved','completed') THEN fd.url END AS final_url
      FROM studio_shots s LEFT JOIN studio_deliverables pd ON pd.id=s.preview_deliverable_id AND pd.shared_with_client=1 LEFT JOIN studio_deliverables fd ON fd.id=s.final_deliverable_id AND fd.shared_with_client=1
      WHERE s.portal_visible=1 AND s.archived_at IS NULL AND ${inOpen("s.project_id")}`, ...open.params);
    case "portal_tasks": return text(`SELECT t.id, t.project_id, t.title, t.status, t.due_date, t.completed_at, t.updated_at, t.responsibility, t.description, t.parent_task_id, t.priority
      FROM studio_tasks t WHERE t.portal_visible=1 AND t.archived_at IS NULL AND ${inOpen("t.project_id")}`, ...open.params);
    case "portal_assets": return text(`SELECT a.id, a.project_id, a.kind, a.name, a.description, a.details, a.status, a.current_version_id, a.approved_version_id, a.downloadable, a.sort, a.updated_at,
      (SELECT IF(COUNT(*)=0, NULL, JSON_ARRAYAGG(sa.shot_id)) FROM studio_shot_assets sa WHERE sa.asset_id=a.id) AS shot_ids, a.episodes, a.gate_id, (SELECT g.name FROM studio_gates g WHERE g.id=a.gate_id AND g.portal_visible=1 AND g.archived_at IS NULL) AS milestone
      FROM studio_assets a WHERE a.portal_visible=1 AND a.archived_at IS NULL AND a.status<>'draft' AND ${inOpen("a.project_id")}`, ...open.params);
    case "portal_asset_versions": return text(`SELECT v.id, v.asset_id, v.version, v.label, v.url, v.notes, v.created_at FROM studio_asset_versions v JOIN studio_assets a ON a.id=v.asset_id
      WHERE v.archived_at IS NULL AND a.portal_visible=1 AND a.archived_at IS NULL AND a.status<>'draft' AND ${inOpen("a.project_id")}`, ...open.params);
    case "portal_asset_comments": return text(`SELECT c.id, c.asset_id, c.version_id, c.body, c.from_client, c.author_name, c.created_at FROM studio_asset_comments c JOIN studio_assets a ON a.id=c.asset_id
      WHERE a.portal_visible=1 AND a.archived_at IS NULL AND a.status<>'draft' AND ${inOpen("a.project_id")}`, ...open.params);
    // What the client themself asked for, and how far the studio is with it (the state set in Studio OS, Client feedback). Never who read it.
    case "portal_feedback": return text(`SELECT f.feedback_id, f.source_id, f.kind, f.project_id, f.author_name, f.title, f.body, f.created_at, f.decision, f.target_kind, f.target_id, f.version_id, f.timecode, f.episode, COALESCE(w.state, f.initial_state) AS state, w.updated_at AS state_at,
      (f.native_read_at IS NOT NULL OR EXISTS (SELECT 1 FROM studio_feedback_receipts rr WHERE rr.feedback_id=f.feedback_id AND rr.read_at IS NOT NULL)) AS seen
      FROM (${FEEDBACK}) f LEFT JOIN studio_feedback_workflow w ON w.feedback_id=f.feedback_id WHERE f.kind IN ('asset_comment','review_comment','change_request','approval') AND ${inOpen("f.project_id")}`, ...open.params);
    case "portal_messages": { const m = mine("m.client_id"); return text(`SELECT m.id, m.project_id, m.body, m.from_studio, CASE WHEN m.from_studio=1 THEN 'The Chanting Studio' ELSE m.author_name END AS author_name, m.created_at, m.read_by_client_at, m.read_by_studio_at,
      m.delivered_to_studio_at, m.delivered_to_client_at, m.gate_id, m.parent_id, m.kind, m.subject, m.attachments FROM studio_portal_messages m WHERE m.archived_at IS NULL AND ${m.sql}`, ...m.params); }
    case "portal_personal_messages": { const m = mine("m.client_id"); return text(`SELECT m.id, m.project_id, m.body, m.from_studio, CASE WHEN m.from_studio=1 THEN 'The Chanting Studio' ELSE m.author_name END AS author_name, m.created_at,
      COALESCE(r.seen_at, CASE WHEN NOT EXISTS (SELECT 1 FROM portal_message_receipts x WHERE x.message_id=m.id) THEN m.read_by_client_at END) AS read_by_client_at, m.read_by_studio_at, m.delivered_to_studio_at, m.delivered_to_client_at,
      m.gate_id, m.parent_id, m.kind, m.subject, m.attachments, m.client_id, COALESCE(m.from_studio=0 AND m.contact_id=?, 0) AS sent_by_me
      FROM studio_portal_messages m LEFT JOIN portal_message_receipts r ON r.message_id=m.id AND r.contact_id=? WHERE m.archived_at IS NULL AND ${m.sql}`, w.contactId, w.contactId, ...m.params); }
    case "portal_invoices": { const m = mine("inv.client_id"); return text(`SELECT i.id, i.project_id, i.invoice_no, i.amount, i.currency, i.tds_amount, CASE WHEN i.status='partly_paid' THEN 'partly_paid' WHEN i.status<>'paid' AND i.due_at IS NOT NULL AND i.due_at < CURRENT_DATE THEN 'overdue' ELSE i.status END AS status,
      i.sent_at, i.due_at, i.received_at, i.file_url, COALESCE(i.received_amount, 0) AS paid_amount FROM studio_payments i WHERE ${money} AND i.status<>'draft' AND i.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM studio_invoices x WHERE x.payment_id=i.id) AND ${inOpen("i.project_id")}
      UNION ALL SELECT inv.id, l.project_id, inv.number, inv.total, inv.currency, ${jsonNumber("tdsAmount")}, ${invoiceStatus}, inv.sent_at, inv.due_date, CASE WHEN inv.status='paid' THEN inv.updated_at END, CONCAT('/i/', inv.public_token), COALESCE(inv.amount_paid, 0)
      FROM studio_invoices inv JOIN studio_invoice_projects l ON l.invoice_id=inv.id WHERE ${money} AND inv.shared_with_client=1 AND inv.status<>'cancelled' AND inv.number IS NOT NULL AND ${inOpen("l.project_id")}
      UNION ALL SELECT inv.id, NULL, inv.number, inv.total, inv.currency, ${jsonNumber("tdsAmount")}, ${invoiceStatus}, inv.sent_at, inv.due_date, CASE WHEN inv.status='paid' THEN inv.updated_at END, CONCAT('/i/', inv.public_token), COALESCE(inv.amount_paid, 0)
      FROM studio_invoices inv WHERE ${money} AND inv.shared_with_client=1 AND inv.status<>'cancelled' AND inv.number IS NOT NULL AND NOT EXISTS (SELECT 1 FROM studio_invoice_projects l WHERE l.invoice_id=inv.id) AND ${m.sql}`, ...open.params, ...open.params, ...m.params); }
  }
  throw new Error(`View ${name} is not built yet`);
}
