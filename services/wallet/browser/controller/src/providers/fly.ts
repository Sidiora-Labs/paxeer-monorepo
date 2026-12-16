import { randomBytes } from 'node:crypto';
import type { BrowserConfig } from '../config.js';
import { agentFetch, setAgentToken } from '../sessions.js';
import { BrowserUnavailableError, startAgent, type SessionMachine, type SessionMachineInput, type SessionMachineProvider } from './index.js';

interface FlyMachine { id: string; region: string; private_ip?: string; state?: string }
export interface FlyProviderOptions {
  token: string;
  app: string;
  image: string;
  regions: string[];
  warmPool?: number;
  apiUrl?: string;
  fetch?: typeof fetch;
  startAgent?: typeof startAgent;
}

export class FlyProvider implements SessionMachineProvider {
  readonly available = true;
  private readonly inputs = new Map<string, SessionMachineInput>();
  private readonly machines = new Map<string, SessionMachine>();
  private readonly pool: SessionMachine[] = [];
  private readonly request: typeof fetch;
  private replenishing: Promise<void> | undefined;
  private closed = false;
  constructor(private readonly options: FlyProviderOptions) {
    if (!options.token || !options.app || !options.image || !options.regions.length) throw new BrowserUnavailableError();
    this.request = options.fetch ?? fetch;
  }
  private async api(path: string, method: string, body?: unknown) {
    const response = await this.request(`${this.options.apiUrl ?? 'https://api.machines.dev/v1'}/apps/${encodeURIComponent(this.options.app)}/machines${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${this.options.token}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (method === 'DELETE' && response.status === 404) return undefined;
    if (!response.ok) { await response.body?.cancel(); throw new BrowserUnavailableError(); }
    return response.status === 204 ? undefined : response.json();
  }
  private async provision(region: string): Promise<SessionMachine> {
    const token = randomBytes(32).toString('hex');
    const result = await this.api('', 'POST', {
      region, skip_launch: true,
      config: { image: this.options.image, auto_destroy: false, restart: { policy: 'no' },
        env: { PORT: '3103', HOST: '::', AGENT_TOKEN: token },
        guest: { cpu_kind: 'shared', cpus: 1, memory_mb: 1024 }, services: [], mounts: [] },
    }) as FlyMachine;
    if (!result || !/^[a-zA-Z0-9_-]+$/.test(result.id)) throw new BrowserUnavailableError();
    const host = `${result.id}.vm.${this.options.app}.internal`;
    const machine = { id: result.id, session_id: '', region: result.region ?? region,
      api_url: `http://${host}:3103`, stream_url: `ws://${host}:3103/stream` };
    setAgentToken(machine, token);
    this.machines.set(machine.id, machine);
    return machine;
  }
  async initialize() { await this.replenish(); }
  private replenish(): Promise<void> {
    if (this.replenishing) return this.replenishing;
    this.replenishing = (async () => {
      while (!this.closed && this.pool.length < (this.options.warmPool ?? 0)) {
        const machine = await this.provision(this.options.regions[this.pool.length % this.options.regions.length]!);
        try {
          await this.api(`/${encodeURIComponent(machine.id)}/start`, 'POST');
          await this.api(`/${encodeURIComponent(machine.id)}/wait?state=started&timeout=30`, 'GET');
          await this.stop(machine);
          await this.api(`/${encodeURIComponent(machine.id)}/wait?state=stopped&timeout=30`, 'GET');
        } catch (error) {
          await this.destroy(machine);
          throw error;
        }
        this.pool.push(machine);
      }
    })().finally(() => { this.replenishing = undefined; });
    return this.replenishing;
  }
  async create(input: SessionMachineInput): Promise<SessionMachine> {
    if (this.closed) throw new BrowserUnavailableError();
    const regions = [...this.options.regions];
    if (input.region && regions.includes(input.region)) regions.unshift(...regions.splice(regions.indexOf(input.region), 1));
    let machine: SessionMachine | undefined;
    for (const region of regions) {
      const index = this.pool.findIndex(candidate => candidate.region === region);
      if (index >= 0) { machine = this.pool.splice(index, 1)[0]; break; }
      try { machine = await this.provision(region); break; } catch { /* Try the next configured region. */ }
    }
    if (!machine) throw new BrowserUnavailableError();
    machine.session_id = input.session_id;
    this.inputs.set(machine.id, { session_id: input.session_id, url: input.url, viewport: { ...input.viewport }, touch: input.touch });
    void this.replenish().catch(() => {});
    return machine;
  }
  async start(machine: SessionMachine) {
    const input = this.inputs.get(machine.id);
    if (!input) throw new BrowserUnavailableError();
    await this.api(`/${encodeURIComponent(machine.id)}/start`, 'POST');
    await this.api(`/${encodeURIComponent(machine.id)}/wait?state=started&timeout=30`, 'GET');
    // Machine state precedes the agent listener becoming ready.
    const deadline = Date.now() + 30_000;
    while (true) {
      try {
        const response = await agentFetch(machine, this.request)(new URL('/healthz', machine.api_url), { signal: AbortSignal.timeout(2000) });
        await response.body?.cancel();
        if (response.ok) break;
      } catch { /* Wait for the private listener. */ }
      if (Date.now() >= deadline) throw new BrowserUnavailableError();
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    await (this.options.startAgent ?? startAgent)(machine, input, agentFetch(machine, this.request));
  }
  async stop(machine: SessionMachine) { await this.api(`/${encodeURIComponent(machine.id)}/stop`, 'POST', { signal: 'SIGTERM', timeout: '5s' }); }
  async destroy(machine: SessionMachine) {
    await this.api(`/${encodeURIComponent(machine.id)}?force=true`, 'DELETE');
    this.inputs.delete(machine.id);
    this.machines.delete(machine.id);
    const index = this.pool.findIndex(candidate => candidate.id === machine.id);
    if (index >= 0) this.pool.splice(index, 1);
  }
  async close() {
    this.closed = true;
    await this.replenishing?.catch(() => {});
    const results = await Promise.allSettled([...this.machines.values()].map(machine => this.destroy(machine)));
    if (results.some(result => result.status === 'rejected')) throw new BrowserUnavailableError();
  }
}

export function createFlyProvider(config: BrowserConfig) {
  return new FlyProvider({ token: config.flyToken!, app: config.flyApp!, image: config.flyImage!,
    regions: config.regions, warmPool: config.warmPool });
}
