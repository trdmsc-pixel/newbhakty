/** Sign-in keys for Gmail and Drive. Stored encrypted; the encryption key lives only in the server's settings. */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import type { Row, Tx } from "../store.js";
import type { Fn } from "./tools.js";
import { upsert } from "./studio.js";

let master: Buffer | null = null;
export const useMasterKey = (secret: string) => { master = Buffer.from(hkdfSync("sha256", secret, "studio-os", "stored sign-in keys", 32)); };
const key = () => { if (!master) throw new Error("The server's key for stored sign-ins is not set."); return master; };
export function seal(text: string, id: string): string {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key(), iv).setAAD(Buffer.from(id));
  return Buffer.concat([iv, c.update(text, "utf8"), c.final(), c.getAuthTag()]).toString("base64");
}
export function open(sealed: string, id: string): string {
  const b = Buffer.from(sealed, "base64"), d = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12)).setAAD(Buffer.from(id));
  d.setAuthTag(b.subarray(-16));
  return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString("utf8");
}
/** Saves a key and gives its id. The change is not reported anywhere. */
export async function saveKey(tx: Tx, name: string, text: string, id: string = crypto.randomUUID()): Promise<string> {
  const old = await tx.row("studio_keys", "WHERE t.id=? OR t.name=? LIMIT 1", id, name), at = old?.id ?? id;
  if (old) await tx.change("studio_keys", old, { secret: seal(text, at), updated_at: tx.now }); else await tx.insert("studio_keys", { id: at, name, secret: seal(text, at) });
  return at;
}
export async function readKey(tx: Tx, id: any): Promise<string | null> { const k = await tx.get("studio_keys", id); return k ? open(k.secret, k.id) : null; }

const forget = (table: string): Fn => async (tx, a) => {
  const r = await tx.get(table, a.p_account_id), k = await tx.get("studio_keys", r?.refresh_token_secret_id);
  if (k) await tx.remove("studio_keys", [k]);
  if (r) await tx.change(table, r, { refresh_token_secret_id: null, is_active: false, archived_at: tx.now, updated_at: tx.now });
};
async function save(tx: Tx, table: string, kind: string, a: Row, row: Row, change: (o: Row) => Row): Promise<string> {
  const email = String(a.p_email).toLowerCase(), old = await tx.row(table, "WHERE t.email=? LIMIT 1", email);
  const secret = await saveKey(tx, old?.refresh_token_secret_id ? `kept ${old.refresh_token_secret_id}` : `studio_${kind}_${email}_${randomBytes(3).toString("hex")}`, a.p_token, old?.refresh_token_secret_id ?? undefined);
  const fresh = { refresh_token_secret_id: secret, connected_at: tx.now, needs_reconnect: false, last_error: null, is_active: true, archived_at: null };
  return (await upsert(tx, table, ["email"], { email, ...row, ...fresh }, (o) => ({ ...change(o), ...fresh, updated_at: tx.now }))).id;
}
export const keys: Record<string, Fn> = {
  studio_gmail_forget_token: forget("studio_gmail_accounts"),
  studio_drive_forget_token: forget("studio_drive_accounts"),
  async studio_gmail_get_token(tx, a) { return readKey(tx, (await tx.get("studio_gmail_accounts", a.p_account_id))?.refresh_token_secret_id); },
  async studio_drive_get_token(tx, a) { const r = await tx.get("studio_drive_accounts", a.p_account_id); return r?.is_active ? readKey(tx, r.refresh_token_secret_id) : null; },
  studio_gmail_save_token: (tx, a) => save(tx, "studio_gmail_accounts", "gmail", a, { label: a.p_label, is_personal: a.p_is_personal }, (o) => ({ label: a.p_label ?? o.label, is_personal: a.p_is_personal })),
  studio_drive_save_token: (tx, a) => save(tx, "studio_drive_accounts", "drive", a, { name: a.p_name, photo_url: a.p_photo, granted_scopes: a.p_scopes }, (o) => ({ name: a.p_name ?? o.name, photo_url: a.p_photo ?? o.photo_url, granted_scopes: a.p_scopes })),
  async studio_os_cron_secret_matches(tx, a) {
    const k = await tx.row("studio_keys", "WHERE t.name='studio_os_cron_secret'"), given = Buffer.from(String(a.p_token ?? "")), real = Buffer.from(k ? open(k.secret, k.id) : "");
    return given.length >= 32 && given.length === real.length && timingSafeEqual(given, real);
  },
  async studio_os_old_files() { return []; }, // no files are kept with the database any more
  async studio_os_storage_usage(tx) {
    const size = await tx.num("SELECT SUM(data_length+index_length) FROM information_schema.tables WHERE table_schema=DATABASE()");
    return { db_bytes: size, file_bytes: 0, file_count: 0, tables: Object.keys(tx.schema).sort().map((name) => ({ name, key: tx.key(name)[0] })) };
  },
};
