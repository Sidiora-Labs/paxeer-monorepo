import { TrendingBoundary } from '../trending-boundary';
import TerminalModule from '@/page-modules/terminal';

export const metadata = { title: 'Terminal' };

export default function TerminalPage() {
  return <TrendingBoundary renderRows><TerminalModule /></TrendingBoundary>;
}
