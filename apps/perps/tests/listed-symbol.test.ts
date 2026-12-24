import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  catalogNamesText,
  listedTradingSymbol,
} from "../apps/web/src/native/listedSymbol.ts";

const listedNames = ["PERP_ETH_USDC", "PERP_PAX_USDC", "PERP_BTC_USDC"];

function aShortMarketNameOfTheAddressBecomesItsListedName() {
  for (const name of ["PAX", "PERP_PAX", "PAX_USDC", "PERP_PAX_USDC"]) {
    assert.equal(listedTradingSymbol(name, listedNames), "PERP_PAX_USDC");
  }
}

test(aShortMarketNameOfTheAddressBecomesItsListedName);

function aMarketNameInLowerCaseBecomesItsListedName() {
  for (const name of ["perp_eth_usdc", "eth"]) {
    assert.equal(listedTradingSymbol(name, listedNames), "PERP_ETH_USDC");
  }
  assert.equal(listedTradingSymbol("pax", listedNames), "PERP_PAX_USDC");
  assert.equal(
    listedTradingSymbol("Perp_Btc_Usdc", listedNames),
    "PERP_BTC_USDC",
  );
}

test(aMarketNameInLowerCaseBecomesItsListedName);

function anUnknownMarketNameOfTheAddressGivesNoListedName() {
  for (const name of [
    "PERP_NOPE_USDC",
    "NOPE",
    "",
    undefined,
    "PERP_",
    " PAX",
  ]) {
    assert.equal(listedTradingSymbol(name, listedNames), undefined);
  }
  assert.equal(listedTradingSymbol("PAX", []), undefined);
}

test(anUnknownMarketNameOfTheAddressGivesNoListedName);

function theCatalogTextFollowsNamesAndFlagsAlone() {
  const catalog = [
    { symbol: "ETH", enabled: true, price: 2000 },
    { symbol: "PAX", enabled: false, price: 1 },
  ];
  assert.equal(catalogNamesText([]), "");
  const text = catalogNamesText(catalog);
  assert.equal(text, "ETH:true,PAX:false");
  assert.equal(
    catalogNamesText(
      catalog.map((entry) => ({ ...entry, price: entry.price + 1 })),
    ),
    text,
  );
  assert.notEqual(
    catalogNamesText([{ ...catalog[0], enabled: false }, catalog[1]]),
    text,
  );
  assert.notEqual(
    catalogNamesText([{ ...catalog[0], symbol: "BTC" }, catalog[1]]),
    text,
  );
  assert.notEqual(catalogNamesText([catalog[1], catalog[0]]), text);
}

test(theCatalogTextFollowsNamesAndFlagsAlone);

function theTradeViewTakesItsMarketFromTheListedName() {
  const shell = readFileSync(
    new URL("../apps/web/src/native/PaxeerWorkspace.tsx", import.meta.url),
    "utf8",
  );
  assert.match(shell, /\blistedTradingSymbol\s*\(/);
  assert.match(shell, /\bcatalogNamesText\s*\(/);
  assert.match(shell, /\buseSyncExternalStore\b/);
  assert.match(shell, /shallow: true/);
  const normalized = shell.replace(/\s+/g, " ");
  assert.doesNotMatch(
    normalized,
    /\? router\.query\.symbol : ["']PERP_ETH_USDC["']/,
  );
  assert.match(shell, /<TradingPage\s+symbol=\{symbol\}/);
  assert.equal((shell.match(/\bsymbol=\{symbol\}/g) ?? []).length, 1);
}

test(theTradeViewTakesItsMarketFromTheListedName);
