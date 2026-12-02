/**
 * The fixed list of the view directories' shell registrations. Each view task edits only the
 * `shell-route.tsx` of its own directory; this list does not change.
 */
import '@/widgets/portfolio/shell-route';
import '@/widgets/tokenDetail/shell-route';
import '@/widgets/send/shell-route';
import '@/widgets/receive/shell-route';
import '@/widgets/swap/shell-route';
import '@/widgets/transactions/shell-route';
import '@/widgets/txDetail/shell-route';
import '@/widgets/discover/shell-route';
import '@/widgets/pns/shell-route';
import '@/widgets/contacts/shell-route';
import '@/widgets/settings/shell-route';
import '@/widgets/accounts/shell-route';

export const SHELL_ROUTES_REGISTERED = true;
