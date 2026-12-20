import { ethers } from 'ethers';
import type { RequestArguments } from '@sidioralabs/paxeer-wallet';
import type { SessionChannel } from '@/lib/wallet/v2/session';

export class NodeDouble extends ethers.JsonRpcProvider {
  readonly calls: RequestArguments[] = [];
  readonly sent: string[] = [];
  feeCalls = 0;

  constructor() {
    super('http://localhost', 125, { staticNetwork: true });
  }

  override async send(
    method: string,
    params: readonly unknown[] | Record<string, unknown>
  ): Promise<unknown> {
    this.calls.push({ method, params });
    switch (method) {
      case 'eth_getBalance':
        return '0x2a';
      case 'eth_getTransactionCount':
        return '0x0';
      case 'eth_estimateGas':
        return '0x5208';
      case 'eth_sendRawTransaction': {
        if (!Array.isArray(params) || typeof params[0] !== 'string')
          throw new Error('TRANSACTION_REQUIRED');
        this.sent.push(params[0]);
        return ethers.keccak256(params[0]);
      }
      default:
        throw new Error('READ_UNAVAILABLE');
    }
  }

  override async getFeeData(): Promise<ethers.FeeData> {
    this.feeCalls += 1;
    return new ethers.FeeData(null, 200_000_000_000n, 100_000_000_000n);
  }
}

export class CredentialsDouble implements Pick<CredentialsContainer, 'create' | 'get'> {
  creates = 0;
  gets = 0;
  readonly secrets = new Map<string, CryptoKey>();

  private async answer(id: Uint8Array, extensions?: AuthenticationExtensionsClientInputs) {
    const secret = this.secrets.get(ethers.hexlify(id));
    if (!secret) return null;
    const { prf } = extensions as AuthenticationExtensionsClientInputs & {
      prf: { eval: { first: Uint8Array<ArrayBuffer> } };
    };
    const first = await crypto.subtle.sign('HMAC', secret, prf.eval.first);
    return {
      id: ethers.hexlify(id),
      type: 'public-key',
      rawId: new Uint8Array(id).buffer,
      getClientExtensionResults: () => ({ prf: { enabled: true, results: { first } } }),
    };
  }

  async create(options: CredentialCreationOptions = {}): Promise<Credential | null> {
    this.creates += 1;
    const id = crypto.getRandomValues(new Uint8Array(16));
    this.secrets.set(
      ethers.hexlify(id),
      await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    );
    return this.answer(id, options.publicKey?.extensions);
  }

  async get(options: CredentialRequestOptions = {}): Promise<Credential | null> {
    this.gets += 1;
    const id = options.publicKey?.allowCredentials?.[0]?.id;
    if (!id) return null;
    const bytes = ArrayBuffer.isView(id)
      ? new Uint8Array(id.buffer, id.byteOffset, id.byteLength)
      : new Uint8Array(id);
    return this.answer(bytes, options.publicKey?.extensions);
  }
}

export class BrowserChannel extends EventTarget implements SessionChannel {
  static opened: BrowserChannel[] = [];
  closed = false;
  constructor(readonly name: string) {
    super();
    BrowserChannel.opened.push(this);
  }
  readonly messages: unknown[] = [];
  postMessage(message: unknown): void {
    this.messages.push(structuredClone(message));
    for (const channel of BrowserChannel.opened) {
      if (channel !== this && !channel.closed && channel.name === this.name) {
        channel.dispatchEvent(new MessageEvent('message', { data: structuredClone(message) }));
      }
    }
  }
  close(): void {
    this.closed = true;
  }
}

export class BrowserWindow extends EventTarget {
  readonly BroadcastChannel = BrowserChannel;
}
export class BrowserDocument extends EventTarget {
  hidden = false;
}
