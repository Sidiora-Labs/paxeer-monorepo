import { swapReviews, type SwapBuild } from '@/lib/swap/build';
import type { useReviewedRequest } from '@/wallet/approval/ApprovalHost';
import type { UseSwapExecutionResult } from './useSwapExecution';

export type SwapRegister = ReturnType<typeof useReviewedRequest>;

export class SwapSigningAdapter {
  private generation = 0;
  private releases: (() => void)[] = [];

  release = () => {
    this.generation++;
    this.releases.splice(0).forEach((release) => release());
  };

  async sign(
    execution: UseSwapExecutionResult,
    build: SwapBuild,
    balanceRaw: bigint | null,
    register?: SwapRegister
  ): Promise<void> {
    this.release();
    const generation = this.generation;
    try {
      if (register) {
        for (const review of swapReviews(build))
          this.releases.push(register(review, { until: build.quote.network!.expiresAt }));
      }
      await execution.execute(
        build.quote,
        build.quote.tokenIn,
        build.quote.tokenOut,
        build.params.slippageBps,
        build.account,
        balanceRaw,
        build,
        () => generation === this.generation
      );
    } finally {
      if (generation === this.generation) this.release();
    }
  }
}
