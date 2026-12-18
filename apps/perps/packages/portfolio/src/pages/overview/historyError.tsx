import React from "react";
import { Button } from "@paxeer-network/ui";

export function HistoryError({
  retry,
  busy,
}: {
  retry: () => Promise<unknown>;
  busy: boolean;
}) {
  return (
    <div role="alert" className="oui-flex oui-flex-col oui-items-center oui-gap-3 oui-p-6 oui-text-sm">
      Could not load history.
      <Button size="sm" color="gray" disabled={busy} onClick={() => void retry()}>
        {busy ? "Retrying..." : "Retry"}
      </Button>
    </div>
  );
}
