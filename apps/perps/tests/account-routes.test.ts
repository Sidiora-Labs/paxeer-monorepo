import assert from "node:assert/strict";
import { test } from "node:test";
import type { GetServerSidePropsContext } from "next";
import { getServerSideProps } from "../apps/web/src/pages/[[...route]]";

function resolve(resolvedUrl: string) {
  return getServerSideProps({ resolvedUrl } as GetServerSidePropsContext);
}

test("workspace accepts account URLs, trading links and sign-in callbacks", () => {
  for (const url of [
    "/",
    "/portfolio",
    "/portfolio/history/",
    "/portfolio/orders?side=buy",
    "/portfolio/apiKey",
    "/portfolio/feeTier",
    "/auth/callback?code=example",
    "/trade?symbol=PERP_ETH_USDC",
    "/trade/grid",
    "/markets",
  ])
    assert.deepEqual(resolve(url), { props: {} }, url);
});

test("unknown paths cannot silently open an account or trading screen", () => {
  for (const url of [
    "/missing",
    "/portfolio/missing",
    "/portfolio123",
    "/other/orders",
    "/portfolio/old/orders",
  ]) {
    assert.deepEqual(resolve(url), { notFound: true }, url);
  }
});
