import PaxeerNetwork from "../native/PaxeerNetwork";
import type { GetServerSidePropsContext } from "next";
import Head from "next/head";
import { useRouter } from "next/compat/router";
import { PageMetadata } from "../PageMetadata";
import NotFound from "./404";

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
  const router = useRouter();
  const asPath = router?.asPath ?? "";
  const path = asPath.split(/[?#]/)[0].replace(/\/$/, "") || "/";
  if (missing) return <NotFound />;
  return (
    <>
      <Head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try {
              const theme = JSON.parse(localStorage.getItem("paxeerNetwork_theme_id"));
              document.documentElement.setAttribute("data-oui-theme", theme === "light" ? "light" : "dark");
            } catch {}`,
          }}
        />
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
      <PaxeerNetwork path={path} symbol={router?.query.symbol} />
    </>
  );
}
