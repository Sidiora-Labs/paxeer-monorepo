export type Log = {
  ord: number
  address: string
  topics: string[]
  data: string
  logIndex?: string
}
export type Tx = {
  v: 1
  type: "tx"
  seq: number
  height: number
  index: number
  hash: string
  from: string
  to: string | null
  nonce: number
  status: 0 | 1
  error: string
  gasUsed: string
  return: string
  logs: Log[]
  receipt: string
  keyEpoch: number
  keyId: string
  signedAtMs: number
  relayedAtMs: number
  raw: string
  native: boolean
}
export type Gap = { v: 1; type: "gap"; fromSeq: number; toSeq: number; reason: string }
export type Event = Tx | Gap |
  { v: 1; type: "hello"; chain: number; headSeq: number; oldestSeq: number } |
  { v: 1; type: "open" | "seal" | "committed"; height: number; lastSeq: number }

export type Receipt = {
  blockHash: string
  blockNumber: string
  transactionHash: string
  status: string
  gasUsed: string
  logs: Log[]
}
export type Result = {
  seq: number
  state: "final" | "replaced" | "dropped"
  provisional?: Tx
  canonical?: Receipt
}

function check(ok: boolean): asserts ok {
  if (!ok) throw Error("Invalid sequence or committed data")
}
const hex = (n: number) => "0x" + n.toString(16)
const equal = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export function match(tx?: Tx, receipt?: Receipt): Result["state"] {
  if (!receipt) return "dropped"
  if (!tx) return "final"
  const same = equal(tx.hash, receipt.transactionHash) &&
    equal(tx.gasUsed, receipt.gasUsed) && hex(tx.status) === receipt.status &&
    tx.logs.length === receipt.logs.length && tx.logs.every((l, i) => {
      const r = receipt.logs[i]
      return equal(l.address, r.address) && equal(l.data, r.data) &&
        l.topics.length === r.topics.length && l.topics.every((t, j) => equal(t, r.topics[j]))
    })
  return same ? "final" : "replaced"
}

type Block = { hash: string; number: string; transactions: string[] }
type Apply = (row: Result) => Promise<void>

// Initialize at a trusted EVM-only block boundary.
export class Reconciler {
  pending = new Map<number, Tx>()
  private block?: Block
  private index = 0
  rpc: string
  next: number
  height: number
  apply: Apply

  constructor(rpc: string, height: number, first: number, apply: Apply) {
    this.rpc = rpc
    this.height = height
    this.next = first
    this.apply = apply
  }

  private async call<T>(method: string, params: unknown[], signal: AbortSignal): Promise<T> {
    for (;;) {
      const response = await fetch(this.rpc, {
        method: "POST", signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
      })
      const reply = await response.json()
      if (!response.ok || reply.error || reply.result === undefined) throw Error("RPC failure")
      if (reply.result !== null) return reply.result
      await pause(150)
    }
  }

  // Only use with a complete, sequence-mapped committed block.
  async resolve(blockHash: string, through: number, receipts: Map<number, Receipt>) {
    check(blockHash.length === 66 && Number.isSafeInteger(through + 1) && through >= this.next)
    for (const [seq, r] of receipts) {
      check(seq <= through && equal(r.blockHash, blockHash) && !!r.transactionHash &&
        ["0x0", "0x1"].includes(r.status) && !!r.gasUsed)
      for (const log of r.logs) check(/^0x[0-9a-f]+$/i.test(log.logIndex ?? ""))
    }
    while (this.next <= through) {
      const provisional = this.pending.get(this.next)
      const canonical = receipts.get(this.next)
      await this.apply({ seq: this.next, state: match(provisional, canonical), provisional, canonical })
      this.pending.delete(this.next++)
    }
  }

  async refill(from: number, to: number, signal: AbortSignal) {
    check(this.next > 0 && this.next <= from && from <= to)
    while (this.next <= to) {
      this.block ??= await this.call<Block>("eth_getBlockByNumber", [hex(this.height), false], signal)
      const b = this.block
      check(b.number === hex(this.height) && b.hash.length === 66)
      if (this.index === b.transactions.length) {
        this.index = 0
        this.height++
        this.block = undefined
        continue
      }
      const hash = b.transactions[this.index]
      if (this.next < from && !this.pending.has(this.next)) {
        this.next++
        this.index++
        continue
      }
      const r = await this.call<Receipt>("eth_getTransactionReceipt", [hash], signal)
      check(equal(r.transactionHash, hash) && equal(b.hash, r.blockHash) &&
        r.blockNumber === b.number && ["0x0", "0x1"].includes(r.status))
      r.logs.forEach((log, ord) => {
        check(/^0x[0-9a-f]+$/i.test(log.logIndex ?? ""))
        log.ord = ord
      })
      const provisional = this.pending.get(this.next)
      check(!provisional?.native)
      await this.apply({ seq: this.next, state: match(provisional, r), provisional, canonical: r })
      this.pending.delete(this.next++)
      this.index++
    }
  }
}

// Fetch permits bearer authentication and backpressure on SSE reads.
export async function subscribe(endpoint: string, token: string, next: number,
  handle: (event: Event) => Promise<void>, signal: AbortSignal, reconciler?: Reconciler) {
  const url = new URL(endpoint)
  check(!url.search && Number.isSafeInteger(next) && next > 0)
  const gap = async (e: Gap) => {
    check(e.fromSeq === next && Number.isSafeInteger(e.toSeq + 1) && e.toSeq >= next)
    await handle(e)
    if (!reconciler) throw Error("Committed refill required")
    await reconciler.refill(next, e.toSeq, signal)
    next = e.toSeq + 1
  }
  let delay = 100
  while (!signal.aborted) {
    url.searchParams.set("from", String(next))
    const response = await fetch(url, {
      signal, redirect: "error", headers: { Authorization: "Bearer " + token }
    }).catch(() => undefined)
    if (response && response.status >= 400 && response.status < 500) throw Error("Stream refused")
    if (response?.ok && response.body) {
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      let text = ""
      let first = true
      try {
        for (;;) {
          const part = await reader.read().catch(() => undefined)
          if (!part || part.done) break
          text += part.value
          check(text.length <= 48 * 1024 * 1024)
          let end: number
          while ((end = text.indexOf("\n")) >= 0) {
            const line = text.slice(0, end)
            text = text.slice(end + 1)
            if (!line.startsWith("data:")) continue
            const e: Event = JSON.parse(line.slice(5), (_, x) => {
              if (typeof x === "number") check(Number.isSafeInteger(x))
              return x
            })
            check(e.v === 1 && first === (e.type === "hello"))
            first = false
            delay = 100
            if (e.type === "gap") { await gap(e); continue }
            if (e.type === "hello") check(e.chain === 125)
            else if (e.type === "tx") {
              check(e.seq >= next && Number.isSafeInteger(e.seq + 1))
              if (e.seq > next) await gap({ v: 1, type: "gap", fromSeq: next, toSeq: e.seq - 1, reason: "jump" })
            } else check(["open", "seal", "committed"].includes(e.type))
            await handle(e)
            if (e.type === "tx") next++
          }
        }
      } finally {
        await reader.cancel().catch(() => undefined)
      }
    }
    if (!signal.aborted) await pause(delay)
    delay = Math.min(5000, delay * 2)
  }
}
