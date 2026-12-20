import React, { useRef, useState } from "react";
import { Ellipsis } from "lucide-react";
import { askChoice, askPrompt, type Choice } from "../../components/ConfirmDialog";
import { syncInsertActivity } from "../supabaseSync";

type StudioChoice = Omit<Choice, "id"> & { run: () => void | Promise<void> };

/** A quiet action trigger using the existing themed action sheet, so clipped table rows and touch layouts work identically. */
export function StudioActionOverflow({ label, actions }: { label: string; actions: StudioChoice[] }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  if (!actions.length) return null;
  return (
    <button ref={trigger} type="button" aria-label={label} title={label} aria-haspopup="dialog" disabled={busy}
      className="inline-flex w-10 h-10 shrink-0 items-center justify-center rounded-full hover:bg-[var(--sos-surface-2)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sos-primary)] disabled:opacity-50"
      onClick={async (event) => {
        event.stopPropagation();
        if (pending.current) return;
        pending.current = true;
        setBusy(true);
        try {
          const choice = await askChoice({ title: label, choices: actions.map(({ label, tone, hint }, i) => ({ id: String(i), label, tone, hint })) });
          if (choice !== null) await actions[Number(choice)]?.run();
        } finally {
          pending.current = false;
          setBusy(false);
          requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
        }
      }}>
      <Ellipsis className="w-4 h-4" aria-hidden="true" />
    </button>
  );
}

export async function confirmStudioDestruction(title: string, effects: string, token: string, confirmLabel = "Delete permanently"): Promise<boolean> {
  const typed = await askPrompt([title, effects, "This cannot be undone. Type " + token + " to continue."].join("\n\n"), "", {
    tone: "danger", confirmLabel,
  });
  return typed?.trim().toLowerCase() === token.toLowerCase();
}

/** Log confirmed operations only. This is best effort, not atomic with the write. */
export async function logStudioDestruction(actor: string, entity: "project" | "settings" | "payment", id: string, action: string): Promise<boolean> {
  try {
    return !(await syncInsertActivity({ id: crypto.randomUUID(), actor: "member", actor_name: actor || "Studio OS", entity_type: entity, entity_id: id, action, at: new Date().toISOString() }));
  } catch {
    return false;
  }
}

export const PROJECT_DELETE_EFFECTS = "Stages, tasks, file entries and project payment trackers are permanently removed. Invoices, bank receipts, mail, inbox and portal messages are kept but unlinked.";
