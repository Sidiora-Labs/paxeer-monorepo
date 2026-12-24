import { useEffect, useState } from "react";
import type { GetServerSidePropsContext } from "next";
import Head from "next/head";
import { useRouter } from "next/compat/router";
import { PageMetadata } from "../PageMetadata";
import NotFound from "./404";
import { EarlyTradeHeader } from "../native/EarlyTradeHeader";

function ClientWorkspace() {
  const [mounted, setMounted] = useState(false);
  const [PaxeerNetwork, setPaxeerNetwork] = useState<
    typeof import("../native/PaxeerNetwork").default | null
  >(null);
  useEffect(() => {
    setMounted(true);
    const load = () => {
      void import("../native/PaxeerNetwork").then((module) => {
        setPaxeerNetwork(() => module.default);
      });
    };
    const delay = window.location.pathname.startsWith("/trade") ? 1_000 : 0;
    const timer = window.setTimeout(load, delay);
    return () => window.clearTimeout(timer);
  }, []);
  const isTrade =
    typeof window !== "undefined" &&
    window.location.pathname.startsWith("/trade");
  if (!mounted || !PaxeerNetwork) {
    if (mounted && isTrade) return <EarlyTradeHeader />;
    return (
      <div role="status" aria-label="Loading workspace" aria-busy="true">
        Loading workspace
      </div>
    );
  }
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
  const asPath = useRouter()?.asPath ?? "";
  const path = asPath.split(/[?#]/)[0].replace(/\/$/, "") || "/";
  if (missing) return <NotFound />;
  return (
    <>
      <Head>
        {["/", "/trade", "/trade/grid", "/perps"].includes(path) && (
          <link
            rel="preload"
            href="/static/charting_library/charting_library.standalone.js"
            as="script"
          />
        )}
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
