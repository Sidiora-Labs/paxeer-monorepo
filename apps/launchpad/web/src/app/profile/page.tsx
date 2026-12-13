import type { Metadata } from 'next';
import ProfileModule from '@/page-modules/profile';
import { portfolioWatchScript } from '@/widgets/profile/portfolio-budget';

export const metadata: Metadata = { title: 'Profile' };

export default function ProfilePage() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: portfolioWatchScript(true) }} />
      <ProfileModule />
    </>
  );
}
