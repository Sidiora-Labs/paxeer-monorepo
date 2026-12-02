import { isWalletNotificationPath } from './caching';

export interface CampaignAnnouncement {
  id: string;
  title: string;
  url?: string;
  startsAt: number;
  endsAt: number;
  eligibility: { text: string; sourceUrl: string; verifiedAt: number };
}

export function parseCampaignAnnouncement(input: unknown): CampaignAnnouncement {
  if (!input || typeof input !== 'object') throw new TypeError('Campaign announcement is invalid');
  const campaign = input as CampaignAnnouncement;
  if (
    typeof campaign.id !== 'string' ||
    !/^[A-Za-z0-9_-]{1,80}$/.test(campaign.id) ||
    typeof campaign.title !== 'string' ||
    campaign.title.length < 1 ||
    campaign.title.length > 120 ||
    !Number.isSafeInteger(campaign.startsAt) ||
    !Number.isSafeInteger(campaign.endsAt) ||
    campaign.startsAt < 0 ||
    campaign.endsAt <= campaign.startsAt ||
    !campaign.eligibility ||
    typeof campaign.eligibility.text !== 'string' ||
    campaign.eligibility.text.length < 1 ||
    campaign.eligibility.text.length > 500 ||
    !Number.isSafeInteger(campaign.eligibility.verifiedAt) ||
    campaign.eligibility.verifiedAt < 0 ||
    campaign.eligibility.verifiedAt > campaign.startsAt
  )
    throw new TypeError('Campaign announcement is invalid');
  if (campaign.url !== undefined && !isWalletNotificationPath(campaign.url))
    throw new TypeError('Campaign target must belong to the wallet');
  const source = new URL(campaign.eligibility.sourceUrl);
  if (source.protocol !== 'https:' || source.username || source.password)
    throw new TypeError('Campaign eligibility source is invalid');
  return {
    id: campaign.id,
    title: campaign.title,
    startsAt: campaign.startsAt,
    endsAt: campaign.endsAt,
    ...(campaign.url === undefined ? {} : { url: campaign.url }),
    eligibility: {
      text: campaign.eligibility.text,
      sourceUrl: campaign.eligibility.sourceUrl,
      verifiedAt: campaign.eligibility.verifiedAt,
    },
  };
}
