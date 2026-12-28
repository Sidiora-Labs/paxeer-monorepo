import { BrandMark } from "@paxeer-network/ui/icon/paxeer-network";
import { Attribution, RegionStrip } from "../legal/RegionNotice";
import Link from "next/link";
import { PageMetadata } from "../PageMetadata";

export default function NotFound() {
  return (
    <>
      <RegionStrip />
      <main className="oui-flex oui-min-h-screen oui-flex-col oui-items-center oui-justify-center oui-gap-4 oui-p-6 oui-text-center">
        <PageMetadata documentTitle="Page not found" />
        <BrandMark variant="logo" />
        <h1 className="oui-text-2xl oui-font-semibold">404 - Page not found</h1>
        <Link className="oui-text-link oui-underline" href="/portfolio">
          Go to portfolio
        </Link>
        <Link className="oui-text-link oui-underline" href="/trade">
          Go to trade
        </Link>
        <Attribution />
      </main>
    </>
  );
}
