import type { NextPageContext } from "next";
import Link from "next/link";
import { BrandMark } from "@paxeer-network/ui/icon/paxeer-network";
import { PageMetadata } from "../PageMetadata";
import { RegionStrip } from "../legal/RegionNotice";
import NotFound from "./404";

export default function ErrorPage({ statusCode }: { statusCode: number }) {
  if (statusCode === 404) return <NotFound />;
  return (
    <>
      <RegionStrip />
      <main className="oui-flex oui-min-h-screen oui-flex-col oui-items-center oui-justify-center oui-gap-4 oui-p-6 oui-text-center">
        <PageMetadata documentTitle="Something went wrong" />
        <BrandMark variant="logo" />
        <h1 className="oui-text-2xl oui-font-semibold">
          {statusCode} - Something went wrong
        </h1>
        <Link className="oui-text-link oui-underline" href="/trade">
          Go to trade
        </Link>
      </main>
    </>
  );
}

ErrorPage.getInitialProps = ({ res, err }: NextPageContext) => ({
  statusCode: res?.statusCode ?? err?.statusCode ?? 500,
});
