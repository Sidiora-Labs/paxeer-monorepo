'use client';

import { openAccountMenu } from '@/shell/account-menu-store';
import { Button } from '@/ui/primitives';

export function GetUsdl() {
  return <Button type="button" variant="secondary" size="sm" onClick={() => openAccountMenu('receive')}>Get USDL</Button>;
}
