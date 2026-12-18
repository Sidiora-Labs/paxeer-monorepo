import Home from '@/page-modules/home';
import { TrendingBoundary } from './trending-boundary';

export default function HomePage() {
  return <TrendingBoundary renderRows><Home /></TrendingBoundary>;
}
