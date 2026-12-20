export type GatewayCapability = 'idempotency-key' | 'send-outcome';

export class GatewayCapabilities {
  private cached: Promise<ReadonlySet<GatewayCapability>> | undefined;

  constructor(
    private readonly gatewayUrl: string,
    private readonly fetchImpl: typeof fetch,
  ) {}

  invalidate(): void {
    this.cached = undefined;
  }

  read(token: string): Promise<ReadonlySet<GatewayCapability>> {
    if (this.cached) return this.cached;
    const request = this.discover(token);
    this.cached = request;
    void request.catch(() => {
      if (this.cached === request) this.invalidate();
    });
    return request;
  }

  private async discover(token: string): Promise<ReadonlySet<GatewayCapability>> {
    const response = await this.fetchImpl(`${this.gatewayUrl}/healthz`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error('Gateway capability discovery failed.');
    const body: unknown = await response.json();
    if (typeof body !== 'object' || body === null || Array.isArray(body))
      throw new Error('Gateway capability discovery returned an invalid response.');
    const listed = (body as { capabilities?: unknown }).capabilities;
    if (listed !== undefined && !Array.isArray(listed))
      throw new Error('Gateway capability discovery returned an invalid list.');
    return new Set(
      (['idempotency-key', 'send-outcome'] as const).filter(
        (capability) => Array.isArray(listed) && listed.includes(capability),
      ),
    );
  }
}
