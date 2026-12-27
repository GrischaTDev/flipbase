import { inject } from '@angular/core';
import type {
  VintedProfileChanges,
  VintedProfileDetails,
} from '../models/vinted-profile-edit.models';
import { AuthService } from '../../../../../core/services/auth.service';
import { VintedCloudBrowserApiService } from './vinted-cloud-browser-api.service';
import { MarketplaceAccountSelection } from './marketplace-account-selection';
import { VintedWorkspaceCacheService } from '../../services/vinted-workspace-cache.service';

export class MarketplaceAccountProfile {
  private readonly browserApi = inject(VintedCloudBrowserApiService);
  private readonly auth = inject(AuthService);
  private readonly workspaceCache = inject(VintedWorkspaceCacheService);
  private pendingProfileRead?: {
    key: string | null;
    selection: number;
    connectionId: string;
    result: Promise<VintedProfileDetails>;
  };

  constructor(private readonly selection: MarketplaceAccountSelection) {}

  async readProfileAbout(connectionId: string): Promise<string> {
    const connection = this.selection.selectedConnection();
    const token = this.auth.session()?.access_token;
    if (
      !this.selection.canManage() ||
      connection?.executionMode === 'local' ||
      connection?.connectionId !== connectionId ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    return this.browserApi.readProfileAbout(this.selection.scope(connection), token);
  }

  private profileAccess(connectionId: string) {
    const connection = this.selection.selectedConnection(),
      token = this.auth.session()?.access_token;
    if (
      !this.selection.canManage() ||
      !connection ||
      connection.executionMode === 'local' ||
      connection.connectionId !== connectionId ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    return { connection, token };
  }

  async readProfileDetails(connectionId: string, force = false) {
    const { connection, token } = this.profileAccess(connectionId);
    const snapshot = this.selection.snapshot();
    if (
      !force &&
      snapshot?.connectionId === connectionId &&
      snapshot.workspaceId === connection.workspaceId &&
      snapshot.profile?.profileDetails
    )
      return snapshot.profile.profileDetails;

    const key = this.selection.contextKey(),
      selection = this.selection.revision;
    const pending = this.pendingProfileRead;
    if (
      pending &&
      pending.key === key &&
      pending.selection === selection &&
      pending.connectionId === connectionId
    )
      return pending.result;
    const result = this.browserApi.readProfileDetails(this.selection.scope(connection), token);
    this.pendingProfileRead = { key, selection, connectionId, result };
    let profileDetails: VintedProfileDetails;
    try {
      profileDetails = await result;
    } finally {
      if (this.pendingProfileRead?.result === result) this.pendingProfileRead = undefined;
    }
    if (key && this.selection.isCurrent(key) && selection === this.selection.revision)
      this.selection.accountSnapshot.update((value) =>
        value?.connectionId === connectionId &&
        value.workspaceId === connection.workspaceId &&
        value.profile
          ? {
              ...value,
              profile: {
                ...value.profile,
                profileDetails,
                bio: profileDetails.about,
                bioState: 'loaded',
              },
            }
          : value,
      );
    return profileDetails;
  }

  async searchProfileCities(connectionId: string, query: string) {
    const { connection, token } = this.profileAccess(connectionId);
    return this.browserApi.searchProfileCities(this.selection.scope(connection), query, token);
  }

  async saveProfileDetails(
    connectionId: string,
    changes: VintedProfileChanges,
    expected: VintedProfileDetails,
  ) {
    const { connection, token } = this.profileAccess(connectionId);
    const key = this.selection.contextKey(),
      selection = this.selection.revision;
    const result = await this.browserApi.saveProfileDetails(
      this.selection.scope(connection),
      changes,
      expected,
      token,
    );
    if (!key || !this.selection.isCurrent(key) || selection !== this.selection.revision)
      return result;
    this.workspaceCache.invalidateAccountPreview(connection.workspaceId, connection.connectionId);
    this.selection.accountSnapshot.update((snapshot) => {
      if (
        snapshot?.connectionId !== connectionId ||
        snapshot.workspaceId !== connection.workspaceId ||
        !snapshot.profile
      )
        return snapshot;
      const updated = {
        ...snapshot,
        profile: {
          ...snapshot.profile,
          profileDetails: result.profile,
          bio: result.profile.about,
          bioState: 'loaded' as const,
          location: result.profile.showCity ? result.profile.city : null,
          imageUrl: result.profile.imageUrl,
        },
      };
      this.workspaceCache.setSnapshot(key, connectionId, connection.lastSyncedAt, updated);
      return updated;
    });
    return result;
  }

  async saveProfileAbout(
    connectionId: string,
    about: string,
    expectedAbout?: string,
  ): Promise<void> {
    const key = this.selection.contextKey(),
      selection = this.selection.revision;
    const connection = this.selection.selectedConnection();
    const token = this.auth.session()?.access_token;
    if (
      !this.selection.canManage() ||
      connection?.executionMode === 'local' ||
      connection?.connectionId !== connectionId ||
      connection.status !== 'connected' ||
      !token
    )
      throw new Error('Wähle zuerst das verbundene Vinted-Konto aus.');
    await this.browserApi.saveProfileAbout(
      this.selection.scope(connection),
      about,
      token,
      expectedAbout,
    );
    if (!key || !this.selection.isCurrent(key) || selection !== this.selection.revision) return;
    this.selection.accountSnapshot.update((value) =>
      value && value.connectionId === connectionId && value.profile
        ? {
            ...value,
            profile: {
              ...value.profile,
              ...(value.profile.profileDetails
                ? { profileDetails: { ...value.profile.profileDetails, about } }
                : {}),
              bio: about,
              bioState: 'loaded',
            },
          }
        : value,
    );
  }
}
