import { parseCampaignAnnouncement } from '@/pwa/campaign-announcement';
import type { PushStore } from './push-store';

export async function currentCampaignAnnouncement(store: PushStore, now = Date.now()) {
  const campaigns = await store.getAllCampaigns();
  const current = campaigns
    .filter((campaign) => !campaign.targetAddresses?.length && !campaign.targetTags?.length)
    .filter((campaign) => campaign.scheduledAt === undefined || campaign.scheduledAt <= now)
    .flatMap((campaign) =>
      campaign.announcement
        ? [
            {
              ...parseCampaignAnnouncement(campaign.announcement),
              url: campaign.url ?? campaign.announcement.url,
            },
          ]
        : []
    )
    .filter((announcement) => announcement.startsAt <= now && now < announcement.endsAt)
    .sort((left, right) => right.startsAt - left.startsAt || left.id.localeCompare(right.id));
  return current[0] ?? null;
}
