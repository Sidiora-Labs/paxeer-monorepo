import type { CDPSession } from 'playwright-core';

export class Screencast {
  private sequence = 0;
  private readonly pending = new Set<number>();
  private cdp?: CDPSession;
  private listener?: (frame: { data: string; sessionId: number }) => void;
  private send?: (frame: Buffer) => void;
  private latest?: Buffer;
  constructor(private readonly image: (data: Buffer) => void, private readonly fatal: () => void) {}

  connect(send: (frame: Buffer) => void) { this.send = send; this.pending.clear(); this.flush(); }
  disconnect() { this.send = undefined; this.pending.clear(); }
  ack(seq: number) { if (this.pending.delete(seq)) this.flush(); }
  private flush() {
    if (!this.send || !this.latest || this.pending.size >= 2) return;
    const seq = ++this.sequence;
    const header = Buffer.alloc(5);
    header[0] = 1;
    header.writeUInt32BE(seq, 1);
    this.pending.add(seq);
    const frame = Buffer.concat([header, this.latest]);
    this.latest = undefined;
    this.send(frame);
  }
  async attach(cdp: CDPSession) {
    await this.detach();
    this.cdp = cdp;
    this.listener = (frame) => {
      const bytes = Buffer.from(frame.data, 'base64');
      this.image(bytes);
      this.latest = bytes;
      this.flush();
      void cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(this.fatal);
    };
    cdp.on('Page.screencastFrame', this.listener);
    try { await cdp.send('Page.startScreencast', { format: 'webp' as 'jpeg', quality: 85, everyNthFrame: 1 }); }
    catch { await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, everyNthFrame: 1 }); }
  }
  async detach() {
    const cdp = this.cdp;
    if (cdp && this.listener) cdp.off('Page.screencastFrame', this.listener);
    this.cdp = undefined;
    this.latest = undefined;
    if (cdp) await cdp.send('Page.stopScreencast').catch(() => {});
  }
}
