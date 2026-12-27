import type { Injector } from '@angular/core';
import { WorkspaceMemberService } from '../../../../core/services/workspace-member.service';
import { waitUntil } from '../../../../core/utils/wait-until';

/** Wartet auf Mitglieder, Rollen und Einladungen, die der Dienst selbst lädt. */
export function preloadTeamSettings(injector: Injector): Promise<void> {
  const members = injector.get(WorkspaceMemberService);
  return waitUntil(injector, members.isCurrentWorkspaceLoaded);
}
