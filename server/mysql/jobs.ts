/** Timed work, at the same times as today. Any server process may do it; the database makes sure only one does. */
import { SERVER } from "./auth.js";
import { reminders, remindersWait } from "../phase6/mailRemind.js";
import { ownerMember } from "./hooks.js";
import { transact, type Shop, type Tx } from "./store.js";

const MIN = 60e3, DAY = 864e5;
type Job = { name: string; /** The latest moment it should have run (UTC). */ due(now: number): number; path?: string; when?(tx: Tx): Promise<boolean>; work?(tx: Tx): Promise<void> };
const every = (n: number) => (now: number) => Math.floor(now / (n * MIN)) * n * MIN;
const daily = (h: number, m: number) => (now: number) => { const at = Math.floor(now / DAY) * DAY + (h * 60 + m) * MIN; return at <= now ? at : at - DAY; };

/** Is there anything to finish or to tell? Checked every minute. */
async function pushWaits(tx: Tx): Promise<boolean> {
  const hour = Math.floor(((Date.now() / 36e5 + 5.5) % 24 + 24) % 24);
  return (await tx.has(`SELECT 1 FROM studio_prompts WHERE JSON_UNQUOTE(JSON_EXTRACT(generation,'$.status')) IN ('submitting','queued','processing','finalizing') AND archived_at IS NULL
      AND JSON_TYPE(JSON_EXTRACT(generation,'$.job_ids'))='ARRAY' AND JSON_LENGTH(generation,'$.job_ids')>0 AND updated_at > UTC_TIMESTAMP(6) - INTERVAL 6 HOUR`))
    || (await tx.has("SELECT 1 FROM studio_render_push WHERE JSON_LENGTH(state,'$.runs')>0"))
    || (await tx.has("SELECT 1 FROM studio_notifications WHERE sent_push=0 AND kind='meeting_soon' AND read_at IS NULL AND created_at > UTC_TIMESTAMP(6) - INTERVAL 15 MINUTE"))
    || (hour >= 8 && hour <= 21 && (await tx.has("SELECT 1 FROM studio_notifications WHERE sent_push=0 AND kind<>'test_push' AND read_at IS NULL AND created_at > UTC_TIMESTAMP(6) - INTERVAL 24 HOUR")));
}
/** Is an email to a client waiting, past its minute of grace? Daily digests go with the morning run. */
const clientMailWaits = (tx: Tx) => tx.has(`SELECT 1 FROM studio_portal_notifications n JOIN studio_clients c ON c.id=n.client_id
    WHERE n.email_status='pending' AND n.created_at < UTC_TIMESTAMP(6) - INTERVAL 60 SECOND AND IFNULL(c.email_pref,'instant')<>'digest'`);
/** An email to send at its time, or a conversation that comes back now. The table is made the first time either is used. */
const mailWaits = async (tx: Tx) => (await tx.has("SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='studio_mail_later'"))
  && tx.has("SELECT 1 FROM studio_mail_later WHERE (status='waiting' AND due_at<=UTC_TIMESTAMP(6)) OR (status='working' AND claimed_at<UTC_TIMESTAMP(6)-INTERVAL 5 MINUTE)");
/** Auto save: did a prompt or Hub file change since the last look, or is there a failed copy to try again or to tell about? Without the table it was never looked at. */
const autoWaits = async (tx: Tx) => !(await tx.has("SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='studio_edit_auto'"))
  || !(await tx.has("SELECT 1 FROM studio_edit_auto")) || tx.has(`SELECT 1 FROM studio_edit_auto a WHERE a.active=1 AND (EXISTS (SELECT 1 FROM studio_prompts p WHERE p.updated_at > a.seen - INTERVAL 1 MINUTE)
    OR EXISTS (SELECT 1 FROM studio_asset_versions v WHERE v.created_at > a.seen - INTERVAL 1 MINUTE) OR EXISTS (SELECT 1 FROM studio_edit_saves s WHERE s.state='failed' AND s.error LIKE 'Google%' AND s.updated_at < UTC_TIMESTAMP(6) - INTERVAL 1 HOUR AND s.created_at > UTC_TIMESTAMP(6) - INTERVAL 7 DAY))`);
/** Nova: an event to send again, or an order nobody took for ten minutes. */
const novaWaits = async (tx: Tx) => (await tx.has("SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='studio_edit_nova'"))
  && tx.has(`SELECT 1 FROM studio_edit_nova n WHERE (n.owed IS NOT NULL AND n.tries<10 AND n.next_at<=UTC_TIMESTAMP(6) AND EXISTS (SELECT 1 FROM studio_edit_jobs j WHERE j.id=n.id AND j.editor='nova'))
    OR (n.told=0 AND n.called_at < UTC_TIMESTAMP(6) - INTERVAL 10 MINUTE AND EXISTS (SELECT 1 FROM studio_edit_jobs j WHERE j.id=n.id AND j.editor IN ('nova','gemini') AND j.status='queued'))`);
/** Workspace media still on its way to Drive, after a restart or a pause. */
const savesWait = async (tx: Tx) => (await tx.has("SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='studio_edit_saves'"))
  && tx.has("SELECT 1 FROM studio_edit_saves WHERE state IN ('waiting','looking') OR (state='saving' AND claimed_at < UTC_TIMESTAMP(6) - INTERVAL 16 MINUTE)");
/** Google Calendar: every five minutes, or within a minute when a task, date or meeting changed here. */
const calendarWaits = async (tx: Tx) => (await tx.has("SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='studio_calendar'"))
  && tx.has(`SELECT 1 FROM studio_calendar c WHERE c.active=1 AND c.needs_reconnect=0 AND (c.synced_at IS NULL OR c.synced_at < UTC_TIMESTAMP(6) - INTERVAL 290 SECOND
    OR EXISTS (SELECT 1 FROM studio_tasks t WHERE t.updated_at > c.synced_at) OR EXISTS (SELECT 1 FROM studio_projects p WHERE p.updated_at > c.synced_at) OR EXISTS (SELECT 1 FROM studio_gates g WHERE g.updated_at > c.synced_at))`);
/** A promise due within three hours: one reminder per 18 hours. */
export async function promises(tx: Tx): Promise<void> {
  const list = await tx.ask(`SELECT t.\`key\` k, t.promised_to_name n, t.title, IFNULL(p.is_confidential,0)=1 OR IFNULL(c.is_confidential,0)=1 hidden FROM studio_tasks t LEFT JOIN studio_projects p ON p.id=t.project_id LEFT JOIN studio_clients c ON c.id=p.client_id
    WHERE t.type='promise' AND t.status<>'done' AND t.archived_at IS NULL AND t.due_date BETWEEN UTC_TIMESTAMP(6) - INTERVAL 30 MINUTE AND UTC_TIMESTAMP(6) + INTERVAL 3 HOUR`);
  const bodies = list.map((r) => (Number(r.hidden) ? "Promise due soon on Confidential project" : `${r.k} (${r.n || "Client"}): ${r.title}`)), told = new Set<string>();
  for (const b of bodies) if (await tx.has("SELECT 1 FROM studio_notifications WHERE kind='promise_due_3h' AND body=? AND created_at > UTC_TIMESTAMP(6) - INTERVAL 18 HOUR", b)) told.add(b);
  for (const body of bodies) if (!told.has(body)) await tx.insert("studio_notifications", { member_id: await ownerMember(tx), kind: "promise_due_3h", title: "Promise due in <= 3h", body, url: "/studio-os?route=today" });
}
export const JOBS: Job[] = [
  { name: "gmail-sync", due: every(15), path: "/api/cron/gmail-sync" },
  { name: "mail-smart", due: every(5), path: "/api/cron/mail-smart" },
  { name: "calendar", due: every(1), path: "/api/cron/calendar", when: calendarWaits },
  { name: "meetings", due: every(1), when: remindersWait, work: reminders },
  { name: "push", due: every(1), path: "/api/cron/push", when: pushWaits },
  { name: "android-push", due: every(1), path: "/api/cron/android-push", when: async tx => (await tx.has("SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='studio_android_devices'")) && tx.has("SELECT 1 FROM studio_android_devices WHERE lease_until > UTC_TIMESTAMP(6)") },
  { name: "client-mail", due: every(1), path: "/api/studio-os/portal-notify/flush?by=server", when: clientMailWaits },
  { name: "mail-later", due: every(1), path: "/api/cron/mail-later", when: mailWaits },
  { name: "drive-auto", due: every(1), path: "/api/cron/drive-auto", when: autoWaits },
  { name: "nova-events", due: every(1), path: "/api/cron/nova-events", when: novaWaits },
  { name: "drive-saves", due: every(1), path: "/api/cron/drive-saves", when: savesWait },
  { name: "light-videos", due: every(15), path: "/api/cron/light-videos" },
  { name: "drive-originals", due: daily(22, 10), path: "/api/cron/drive-originals" },
  { name: "promises", due: every(15), work: promises },
  { name: "brief", due: daily(2, 0), path: "/api/cron/brief" },
  { name: "forecast", due: daily(3, 45), path: "/api/cron/forecast" },
  { name: "backup", due: daily(21, 30), path: "/api/cron/backup" },
];

export class Jobs {
  private timer?: NodeJS.Timeout; private busy: Promise<string[]> | null = null;
  /** `call` asks one of our own addresses to do the work. */
  constructor(private shop: Shop, private call: (path: string) => Promise<void>, private upkeep: () => Promise<void> = async () => {}) {}
  start() { clearInterval(this.timer); this.timer = setInterval(() => void this.tick(), 20_000); this.timer.unref(); }
  stop() { clearInterval(this.timer); }
  /** Does whatever is due and not done yet. Safe to ask for at any time, by anyone. */
  held = false;
  tick(now = Date.now()): Promise<string[]> { if (this.held) return Promise.resolve([]); return (this.busy ??= this.round(now).finally(() => { this.busy = null; })); }
  private async round(now: number): Promise<string[]> {
    const did: string[] = [];
    await Promise.all(JOBS.map(async (j) => {
      try {
        const mine = await transact(this.shop, SERVER, async (tx) => {
          const slot = new Date(j.due(now)).toISOString().slice(0, 23).replace("T", " ");
          // The first time only notes the hour, so a new database does not start with yesterday's work.
          const [first] = (await tx.db.query<any>("INSERT IGNORE INTO studio_jobs (id,name,slot) VALUES (?,?,?)", [crypto.randomUUID(), j.name, slot]));
          if (first.affectedRows) return false;
          const [turn] = await tx.db.query<any>("UPDATE studio_jobs SET slot=? WHERE name=? AND slot<?", [slot, j.name, slot]);
          return turn.affectedRows > 0 && (!j.when || (await j.when(tx)));
        });
        if (!mine) return;
        did.push(j.name);
        if (j.work) await transact(this.shop, SERVER, j.work); else await this.call(j.path!);
      } catch (e: any) { console.error(`timed job ${j.name} failed`, e?.code || e?.message); }
    }));
    if (now % (60 * MIN) < 20_000) await this.upkeep().catch(() => {});
    return did;
  }
}
