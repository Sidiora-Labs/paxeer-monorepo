import type { Metadata } from 'next';
import ProfileModule from '@/page-modules/profile';
import { portfolioBudgetMs } from '@/widgets/profile/portfolio-budget';

export const metadata: Metadata = { title: 'Profile' };

// Serialized into the document. Observe the verified GET without consuming
// its body or waiting for the profile bundle to hydrate.
function watchInitialPortfolio(budget: number) {
  const flight = window.incipioRecovery;
  if (!flight) return;
  void flight.result.then(session => {
    if (!session) return;
    for (const [url, response] of flight.reads) {
      if (new URL(url).pathname !== '/v3/me/portfolio') continue;
      const root = document.documentElement;
      const timer = setTimeout(() => {
        root.dataset.portfolioWaiting = '';
      }, Math.max(0, budget - performance.now()));
      void response.then(() => {
        clearTimeout(timer);
        delete root.dataset.portfolioWaiting;
      });
    }
  });
}

export default function ProfilePage() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: `(${watchInitialPortfolio.toString()})(${portfolioBudgetMs})` }} />
      <ProfileModule />
    </>
  );
}
