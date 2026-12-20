import util from 'node:util';
import { createHash } from 'node:crypto';
import { ethers } from 'ethers';
import {
    QueryClient,
    setupBankExtension,
    BankExtension,
    SigningStargateClient,
    defaultRegistryTypes,
} from '@cosmjs/stargate';
import { Tendermint34Client } from '@cosmjs/tendermint-rpc';
import { DirectSecp256k1HdWallet, Registry } from '@cosmjs/proto-signing';
import { stringToPath } from '@cosmjs/crypto';
import { toBech32 } from '@cosmjs/encoding';
import { coins } from '@cosmjs/amino';
import { QueryBalanceRequest, QueryBalanceResponse } from 'cosmjs-types/cosmos/bank/v1beta1/query';
import { paxProtoRegistry, Encoder } from '@sidioralabs/pax-cosmos/encoding';
import { Endpoints } from '../config/endpoints';
import { waitUntil, rpcResult, queryPaxChainHeight } from './chainUtils';
import { PAX_HD_PATH, DOCKER_NODE, DOCKER_KEY_PASSWORD, PAXD_ENV } from './constants';

const exec = util.promisify(require('node:child_process').exec);

// 10^12 uhpx == 10^6 PAX. Matches shared/Funder.fundAdminOnPax.
const DEFAULT_FUND_UHPX = '1000000000000';

/** A `pax`-prefixed HD wallet derived from `mnemonic` at the shared coin-type-118 path. */
function paxWalletFromMnemonic(mnemonic: string): Promise<DirectSecp256k1HdWallet> {
    return DirectSecp256k1HdWallet.fromMnemonic(mnemonic, {
        prefix: 'pax',
        hdPaths: [stringToPath(PAX_HD_PATH)],
    });
}

let clientPromise: Promise<QueryClient & BankExtension> | undefined;

async function bankClient(): Promise<QueryClient & BankExtension> {
    if (!clientPromise) {
        clientPromise = (async () => {
            const tm = await Tendermint34Client.connect(Endpoints.pax.cosmosRpc);
            return QueryClient.withExtensions(tm, setupBankExtension);
        })();
    }
    return clientPromise;
}

export interface CosmosBankSend {
    hash: string;
    height: number;
    code: number;
    from: string;
    to: string;
    amountUhpx: bigint;
    gasUsed: bigint;
}

/** A fresh random BIP39 mnemonic (coin type 118) — used to mint an ephemeral admin. */
export async function generateMnemonic(length: 12 | 24 = 24): Promise<string> {
    const wallet = await DirectSecp256k1HdWallet.generate(length, {
        prefix: 'pax',
        hdPaths: [stringToPath(PAX_HD_PATH)],
    });
    return wallet.mnemonic;
}

/** A fresh, never-funded `pax1…` bech32 address (with its backing mnemonic). */
export async function generatePaxAddress(): Promise<string> {
    const wallet = await DirectSecp256k1HdWallet.generate(12, {
        prefix: 'pax',
        hdPaths: [stringToPath(PAX_HD_PATH)],
    });
    const [account] = await wallet.getAccounts();
    return account.address;
}

/** bech32 `pax1…` address for a mnemonic (cosmos coin type 118). */
export async function paxAddressFromMnemonic(mnemonic: string): Promise<string> {
    const wallet = await paxWalletFromMnemonic(mnemonic);
    const [account] = await wallet.getAccounts();
    return account.address;
}

/**
 * Sign and broadcast a native Cosmos `bank` MsgSend (uhpx) and wait for inclusion;
 * returns the block height so callers can line it up against the EVM block at the same
 * height. A pure Cosmos transaction — it must NOT surface through any EVM JSON-RPC
 * (eth_getBlockReceipts, eth_getBlockByNumber, …).
 */
export async function cosmosBankSend(
    mnemonic: string,
    toPaxAddress: string,
    amountUhpx: bigint,
): Promise<CosmosBankSend> {
    const wallet = await paxWalletFromMnemonic(mnemonic);
    const [account] = await wallet.getAccounts();
    const client = await SigningStargateClient.connectWithSigner(Endpoints.pax.cosmosRpc, wallet);
    try {
        const fee = { amount: coins(24500, 'uhpx'), gas: '200000' };
        const res = await client.sendTokens(
            account.address,
            toPaxAddress,
            coins(amountUhpx.toString(), 'uhpx'),
            fee,
            'rpc_tests dual-vm block',
        );
        return {
            hash: res.transactionHash,
            height: Number(res.height),
            code: res.code,
            from: account.address,
            to: toPaxAddress,
            amountUhpx,
            gasUsed: BigInt(res.gasUsed),
        };
    } finally {
        client.disconnect();
    }
}

export async function bankBalanceUhpx(paxAddress: string, height?: number): Promise<bigint> {
    const qc = await bankClient();
    if (height === undefined) {
        const coin = await qc.bank.balance(paxAddress, 'uhpx');
        return BigInt(coin.amount);
    }
    const request = QueryBalanceRequest.encode({ address: paxAddress, denom: 'uhpx' }).finish();
    const { value } = await qc.queryAbci('/cosmos.bank.v1beta1.Query/Balance', request, height);
    const { balance } = QueryBalanceResponse.decode(value);
    return balance ? BigInt(balance.amount) : 0n;
}

/**
 * The cosmos module account for `fee_collector` (where EVM tx fees accrue), derived the
 * Cosmos SDK way: bech32 of the first 20 bytes of sha256("fee_collector").
 */
export function feeCollectorCosmosAddress(paxPrefix: string): string {
    const hash = createHash('sha256').update('fee_collector').digest();
    return toBech32(paxPrefix, hash.subarray(0, 20));
}

/** True when a local `pax-node-0` docker container is running. */
export async function isPaxDocker(): Promise<boolean> {
    try {
        const { stdout } = await exec(
            `docker ps --filter 'name=${DOCKER_NODE}' --format '{{.Names}}'`,
        );
        return stdout.includes(DOCKER_NODE);
    } catch {
        return false;
    }
}

/** Genesis identity includes the complete canonical document, not just a reusable chain id. */
export function canonicalGenesis(value: unknown): string {
    if (Array.isArray(value)) return '[' + value.map(canonicalGenesis).join(',') + ']';
    if (value !== null && typeof value === 'object') {
        const record = value as Record<string, unknown>;
        return (
            '{' +
            Object.keys(record)
                .sort()
                .map((key) => JSON.stringify(key) + ':' + canonicalGenesis(record[key]))
                .join(',') +
            '}'
        );
    }
    const encoded = JSON.stringify(value);
    if (encoded === undefined) throw new Error('Invalid genesis value');
    return encoded;
}

export function assertSameChainGenesis(configured: any, container: any): void {
    if (
        !configured ||
        !container ||
        typeof configured.chain_id !== 'string' ||
        !configured.chain_id ||
        !configured.genesis_time ||
        !configured.app_state ||
        canonicalGenesis(configured) !== canonicalGenesis(container)
    ) {
        throw new Error(
            'Docker funding refused: configured endpoint and container have different genesis identities',
        );
    }
}

export async function assertDockerChainBinding(provider: ethers.JsonRpcProvider): Promise<void> {
    const options = { deadline: Date.now() + 30_000 };
    const height = await queryPaxChainHeight(undefined, options);
    const selected = await provider.send('eth_getBlockByNumber', [
        ethers.toQuantity(height),
        false,
    ]);
    const configured = await rpcResult(
        Endpoints.pax.evmRpc,
        'eth_getBlockByNumber',
        [ethers.toQuantity(height), false],
        options,
    );
    if (!selected || selected.hash !== configured.hash)
        throw new Error('Funding provider is on a different EVM chain');
    const { stdout } = await exec(
        `docker inspect --format '{{json .NetworkSettings.Ports}}' ${DOCKER_NODE}`,
    );
    const ports = JSON.parse(stdout)['26657/tcp'] as { HostIp: string; HostPort: string }[] | null;
    if (!ports || ports.length === 0)
        throw new Error('Docker funding requires a published Cosmos RPC port');
    const binding = ports[0];
    const host =
        binding.HostIp === '0.0.0.0' || binding.HostIp === '::' ? '127.0.0.1' : binding.HostIp;
    if (!/^[0-9]+$/.test(binding.HostPort)) throw new Error('Invalid Docker Cosmos RPC port');
    const containerRpc = `http://${host.includes(':') ? '[' + host + ']' : host}:${
        binding.HostPort
    }`;
    const [endpointGenesis, containerGenesis] = await Promise.all([
        rpcResult(Endpoints.pax.cosmosRpc, 'genesis', {}, options),
        rpcResult(containerRpc, 'genesis', {}, options),
    ]);
    assertSameChainGenesis(endpointGenesis.genesis, containerGenesis.genesis);
}

async function bankSendFromContainerAdmin(toPaxAddress: string, amountUhpx: string): Promise<void> {
    const { stdout } = await exec(
        `docker exec ${DOCKER_NODE} /bin/bash -c '${PAXD_ENV} && printf "${DOCKER_KEY_PASSWORD}\\n" | paxd keys show admin -a'`,
    );
    const containerAdmin = stdout.trimEnd();
    await exec(
        `docker exec ${DOCKER_NODE} /bin/bash -c '${PAXD_ENV} && printf "${DOCKER_KEY_PASSWORD}\\n" | paxd tx bank send ${containerAdmin} ${toPaxAddress} ${amountUhpx}uhpx --fees 24500uhpx -b sync -y'`,
    );
}

/**
 * Broadcast MsgAssociate so the account's pubkey lands on-chain. Until an account is
 * associated, Pax cannot map its cosmos balance to its EVM address and
 * eth_getBalance returns 0. Tolerates an already-associated account.
 */
async function associate(mnemonic: string, paxAddress: string): Promise<void> {
    const wallet = await paxWalletFromMnemonic(mnemonic);
    const registry = new Registry([...paxProtoRegistry, ...defaultRegistryTypes]);
    const client = await SigningStargateClient.connectWithSigner(Endpoints.pax.cosmosRpc, wallet, {
        registry,
    });
    const msg = {
        typeUrl: `/${Encoder.evm.MsgAssociate.$type}`,
        value: Encoder.evm.MsgAssociate.fromPartial({
            sender: paxAddress,
            custom_message: 'new_rpc_tests bootstrap',
        }),
    };
    const fee = { amount: coins(21000, 'uhpx'), gas: '200000' };
    try {
        await client.signAndBroadcast(paxAddress, [msg], fee, 'associate');
    } catch (e: any) {
        // An already-associated account rejects a second association; that's fine —
        // the final balance check below is the real gate.
        if (!/already|associated/i.test(e?.message ?? '')) throw e;
    } finally {
        client.disconnect();
    }
}

/**
 * Mirror of UserFactory.fundAdminOnPax: give the admin a spendable EVM balance on a
 * local Pax docker devnet. Funding alone is not enough — Pax only exposes an EVM balance
 * once the account is associated — so bank-send uhpx to the admin's cosmos address from
 * the in-container `admin` key, then broadcast MsgAssociate. Idempotent (returns early
 * when the admin already has an EVM balance). Throws when no local docker devnet is
 * running (point at a pre-funded admin via PAX_ADMIN_MNEMONIC instead).
 */
export async function fundAdminOnPax(
    adminEvmAddress: string,
    mnemonic: string,
    provider: ethers.JsonRpcProvider,
    amountUhpx = DEFAULT_FUND_UHPX,
): Promise<void> {
    if ((await provider.getBalance(adminEvmAddress)) > 0n) return;

    if (!(await isPaxDocker())) {
        throw new Error(
            `fundAdminOnPax: admin ${adminEvmAddress} has no EVM balance and no local ` +
                `${DOCKER_NODE} container is running to fund it. Start the cluster ` +
                '(cd pax-chain && make docker-cluster-start) or set PAX_ADMIN_MNEMONIC to a ' +
                'pre-funded account.',
        );
    }

    await assertDockerChainBinding(provider);
    const paxAddress = await paxAddressFromMnemonic(mnemonic);
    await bankSendFromContainerAdmin(paxAddress, amountUhpx);
    // Wait for the bank send to land so association has gas to spend.
    await waitUntil(async () => ((await bankBalanceUhpx(paxAddress)) > 0n ? true : null), {
        timeoutMs: 30_000,
        label: 'admin pax bank balance',
    });
    await associate(mnemonic, paxAddress);
    await waitUntil(async () => ((await provider.getBalance(adminEvmAddress)) > 0n ? true : null), {
        timeoutMs: 30_000,
        label: 'admin evm balance after association',
    });
}
