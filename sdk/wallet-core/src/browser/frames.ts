export type BrowserFrameData = ArrayBuffer | ArrayBufferView | Blob;

export interface BrowserFrame {
  readonly seq: number;
  readonly bitmap: ImageBitmap;
}

export interface BrowserCanvas {
  width: number;
  height: number;
  getContext(contextId: '2d'): { drawImage(image: ImageBitmap, x: number, y: number): void } | null;
}

export interface BrowserFrameOptions {
  createImageBitmap: (image: Blob) => Promise<ImageBitmap>;
  canvas?: BrowserCanvas;
  /** The bitmap is released after this callback settles. */
  onFrame?: (frame: BrowserFrame) => void | Promise<void>;
  acknowledge: (seq: number) => void;
}

export async function readBrowserFrame(data: BrowserFrameData): Promise<{ seq: number; image: Blob }> {
  let bytes: Uint8Array;
  if (ArrayBuffer.isView(data)) bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  else if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
  else if (data instanceof Blob) bytes = new Uint8Array(await data.arrayBuffer());
  else throw new TypeError('Invalid browser frame.');
  if (bytes.length <= 5 || bytes[0] !== 1) throw new TypeError('Invalid browser frame header.');
  // The sequence uses network byte order; the image begins immediately after it.
  const seq = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(1, false);
  const image = bytes.slice(5);
  const jpeg = image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
  const webp = image[0] === 0x52 && image[1] === 0x49 && image[2] === 0x46 && image[3] === 0x46 &&
    image[8] === 0x57 && image[9] === 0x45 && image[10] === 0x42 && image[11] === 0x50;
  if (!jpeg && !webp) throw new TypeError('Unsupported browser frame image.');
  return { seq, image: new Blob([image], { type: jpeg ? 'image/jpeg' : 'image/webp' }) };
}

export function createFrameDecoder(options: BrowserFrameOptions) {
  let closed = false;
  let pending = 0;
  let lastSequence: number | undefined;
  let tail = Promise.resolve();

  return {
    get pending(): number { return pending; },
    close(): void { closed = true; },
    push(data: BrowserFrameData): Promise<void> {
      if (closed) return Promise.reject(new Error('Browser frame decoder is closed.'));
      if (pending >= 2) {
        closed = true;
        return Promise.reject(new Error('Browser frame acknowledgement window exceeded.'));
      }
      pending += 1;
      const job = tail.then(async () => {
        if (closed) return;
        const { seq, image } = await readBrowserFrame(data);
        if (closed) return;
        if (lastSequence !== undefined && seq <= lastSequence) throw new Error('Browser frame sequence is out of order.');
        lastSequence = seq;
        const bitmap = await options.createImageBitmap(image);
        try {
          if (closed) return;
          if (options.canvas) {
            const context = options.canvas.getContext('2d');
            if (!context) throw new Error('Browser canvas is unavailable.');
            if (options.canvas.width !== bitmap.width) options.canvas.width = bitmap.width;
            if (options.canvas.height !== bitmap.height) options.canvas.height = bitmap.height;
            context.drawImage(bitmap, 0, 0);
          }
          await options.onFrame?.({ seq, bitmap });
          if (!closed) options.acknowledge(seq);
        } finally {
          bitmap.close();
        }
      }).catch((error: unknown) => {
        closed = true;
        throw error;
      }).finally(() => { pending -= 1; });
      tail = job.catch(() => {});
      return job;
    },
  };
}
