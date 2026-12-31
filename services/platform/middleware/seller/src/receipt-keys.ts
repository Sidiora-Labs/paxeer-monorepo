import type { SequencerReceiptKey } from "@sidioralabs/layerx-sdk";
import { MiddlewareError } from "./index.js";

const LAST_HEIGHT = 0xffff_ffff_ffff_ffffn;

/**
 * The keys the network has registered to sign receipts; any of them may sign. They come with the kit, never from the
 * answer that is checked.
 */
const NETWORK_KEYS: Readonly<Record<string, readonly { readonly keyId: string; readonly publicKey: string; readonly first: bigint; readonly last: bigint }[]>> = {
  "eip155:125": [
    { keyId: "ccab185f0344763c8802d388385bdaed691517fa2adc33d006fb963646568453",
      publicKey: "271897d4c5f17fb1b38a32f130c12456cd540d18945ca466cd8e2410603cb333", first: 1n, last: LAST_HEIGHT },
    { keyId: "3c7e7c49583a805e7a8a08a5ff4e21f8b71ba3350160bb3a343e75f93a70febb",
      publicKey: "c257ae5534d1c0d42aaff8b45106feeb236afe17360875ded804dc5576ef4f5e", first: 1n, last: LAST_HEIGHT },
    { keyId: "a501f12b880bb0154c577e669dab27a901397637677439f3c48eb4cfb8da8d7c",
      publicKey: "c77d9332f13019f9708d73cb1582c7062aa54a747a75e1ffeda0166995086fde", first: 1n, last: LAST_HEIGHT },
    { keyId: "60b14f0ae44f12776d037ab9fbaea477efea67442f02e9d3d06a18da41ebaf73",
      publicKey: "acee53262040370b3a58f84ad8ba97087a43e5d2c501cbf39abbf357d002e9af", first: 1n, last: LAST_HEIGHT },
  ],
};

const bytes = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../gu) ?? [], (byte) => Number.parseInt(byte, 16));

/**
 * The receipt keys of a network. `further` adds a key, for example when the network changes to a new one; an entry with
 * the id of a known key replaces that key, so that its last height can be set.
 */
export function networkReceiptKeys(network: string, further: readonly SequencerReceiptKey[] = []): readonly SequencerReceiptKey[] {
  const known = (Object.hasOwn(NETWORK_KEYS, network) ? NETWORK_KEYS[network]! : []).map((key) => ({
    keyId: bytes(key.keyId), publicKey: bytes(key.publicKey), first_height: key.first, last_height: key.last }));
  const same = (left: Uint8Array, right: Uint8Array): boolean => left.length === right.length && left.every((byte, index) => byte === right[index]);
  const keys = [...known.filter((key) => !further.some((other) => same(other.keyId, key.keyId))), ...further];
  if (keys.length === 0) throw new MiddlewareError("unsupported-payment");
  return keys;
}
