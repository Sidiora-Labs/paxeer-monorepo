"use client";
import { useEffect, useState } from "react";
import { EarlyTradeHeader } from "./EarlyTradeHeader";

// Small on purpose: the page shows the trade header with its first prices from
// here while the workspace itself, a large chunk, is still on its way.
export default function PaxeerNetwork() {
  const [Workspace, setWorkspace] = useState<
    typeof import("./PaxeerWorkspace").default | null
  >(null);
  useEffect(() => {
    let active = true;
    void import("./PaxeerWorkspace")
      .then((module) => {
        if (active) setWorkspace(() => module.default);
      })
      .catch(() => {
        // Keep the loading state if the workspace chunk cannot be loaded.
      });
    return () => {
      active = false;
    };
  }, []);
  if (Workspace) return <Workspace />;
  if (window.location.pathname.startsWith("/trade"))
    return <EarlyTradeHeader />;
  return (
    <div role="status" aria-label="Loading workspace" aria-busy="true">
      Loading workspace
    </div>
  );
}
