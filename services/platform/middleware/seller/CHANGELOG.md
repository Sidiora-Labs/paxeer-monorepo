# Changelog

## Unreleased

- Take ordinary PAX transfers from a buyer's wallet: `ShopWallet`, `KeptOffer`, `DurableOfferRepository`.
- `networkReceiptKeys` returns the fixed receipt keys of the network.
- `listWalletPayments` lists every PAX payment that reached the shop's wallet, with late, double and unopened ones, and names what it cannot verify.

## 0.1.0

Use this middleware in an HTTP service to request x402 payments and gate fulfillment on verified receipts.

Includes ES modules and TypeScript declarations and a read-only Paxeer X v7.2.0 example.
