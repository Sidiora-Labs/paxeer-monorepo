import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

// Chain-reserved addresses in address-inventory.md. Omit retired LayerX rails.
const slots = {
  bank: 0x1001, wasmd: 0x1002, json: 0x1003, addr: 0x1004,
  staking: 0x1005, gov: 0x1006, distribution: 0x1007, oracle: 0x1008,
  ibc: 0x1009, pointerview: 0x100a, pointer: 0x100b, solo: 0x100c,
  p256: 0x1011, perps: 0x1015, layerxbridge: 0x1016, launchpad: 0x1017,
  feetoken: 0x1018, xweb: 0x1019, pricefeed: 0x1020, pecor: 0x1021,
  orders: 0x1022, stoporders: 0x1023, quoter: 0x1024, vault: 0x1025,
};

const precompiles = {};
for (const [name, slot] of Object.entries(slots)) {
  const file = slot >= 0x1021 ? 'spot/abi/' + name
    : ['pricefeed', 'perps'].includes(name) ? name + '/abi/abi' : name + '/abi';
  const abi = JSON.parse(readFileSync('../precompiles/' + file + '.json', 'utf8'));
  if (!Array.isArray(abi) || !abi.length) throw new Error('Invalid ABI for ' + name);
  precompiles[name] = { address: '0x' + slot.toString(16).padStart(40, '0'), abi };
}

mkdirSync('dist', { recursive: true });
const data = JSON.stringify(precompiles);
writeFileSync('dist/index.cjs', 'exports.chainId = 125;\nexports.precompiles = ' + data + ';\n');
writeFileSync('dist/index.d.ts',
  'export declare const chainId: 125;\nexport declare const precompiles: ' + data + ';\n');
