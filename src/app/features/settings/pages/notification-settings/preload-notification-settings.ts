import type { Injector } from '@angular/core';
import { WebPushService } from '../../../../core/services/web-push.service';
import { WebhookService } from '../../../../core/services/webhook.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { waitUntil } from '../../../../core/utils/wait-until';

/** Wartet auf den Gerätestatus und die Webhook-Angaben, die beide Dienste selbst laden. */
export function preloadNotificationSettings(injector: Injector): Promise<void> {
  const push = injector.get(WebPushService);
  const webhooks = injector.get(WebhookService);
  const workspace = injector.get(WorkspaceService);
  return waitUntil(injector, () => {
    const role = workspace.currentRole();
    const readsWebhooks = role === 'owner' || role === 'admin';
    return (
      push.deviceStatus() !== 'checking' &&
      (!readsWebhooks || webhooks.loadedWorkspaceId() === workspace.currentWorkspace()?.id)
    );
  });
}
