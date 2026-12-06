export const CROSSVERSE_TOKEN_MAP: Record<string, string> = {
  '0xe5ccf339d1c89c7e6c6768b28507f78b861fc1de': 'pax', // PAX ERC-20
  '0x38416f047c53c6d295aff15e2fd296b6c896e2d8': 'sol', // Bridged SOL
  '0x5ba2f89f60f5805512a265bdfbb8984c85b4c9b7': 'eth', // Bridged ETH
  '0x2ce6495af2f6cf20ea1b4d637dc2e882a0276f36': 'bnb', // Bridged BNB
};

export function getCrossverseSymbol(tokenId: string): string | null {
  return CROSSVERSE_TOKEN_MAP[tokenId.toLowerCase()] ?? null;
}
