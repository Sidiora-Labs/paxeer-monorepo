import type { SmartContract } from 'types/api/contract';

import { describe, expect, it } from 'vitest';

import { getVerifiedTwin } from './utils';

const contract = (overrides: Partial<SmartContract> = {}): SmartContract => ({
  deployed_bytecode: '0x60016000',
  creation_bytecode: null,
  creation_status: 'success',
  abi: null,
  compiler_version: null,
  evm_version: null,
  optimization_enabled: null,
  optimization_runs: null,
  name: null,
  verified_at: null,
  is_blueprint: false,
  is_verified: false,
  is_verified_via_eth_bytecode_db: false,
  is_changed_bytecode: false,
  conflicting_implementations: null,
  is_verified_via_sourcify: false,
  is_fully_verified: false,
  is_partially_verified: false,
  sourcify_repo_url: null,
  source_code: 'contract Example {}',
  constructor_args: null,
  decoded_constructor_args: null,
  can_be_visualized_via_sol2uml: false,
  file_path: 'Example.sol',
  additional_sources: [],
  external_libraries: null,
  verified_twin_address_hash: null,
  language: 'solidity',
  license_type: null,
  ...overrides,
});

describe('contract display helpers', () => {
  const twin = '0x0000000000000000000000000000000000000001';

  it('ignores a verified twin for a known proxy', () => {
    expect(getVerifiedTwin(contract({ verified_twin_address_hash: twin, proxy_type: 'eip1967' }))).toBeUndefined();
  });

  it('returns the data service verified twin for an unverified contract', () => {
    expect(getVerifiedTwin(contract({ verified_twin_address_hash: twin }))).toBe(twin);
    expect(getVerifiedTwin(contract({ verified_twin_address_hash: twin, proxy_type: null }))).toBe(twin);
    expect(getVerifiedTwin(contract({ verified_twin_address_hash: twin, proxy_type: 'unknown' }))).toBe(twin);
    expect(getVerifiedTwin(contract({ verified_twin_address_hash: twin, deployed_bytecode: '0x00', source_code: null }))).toBe(twin);
    expect(getVerifiedTwin(contract({ is_verified: true, verified_twin_address_hash: twin }))).toBeUndefined();
    expect(getVerifiedTwin(contract({ is_changed_bytecode: true, verified_twin_address_hash: twin }))).toBeUndefined();
  });
});
