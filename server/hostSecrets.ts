/**
 * Keys only this server uses, made once and kept in a private folder outside the website.
 * A value set in the host's settings always wins. Never logged, never sent to a browser.
 */
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import * as webpushNamespace from "web-push";

const webpush = ((webpushNamespace as any).default || webpushNamespace) as typeof webpushNamespace;

/** Private folder in the hosting account's home: a new deploy never touches it, and no web address reaches it. */
export const privateDir = () => process.env.STUDIO_PRIVATE_DIR || path.join(os.homedir(), "studio-private");

const read = (file: string): Record<string, string> => {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e: any) {
    if (e?.code === "ENOENT") return {};
    throw e; // unreadable is not the same as missing: never replace keys that exist
  }
};

export function loadHostSecrets(): void {
  try {
    const dir = privateDir();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, "keys.json");
    const had = read(file);
    const keys = { ...had };
    if (!keys.VAPID_PUBLIC_KEY || !keys.VAPID_PRIVATE_KEY) {
      const pair = webpush.generateVAPIDKeys();
      keys.VAPID_PUBLIC_KEY = pair.publicKey; keys.VAPID_PRIVATE_KEY = pair.privateKey;
    }
    keys.INGEST_HMAC_SECRET ||= crypto.randomBytes(32).toString("hex");
    if (JSON.stringify(keys) !== JSON.stringify(had)) {
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(keys), { mode: 0o600 });
      fs.renameSync(tmp, file);
    }
    // The two push keys belong together: use the stored pair only when neither is set.
    if (!process.env.VAPID_PUBLIC_KEY && !process.env.VAPID_PRIVATE_KEY) {
      process.env.VAPID_PUBLIC_KEY = keys.VAPID_PUBLIC_KEY; process.env.VAPID_PRIVATE_KEY = keys.VAPID_PRIVATE_KEY;
    }
    process.env.INGEST_HMAC_SECRET ||= keys.INGEST_HMAC_SECRET;
  } catch (e: any) {
    console.error(`[keys] The private folder could not be used: ${e?.code || e?.message}`);
  }
}
