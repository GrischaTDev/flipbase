import type { FeedRequest, PersonalFeed } from '../models/deal-monitor.model';
import { FeedPlanRequiredError, type DealMonitorService } from './deal-monitor.service';

/** Schlüssel, unter denen die Seitenvorbereitung ihre Abrufe an den geöffneten Feed übergibt. */
export const feedPreparedReadKeys = {
  feeds: (workspaceId: string) => `vintedFeeds:${workspaceId}`,
  categories: () => 'vintedFeedCategories',
  page: (request: FeedRequest) => `vintedFeedPage:${JSON.stringify(request)}`,
} as const;

/** Ein Tarif ohne Feeds ist eine fertige Antwort und kein Ladefehler. */
export type PersonalFeedAnswer = PersonalFeed[] | FeedPlanRequiredError;

export async function readPersonalFeedAnswer(
  api: DealMonitorService,
  workspaceId: string,
): Promise<PersonalFeedAnswer> {
  try {
    return await api.personalFeeds(workspaceId);
  } catch (error) {
    if (error instanceof FeedPlanRequiredError) return error;
    throw error;
  }
}
