import { decodeErrorResult, parseAbi, type Hex } from 'viem';

const errors = parseAbi([
  'error MulticallFailed(uint256 index, bytes reason)',
  'error DeadlineExpired()',
  'error SlippageExceeded()',
  'error TransferFromFailed()',
  'error InsufficientAllowance()',
  'error InsufficientBalance()',
  'error Paused()',
]);

export const revertReasons = {
  DeadlineExpired: 'The first buy expired before the block was mined.',
  SlippageExceeded: 'The first buy fell below your minimum amount.',
  TransferFromFailed: 'The USDL transfer failed. Check your balance and allowance.',
  InsufficientAllowance: 'The USDL allowance was too low.',
  InsufficientBalance: 'There was not enough USDL for the launch.',
  Paused: 'The contract was paused.',
};

export function revertReason(error: unknown): string | undefined {
  let cause = error;
  for (let depth = 0; depth < 8 && cause && typeof cause === 'object'; depth++) {
    const { data, cause: next } = cause as { data?: unknown; cause?: unknown };
    if (typeof data === 'string' && data.startsWith('0x')) {
      try {
        let decoded = decodeErrorResult({ abi: errors, data: data as Hex });
        if (decoded.errorName === 'MulticallFailed')
          decoded = decodeErrorResult({ abi: errors, data: decoded.args[1] });
        if (decoded.errorName !== 'MulticallFailed' && decoded.errorName in revertReasons)
          return revertReasons[decoded.errorName as keyof typeof revertReasons];
      } catch { /* Unknown revert data must not be displayed. */ }
    }
    cause = next;
  }
}
