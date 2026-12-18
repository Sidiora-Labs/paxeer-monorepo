import Link from "next/link";
import { PageMetadata } from "../PageMetadata";

export default function NotFound() {
  return (
    <main className="oui-flex oui-min-h-screen oui-flex-col oui-items-center oui-justify-center oui-gap-4 oui-p-6 oui-text-center">
      <PageMetadata documentTitle="Page not found" />
      <img
        src="/brand/paxeer-x.png"
        width={32}
        height={32}
        alt="Paxeer Xtrades"
      />
      <h1 className="oui-text-2xl oui-font-semibold">404 - Page not found</h1>
      <Link className="oui-underline" href="/portfolio">
        Go to portfolio
      </Link>
      <Link className="oui-underline" href="/trade">
        Go to trade
      </Link>
    </main>
  );
}
