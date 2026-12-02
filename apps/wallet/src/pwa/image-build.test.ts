import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { expect, test } from 'vitest';

const app = path.resolve(__dirname, '../..');
const root = path.resolve(app, '../..');
const script = path.join(app, 'scripts/check-image-build.mjs');
const timeout = 180_000;

function image_build_type_check_reads_no_file_outside_the_copy_sources() {
  const result = spawnSync(process.execPath, [script, '--program'], {
    cwd: root,
    encoding: 'utf8',
    timeout,
  });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(result.stdout).toContain('Step 2:');
}

function image_build_check_names_a_module_outside_the_copy_sources_for_the_base_configuration() {
  const result = spawnSync(
    process.execPath,
    [script, '--program', '--project', 'apps/wallet/tsconfig.json'],
    {
      cwd: root,
      encoding: 'utf8',
      timeout,
    }
  );
  expect(result.error).toBeUndefined();
  expect(result.status).not.toBeNull();
  expect(result.status).not.toBe(0);
  const output = result.stdout + result.stderr;
  expect(output).toContain('Module outside the copy sources:');
  expect(
    [
      'sdk/platform/conformance/fixtures/sequencer-receipt-v1.json',
      'daemon/committed-fixture/vectors/vector-v4-committed.json',
      'sdk/platform/conformance/fixtures/vector-v4-committed.json',
      'tests/vectors/names/indexer_api_v1.json',
      'apps/perps/packages/paxeer-backend/src/core/network/spot_abi/PECOROrders',
      'apps/perps/packages/paxeer-backend/src/core/network/spot_abi/PECORStopOrders',
      'services/platform/hosted/indexer/src/explorer_fixtures/token_transfers_page1.json',
      'services/platform/hosted/indexer/src/explorer_fixtures/token_transfers_page2.json',
      'services/platform/hosted/indexer/src/explorer_fixtures/transactions.json',
    ].some((module) => output.includes(module)),
    output
  ).toBe(true);
}

function image_build_type_check_leaves_out_case_files_and_their_support() {
  const file = path.join(app, 'tsconfig.build.json');
  const config = ts.readConfigFile(file, ts.sys.readFile);
  expect(config.error).toBeUndefined();
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, app, undefined, file);
  expect(parsed.errors).toEqual([]);
  const roots = parsed.fileNames.map((fileName) =>
    path.relative(app, fileName).split(path.sep).join('/')
  );
  expect(roots.length).toBeGreaterThan(0);
  for (const fileName of roots) {
    expect(fileName).not.toMatch(/\.(test|spec)\./);
    expect(fileName).not.toMatch(/(^|\/)(test|tests|__tests__|fixtures|e2e)(\/|$)/);
  }
  for (const fileName of [
    'src/account/test/endpoint.test.ts',
    'src/account/test/endpoint.ts',
    'src/account/test/receiptEndpoint.ts',
    'src/lib/pns.indexer.test.ts',
    'src/lib/swap/sdk/swap-confirmation-and-order-records.test.ts',
    'src/lib/wallet-read-and-notification-contracts.test.ts',
    'src/app/api/health/health-test-fixture.ts',
    'src/server/atomic-json-store-fixture.ts',
    'src/lib/swap/evm-22-33-121.fixture.ts',
    'vitest.config.ts',
    'playwright.wallet-app.config.ts',
  ])
    expect(roots).not.toContain(fileName);
  expect(roots).toContain('src/app/layout.tsx');
}

async function image_build_settings_name_the_build_configuration() {
  const { default: config } = await import(
    /* @vite-ignore */ pathToFileURL(path.join(app, 'next.config.mjs')).href
  );
  expect(config.typescript.tsconfigPath).toBe('tsconfig.build.json');
  expect(config.typescript).not.toHaveProperty('ignoreBuildErrors');
}

function image_build_configuration_states_its_own_include_list() {
  const config = JSON.parse(readFileSync(path.join(app, 'tsconfig.build.json'), 'utf8'));
  expect(config.extends).toBe('./tsconfig.json');
  expect(config.include).toEqual([
    'next-env.d.ts',
    '**/*.ts',
    '**/*.tsx',
    '.next/types/**/*.ts',
    '.next/dev/types/**/*.ts',
  ]);
}

test(
  image_build_type_check_reads_no_file_outside_the_copy_sources,
  { timeout: timeout + 10_000 },
  image_build_type_check_reads_no_file_outside_the_copy_sources
);
test(
  image_build_check_names_a_module_outside_the_copy_sources_for_the_base_configuration,
  { timeout: timeout + 10_000 },
  image_build_check_names_a_module_outside_the_copy_sources_for_the_base_configuration
);
test(
  image_build_type_check_leaves_out_case_files_and_their_support,
  image_build_type_check_leaves_out_case_files_and_their_support
);
test(
  image_build_settings_name_the_build_configuration,
  image_build_settings_name_the_build_configuration
);
test(
  image_build_configuration_states_its_own_include_list,
  image_build_configuration_states_its_own_include_list
);
