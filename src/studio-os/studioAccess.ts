const OWNER_EMAILS = new Set([
  "shyam@thechantingstudio.in",
  "studio@thechantingstudio.in",
  "accounts@thechantingstudio.in",
]);

export function isOwnerEmail(email?: string | null): boolean {
  if (!email) return false;
  return OWNER_EMAILS.has(email.trim().toLowerCase());
}

