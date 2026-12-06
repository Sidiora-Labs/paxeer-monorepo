import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentFetch, agentToken } from '../sessions.js';
import { BrowserUnavailableError, startAgent, type SessionMachine, type SessionMachineInput, type SessionMachineProvider } from './index.js';

export interface LocalProviderOptions {
  root: string;
  entry?: string;
  args?: string[];
  chromiumExecutable?: string;
}
interface LocalMachine { machine: SessionMachine; input: SessionMachineInput; directory: string; child?: ChildProcess }

export class LocalProvider implements SessionMachineProvider {
  readonly available = true;
  private readonly machines = new Map<string, LocalMachine>();
  constructor(private readonly options: LocalProviderOptions) {}
  async create(input: SessionMachineInput) {
    const directory = await mkdtemp(join(this.options.root, 'browser-'));
    const port = await new Promise<number>((resolve, reject) => {
      const server = createServer();
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        server.close(error => error ? reject(error) : resolve(typeof address === 'object' && address ? address.port : 0));
      });
    });
    const machine: SessionMachine = { id: input.session_id, session_id: input.session_id, region: 'local',
      api_url: `http://127.0.0.1:${port}`, stream_url: `ws://127.0.0.1:${port}/stream` };
    this.machines.set(machine.id, { machine, input: { session_id: input.session_id, url: input.url,
      viewport: { ...input.viewport }, touch: input.touch }, directory });
    return machine;
  }
  async start(machine: SessionMachine) {
    const entry = this.machines.get(machine.id);
    if (!entry || entry.child) throw new BrowserUnavailableError();
    const agent = this.options.entry ?? fileURLToPath(new URL('../../../agent/dist/index.js', import.meta.url));
    const loader = agent.endsWith('.ts') ? ['--import', import.meta.resolve('tsx')] : [];
    const child = spawn(process.execPath, [...loader, agent, ...(this.options.args ?? [])], {
      cwd: entry.directory, detached: true, stdio: 'ignore',
      // Process caches belong to the session; the agent sets Chromium's socket directory separately.
      env: { PATH: process.env.PATH, HOME: entry.directory, TMPDIR: entry.directory,
        PORT: new URL(machine.api_url).port, HOST: '127.0.0.1', AGENT_TOKEN: agentToken(machine),
        BROWSER_PROFILE_DIR: join(entry.directory, 'profile'),
        ...(this.options.chromiumExecutable ? { CHROMIUM_EXECUTABLE_PATH: this.options.chromiumExecutable } : {}) },
    });
    entry.child = child;
    let failed = false;
    child.once('error', () => { failed = true; });
    const deadline = Date.now() + 20_000;
    while (!failed && child.exitCode === null && Date.now() < deadline) {
      let ready = false;
      try {
        const response = await agentFetch(machine)(new URL('/healthz', machine.api_url), { signal: AbortSignal.timeout(500) });
        await response.body?.cancel();
        ready = response.ok;
      } catch { /* Wait for the process listener. */ }
      if (ready) { await startAgent(machine, entry.input, agentFetch(machine)); return; }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new BrowserUnavailableError();
  }
  async stop(machine: SessionMachine) {
    const entry = this.machines.get(machine.id);
    if (!entry?.child) return;
    await agentFetch(machine)(new URL('/stop', machine.api_url), { method: 'POST', signal: AbortSignal.timeout(2000) }).then(response => response.body?.cancel()).catch(() => {});
    const child = entry.child;
    if (child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => { signal('SIGKILL'); }, 2000);
      function signal(value: NodeJS.Signals) { try { if (child.pid) process.kill(-child.pid, value); } catch { child.kill(value); } }
      child.once('exit', () => { clearTimeout(timer); resolve(); });
      signal('SIGTERM');
    });
  }
  async destroy(machine: SessionMachine) {
    const entry = this.machines.get(machine.id);
    if (!entry) return;
    await this.stop(machine);
    if (entry.child?.pid) { try { process.kill(-entry.child.pid, 'SIGKILL'); } catch { /* Already exited. */ } }
    await rm(entry.directory, { recursive: true, force: true });
    this.machines.delete(machine.id);
  }
  async close() { await Promise.all([...this.machines.values()].map(entry => this.destroy(entry.machine))); }
}
