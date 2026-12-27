"use client";
import { useEffect, useState } from "react";
import { WorkspaceFrame, type FrameProps } from "./WorkspaceFrame";

export default function PaxeerNetwork(props: FrameProps) {
  const [failed, setFailed] = useState(false);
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
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);
  if (Workspace) return <Workspace />;
  return <WorkspaceFrame {...props} failed={failed} />;
}
