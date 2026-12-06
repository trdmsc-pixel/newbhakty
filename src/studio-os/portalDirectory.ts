import type { ClientContact, StudioClient } from "./types";

export const directoryClientId = (contact: ClientContact) => contact.directory_client_id || contact.client_id;

/** Only the Clients screen consumes this projection. Billing, mail, projects
 * and portal views keep using the original client/contact relationships. */
export function projectClientDirectory(clients: StudioClient[]): StudioClient[] {
  const active = new Set(clients.map((client) => client.id));
  const listed = new Map<string, ClientContact[]>();
  for (const client of clients) for (const contact of client.contacts) {
    const preferred = directoryClientId(contact);
    const destination = active.has(preferred) ? preferred : client.id;
    const bucket = listed.get(destination) || [];
    bucket.push(contact);
    listed.set(destination, bucket);
  }
  return clients.map((client) => ({ ...client, contacts: listed.get(client.id) || [] }));
}
