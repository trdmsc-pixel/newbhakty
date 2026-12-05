import React, { useEffect } from "react";
import { useStudioOS } from "../StudioOSContext";
import { GenerateInvoiceButton } from "../components/Money";
import { MoneyTabs } from "../components/money/MoneyTabs";
import { useMoneyHidden } from "../privacy";

/**
 * Owner-only Money screen (also enforced by RLS). The bank is the source of truth for money received:
 * receipts are logged from statements (by hand or through the Claude connector) and matched to invoices.
 * Invoices are only made in the Invoices section.
 */
export const MoneyScreen: React.FC = () => {
  useMoneyHidden();
  const { isOwner } = useStudioOS();
  // Keep the studio_payments mirror rows for issued invoices (portal, Overview) in place.
  useEffect(() => {
    if (!isOwner) return;
    import("../../invoicing/api").then((m) => m.syncAllToMoney()).catch(() => null);
  }, [isOwner]);

  if (!isOwner) return null;

  return (
    <div className="space-y-6 pb-16">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="sos-display text-[32px] md:text-[36px] font-semibold tracking-[-0.02em]" style={{ color: "var(--sos-text-1)" }}>
            Money
          </h1>
          <p className="text-[14px]" style={{ color: "var(--sos-text-2)" }}>
            Bank receipts matched to invoices · owner only
          </p>
        </div>
        <GenerateInvoiceButton />
      </div>
      <MoneyTabs />
    </div>
  );
};
