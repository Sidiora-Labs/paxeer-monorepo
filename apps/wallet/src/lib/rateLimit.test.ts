import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';

const directories: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))
  );
});

async function loadLimiter(blocked: boolean) {
  const directory = await mkdtemp(path.join(tmpdir(), 'wallet-rate-limit-'));
  directories.push(directory);
  const obstruction = path.join(directory, 'file');
  if (blocked) await writeFile(obstruction, 'rate limit data');
  const filePath = path.join(blocked ? obstruction : directory, 'rates.json');
  vi.stubEnv('RATE_LIMIT_STORE_PATH', filePath);
  vi.resetModules();
  return { ...(await import('./rateLimit')), filePath, obstruction };
}

async function limiter_counts_in_memory_after_a_store_fault() {
  const { createRateLimiter, filePath, obstruction } = await loadLimiter(true);
  const limiter = createRateLimiter({ limit: 2, namespace: 'first' });
  expect(await limiter.check('client-one')).toEqual({ ok: true, remaining: 1 });
  expect(await limiter.check('client-one')).toEqual({ ok: true, remaining: 0 });
  const refused = await limiter.check('client-one');
  expect(refused).toMatchObject({ ok: false, remaining: 0 });
  expect(refused.retryAfter).toBeGreaterThanOrEqual(1);
  expect(await limiter.check('client-two')).toEqual({ ok: true, remaining: 1 });
  const other = createRateLimiter({ limit: 2, namespace: 'second' });
  expect(await other.check('client-one')).toEqual({ ok: true, remaining: 1 });
  expect(await other.check('client-one')).toEqual({ ok: true, remaining: 0 });
  expect(
    await createRateLimiter({ limit: 2, namespace: 'first' }).check('client-one')
  ).toMatchObject({ ok: false, remaining: 0 });
  expect(await readFile(obstruction, 'utf8')).toBe('rate limit data');

  await rm(obstruction);
  await mkdir(obstruction);
  expect(await limiter.check('client-two')).toEqual({ ok: true, remaining: 0 });
  expect(await other.check('client-three')).toEqual({ ok: true, remaining: 1 });
  await expect(stat(filePath)).rejects.toMatchObject({ code: 'ENOENT' });
}

async function limiter_writes_one_error_line_per_fault_kind() {
  const { createRateLimiter } = await loadLimiter(true);
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const limiter = createRateLimiter({ limit: 20 });
  const identity = 'private-client-identity';
  await Promise.all(Array.from({ length: 5 }, () => limiter.check(identity)));
  for (let index = 0; index < 5; index += 1) await limiter.check(identity);
  expect(errors).toHaveBeenCalledTimes(1);
  expect(errors.mock.calls[0]).toHaveLength(1);
  const line: unknown = errors.mock.calls[0][0];
  expect(typeof line).toBe('string');
  const record = JSON.parse(String(line));
  expect(record).toEqual({
    level: 'error',
    event: 'rate_limit_store_fault',
    kind: expect.any(String),
    time: expect.any(String),
  });
  expect(record.kind).toBeTruthy();
  expect(['ENOTDIR', 'EEXIST']).toContain(record.kind);
  expect(Number.isNaN(Date.parse(record.time))).toBe(false);
  expect(String(line)).not.toContain(identity);
}

async function limiter_keeps_its_file_while_the_store_works() {
  const { createRateLimiter, filePath } = await loadLimiter(false);
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const limiter = createRateLimiter({ limit: 2, namespace: 'persistent' });
  expect(await limiter.check('client')).toEqual({ ok: true, remaining: 1 });
  expect(await limiter.check('client')).toEqual({ ok: true, remaining: 0 });
  expect(await limiter.check('client')).toMatchObject({ ok: false, remaining: 0 });
  const stored = JSON.parse(await readFile(filePath, 'utf8'));
  expect(stored.version).toBe(1);
  expect(Object.values(stored.buckets)).toEqual([{ count: 2, resetAt: expect.any(Number) }]);
  vi.resetModules();
  const reopened = (await import('./rateLimit')).createRateLimiter({
    limit: 2,
    namespace: 'persistent',
  });
  expect(await reopened.check('client')).toMatchObject({ ok: false, remaining: 0 });
  expect(errors).not.toHaveBeenCalled();
}

test(limiter_counts_in_memory_after_a_store_fault, limiter_counts_in_memory_after_a_store_fault);
test(limiter_writes_one_error_line_per_fault_kind, limiter_writes_one_error_line_per_fault_kind);
test(limiter_keeps_its_file_while_the_store_works, limiter_keeps_its_file_while_the_store_works);
