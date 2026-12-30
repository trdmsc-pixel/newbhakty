import { createHash, createPrivateKey } from 'node:crypto';
export const PROJECT = 'studio-os-48091';
export const SENDER = 'studio-os-fcm-sender@studio-os-48091.iam.gserviceaccount.com';
export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const SEND_URL = `https://fcm.googleapis.com/v1/projects/${PROJECT}/messages:send`;
export const CATEGORIES = ['mail','projects','tasks','copilot','studio'] as const;
export type Category = typeof CATEGORIES[number];
export const isCategory = (v: unknown): v is Category => CATEGORIES.includes(v as Category);
export const validFid = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v);
export const validRegistration = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
export const stableId = (...parts: string[]): string => {
  const h = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
};
export function registrationOf(v: unknown) {
  if (!v || typeof v !== 'object') return null;
  const x = v as Record<string, unknown>;
  const categories = typeof x.categories === 'string' ? (x.categories === '' ? [] : x.categories.split(',')) : null;
  if (!validFid(x.fid) || !validRegistration(x.registration) || !categories || categories.length > CATEGORIES.length || !categories.every(isCategory) || Object.keys(x).some(k => !['fid','registration','categories'].includes(k))) return null;
  return { fid: x.fid, registration: x.registration, categories: [...new Set(categories as Category[])] };
}
export interface Credential { type: 'service_account'; project_id: string; client_email: string; private_key: string; }
export function credentialOf(x: unknown): Credential | null {
  if (!x || typeof x !== 'object') return null;
  const c = x as Credential;
  if (c.type !== 'service_account' || c.project_id !== PROJECT || c.client_email !== SENDER || typeof c.private_key !== 'string') return null;
  try { if (createPrivateKey(c.private_key).asymmetricKeyType !== 'rsa') return null; } catch { return null; }
  return c;
}
export function categoryForKind(kind: string): Category | null {
  if (/^(test_push|meeting_soon)$/.test(kind)) return null;
  if (/^(mail_|gmail_)/.test(kind)) return 'mail';
  if (/^(task_|promise_|reply_owed)/.test(kind)) return 'tasks';
  if (/^(portal_|project_|gate_|client_)/.test(kind)) return 'projects';
  if (/^(copilot_|ai_chat_)/.test(kind)) return 'copilot';
  return 'studio';
}
const routes: Record<Category,string> = {mail:'/studio-os/mail',projects:'/studio-os/projects',tasks:'/studio-os/tasks',copilot:'/studio-os/copilot',studio:'/studio-os'};
export function envelope(fid: string, registration: string, id: string, category: Category, chatId?: string) {
  if (!validFid(fid) || !validRegistration(registration) || !isCategory(category) || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('invalid push envelope');
  const destination=category==='copilot'&&chatId&&validRegistration(chatId)?`${routes.copilot}?chat=${chatId}`:routes[category];
  return { message: { fid, data: { v:'1', id, registration, category, path:destination }, android: { priority:'HIGH', ttl:'86400s' } } };
}
