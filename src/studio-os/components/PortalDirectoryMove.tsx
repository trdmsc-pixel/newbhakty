import React, { useState } from "react";
import { ArrowRightLeft, Loader2 } from "lucide-react";
import { ThemedSelect } from "../../components/ThemedSelect";
import { studioApi } from "../api";
import { SheetModal } from "../motion";
import { directoryClientId } from "../portalDirectory";
import type { ClientContact, StudioClient } from "../types";

export function PortalDirectoryMove({ contact, clients, onClose, onMoved }: {
  contact: ClientContact;
  clients: StudioClient[];
  onClose: () => void;
  onMoved: (destination: StudioClient) => void;
}) {
  const [next, setNext] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const prior = directoryClientId(contact);
  const scopeOwner = clients.find((client) => client.id === contact.client_id);
  const current = clients.find((client) => client.id === prior);
  const choices = clients.filter((client) => client.id !== prior && !client.directory_archived_at);
  const destination = choices.find((client) => client.id === next);
  const close = () => { if (!working) onClose(); };
  const move = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!destination || working) return;
    setError("");
    setWorking(true);
    try {
      await studioApi(`/api/studio-os/contacts/${encodeURIComponent(contact.id)}/portal-directory`, {
        method: "PATCH", body: { expected_client_id: prior, destination_client_id: destination.id },
      });
      onMoved(destination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not move this portal.");
      setWorking(false);
    }
  };

  return (
    <SheetModal open onClose={close} label="Move portal in Clients" panelClassName="w-full md:max-w-lg rounded-t-[28px] md:rounded-[28px] border p-5 md:p-6 shadow-2xl max-h-[94vh] overflow-y-auto" panelStyle={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}>
      <form onSubmit={move} aria-labelledby="portal-directory-title" className="space-y-4">
        <h3 id="portal-directory-title" className="sos-display text-[19px] font-semibold flex items-center gap-2"><ArrowRightLeft className="w-4 h-4" /> Move portal in Clients</h3>
        <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>{contact.name} is listed under <strong>{current?.name || "the current client"}</strong>.</p>
        <label className="block">
          <span className="block text-[12px] font-semibold mb-1">List this login under</span>
          <ThemedSelect className="w-full border rounded-[14px] px-3 h-11 text-[13px]" style={{ background: "var(--sos-surface-2)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }} value={next} onChange={(e) => setNext(e.target.value)} disabled={working}>
            <option value="">Choose a client</option>
            {choices.map((client) => <option key={client.id} value={client.id}>{client.name}{client.organisation && client.organisation !== client.name ? ` · ${client.organisation}` : ""}</option>)}
          </ThemedSelect>
        </label>
        {!choices.length && <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>Create or restore another client before moving this login.</p>}
        <p className="rounded-xl p-3 text-[12px]" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>
          This only changes where the login is listed. The same person keeps their password, role and existing portal access under <strong>{scopeOwner?.name || "the original client"}</strong>. No projects, invoices or messages move, and no destination data is shared.
        </p>
        {error && <p role="alert" className="text-[12px]" style={{ color: "var(--sos-danger, #B42318)" }}>{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={close} disabled={working} className="sos-pill-btn border h-11 px-4 text-[13px]" style={{ borderColor: "var(--sos-border)" }}>Cancel</button>
          <button type="submit" disabled={!destination || working} className="sos-pill-btn h-11 px-4 text-[13px] text-white font-semibold flex items-center gap-2 disabled:opacity-50" style={{ background: "var(--sos-primary-fill)" }}>
            {working && <Loader2 className="w-4 h-4 animate-spin" />} Move portal listing
          </button>
        </div>
      </form>
    </SheetModal>
  );
}
