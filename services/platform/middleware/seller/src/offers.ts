import { link, mkdir, open, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { MiddlewareError, canonicalJson, decodePaymentRequiredHeader, encodePaymentRequiredHeader, type PaymentRequired } from "./index.js";

/** Holds one offer for each resource URL, for good. */
export interface OfferRepository {
  get(resourceUrl: string): Promise<PaymentRequired | undefined>;
  /** Atomically and durably keep the first offer for its resource URL; returns the one that is kept. */
  keep(offer: PaymentRequired): Promise<PaymentRequired>;
}

/** The one offer a shop has made for a resource URL. Another price, text, date or wallet needs another URL. */
export class KeptOffer {
  readonly #repository: OfferRepository;
  readonly #resourceUrl: string;
  readonly #terms: string;

  private constructor(repository: OfferRepository, offer: PaymentRequired) {
    this.#repository = repository;
    this.#resourceUrl = offer.resource.url;
    this.#terms = terms(offer);
  }

  /** Ask before the offer is shown to anybody. */
  public static async open(repository: OfferRepository, offer: PaymentRequired): Promise<KeptOffer> {
    const { error: _error, ...proposed } = decodePaymentRequiredHeader(encodePaymentRequiredHeader(offer));
    const kept = new KeptOffer(repository, proposed);
    if (!kept.holds(await repository.keep(proposed))) {
      throw new MiddlewareError("requirements-mismatch", "this resource URL already has another offer; a new offer needs a new URL");
    }
    return kept;
  }

  public holds(offer: PaymentRequired | undefined): boolean {
    return offer !== undefined && offer.resource.url === this.#resourceUrl && terms(offer) === this.#terms;
  }

  /** Whether the repository still has this offer, unchanged. */
  public async stands(): Promise<boolean> {
    return this.holds(await this.#repository.get(this.#resourceUrl));
  }
}

export class DurableOfferRepository implements OfferRepository {
  public constructor(private readonly directory: string) {}

  public async get(resourceUrl: string): Promise<PaymentRequired | undefined> {
    let header: string;
    try { header = await readFile(this.path(resourceUrl), "utf8"); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return undefined;
    }
    return decodePaymentRequiredHeader(header);
  }

  public async keep(offer: PaymentRequired): Promise<PaymentRequired> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const temporary = join(this.directory, `${randomUUID()}.tmp`);
    const file = await open(temporary, "wx", 0o600);
    try { await file.writeFile(encodePaymentRequiredHeader(offer), "utf8"); await file.sync(); } finally { await file.close(); }
    // A link never replaces a file that is there, so the first offer stays.
    try { await link(temporary, this.path(offer.resource.url)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    finally { await unlink(temporary); }
    const directory = await open(this.directory, "r");
    try { await directory.sync(); } finally { await directory.close(); }
    const kept = await this.get(offer.resource.url);
    if (kept === undefined) throw new MiddlewareError("requirements-mismatch");
    return kept;
  }

  private path(resourceUrl: string): string {
    return join(this.directory, `${createHash("sha256").update(resourceUrl).digest("hex")}.offer`);
  }
}

function terms(offer: PaymentRequired): string {
  const { error: _error, ...rest } = offer;
  return canonicalJson(rest);
}
