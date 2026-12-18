import { useEffect, useLayoutEffect, useState } from "react";
import type { GetServerSidePropsContext } from "next";
import Head from "next/head";
import { PageMetadata } from "../PageMetadata";
import NotFound from "./404";
const useClientLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

function ClientWorkspace() {
  const [mounted, setMounted] = useState(false);
  const [fontError, setFontError] = useState<Error | null>(null);
  useClientLayoutEffect(() => {
    let active = true;
    Promise.all(
      [400, 600].map((weight) => document.fonts.load(`${weight} 16px Inter`)),
    ).then(
      () => {
        if (active) setMounted(true);
      },
      (error: Error) => {
        if (active) setFontError(error);
      },
    );
    return () => {
      active = false;
    };
  }, []);
  if (fontError) throw fontError;
  if (!mounted) {
    return (
      <div role="status" aria-label="Loading workspace" aria-busy="true">
        Loading workspace
      </div>
    );
  }
  const { default: PaxeerNetwork } =
    require("../native/PaxeerNetwork") as typeof import("../native/PaxeerNetwork");
  return <PaxeerNetwork />;
}

const workspaceRoutes = new Set([
  "/",
  "/trade",
  "/trade/grid",
  "/perps",
  "/markets",
  "/auth/callback",
  "/portfolio",
  "/portfolio/positions",
  "/portfolio/orders",
  "/portfolio/assets",
  "/portfolio/feeTier",
  "/portfolio/apiKey",
  "/portfolio/agents",
  "/portfolio/history",
  "/portfolio/setting",
]);

export function getServerSideProps({
  resolvedUrl,
  res,
}: GetServerSidePropsContext) {
  const path = resolvedUrl.split("?")[0].replace(/\/$/, "") || "/";
  if (workspaceRoutes.has(path)) return { props: {} };

  // The standalone build lacks chunks for the framework's _not-found route.
  res.statusCode = 404;
  if (path.startsWith("/assets/static/")) res.end();
  return { props: { missing: true } };
}

export default function Page({ missing }: { missing?: boolean }) {
  if (missing) return <NotFound />;
  return (
    <>
      <Head>
        <link
          rel="preload"
          href="/fonts/Inter/InterVariable.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
      </Head>
      <PageMetadata />
      <ClientWorkspace />
    </>
  );
}
