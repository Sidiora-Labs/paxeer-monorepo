import type { CustodyMode } from '@/domains/shell';
import type { WalletStatus } from '@/wallet/WalletProvider';
import type { SetupHost } from '@/widgets/walletSetup/types';

export function showWalletShell({
  hold,
  status,
  mode,
  protectedDevice,
  protectionAnswered,
}: {
  hold: SetupHost | null;
  status: WalletStatus;
  mode: CustodyMode | null;
  protectedDevice: boolean;
  protectionAnswered: boolean;
}): boolean {
  return (
    hold === 'shell' ||
    (hold !== 'first-run' &&
      status === 'ready' &&
      mode !== null &&
      (mode !== 'embedded' || protectedDevice || protectionAnswered))
  );
}
