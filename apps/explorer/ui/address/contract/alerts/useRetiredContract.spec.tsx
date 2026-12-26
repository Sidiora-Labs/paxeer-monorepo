// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import React from 'react';

import { describe, expect, it, vi } from 'vitest';

import useRetiredContract from './useRetiredContract';

const runtime = '0x63da9d2e3160e01b60005273bb82d74e071e03d8e68f1d78fae9efe8b6b7a72360045260246000fd';

function createWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={ client }>{ children }</QueryClientProvider>
  );
}

describe('useRetiredContract', () => {
  it('does not request code for an unmarked contract', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { result } = renderHook(() => useRetiredContract({ addressHash: '0x123', isChangedBytecode: false }), { wrapper: createWrapper() });
    expect(result.current.isLoading).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('reads and parses code for a marked contract', async() => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ result: runtime }),
    } as Response);
    const { result } = renderHook(() => useRetiredContract({ addressHash: '0x123', isChangedBytecode: true }), { wrapper: createWrapper() });

    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.replacement).toBe('0xbb82d74e071e03d8e68f1d78fae9efe8b6b7a723'));
    expect(result.current.isLoading).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    fetchSpy.mockRestore();
  });

  it('keeps the fallback for an RPC error response', async() => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ error: { code: -32000 } }),
    } as Response);
    const { result } = renderHook(() => useRetiredContract({ addressHash: '0x123', isChangedBytecode: true }), { wrapper: createWrapper() });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.replacement).toBeUndefined();
    fetchSpy.mockRestore();
  });

  it('keeps the fallback when the RPC request has no answer', async() => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unavailable'));
    const { result } = renderHook(() => useRetiredContract({ addressHash: '0x123', isChangedBytecode: true }), { wrapper: createWrapper() });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.replacement).toBeUndefined();
    fetchSpy.mockRestore();
  });
});
