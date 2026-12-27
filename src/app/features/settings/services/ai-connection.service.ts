import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import { environment } from '../../../../environments/environment';

import type { AiPermissions } from '../components/ai-access-editor/ai-access-editor';
export interface AiConnection {
  readonly permissions?:
    | AiPermissions
    | { workspace: Record<string, string>; accounts: Record<string, Record<string, string>> }
    | null;
  readonly last_used_at?: string | null;
  readonly was_connected?: boolean;
  readonly id: string;
  readonly client_id: string;
  readonly client_name: string;
  readonly access_mode: 'read' | 'edit';
  readonly connected: boolean;
  readonly revoked_at: string | null;
  readonly accounts: readonly AiConnectionAccount[];
}
export interface AiConnectionAccount {
  readonly id: string;
  readonly display_name: string;
}

export function aiConnectionsKey(workspaceId: string): string {
  return `ai-connections:${workspaceId}`;
}

@Injectable({ providedIn: 'root' })
export class AiConnectionService {
  private readonly supabase = inject(SupabaseService);
  readonly endpoint =
    environment.supabaseUrl.replace(/\/$/, '') === 'https://api.flipbase.de'
      ? 'https://mcp.flipbase.de'
      : environment.supabaseUrl.replace(/\/$/, '') + '/functions/v1/ai-connection';

  async list(workspaceId: string): Promise<readonly AiConnection[]> {
    const { data, error } = await this.supabase.client.rpc('ai_connection_settings', {
      p_workspace_id: workspaceId,
    });
    if (error) throw error;
    return data as unknown as readonly AiConnection[];
  }

  async approve(
    authorizationId: string,
    workspaceId: string,
    mode: 'read' | 'edit',
    permissions: AiPermissions,
  ): Promise<void> {
    const { error } = await this.supabase.client.rpc('ai_connection_configure', {
      p_permissions: { ...permissions },
      p_authorization_id: authorizationId,
      p_workspace_id: workspaceId,
      p_access_mode: mode,
      p_connection_ids: [],
    });
    if (error) throw error;
    const approved = await this.supabase.client.auth.oauth.approveAuthorization(authorizationId, {
      skipBrowserRedirect: true,
    });
    if (approved.error) throw approved.error;
    window.location.assign(approved.data.redirect_url);
  }

  async revoke(connection: AiConnection): Promise<void> {
    const { error } = await this.supabase.client.rpc('ai_connection_revoke', {
      p_id: connection.id,
    });
    if (error) throw error;
    const revoked = await this.supabase.client.auth.oauth.revokeGrant({
      clientId: connection.client_id,
    });
    if (revoked.error) throw revoked.error;
  }

  async update(
    connection: AiConnection,
    workspaceId: string,
    mode: 'read' | 'edit',
    permissions: AiPermissions,
  ): Promise<void> {
    const { error } = await this.supabase.client.rpc('ai_connection_configure', {
      p_permissions: { ...permissions },
      p_expected_permissions: connection.permissions ? { ...connection.permissions } : undefined,
      p_id: connection.id,
      p_workspace_id: workspaceId,
      p_access_mode: mode,
      p_connection_ids: [],
      p_expected_access_mode: connection.access_mode,
      p_expected_connection_ids: connection.accounts.map((account) => account.id),
    });
    if (error) throw error;
  }

  authorizationDetails(authorizationId: string) {
    return this.supabase.client.auth.oauth.getAuthorizationDetails(authorizationId);
  }

  async deny(authorizationId: string): Promise<void> {
    const denied = await this.supabase.client.auth.oauth.denyAuthorization(authorizationId, {
      skipBrowserRedirect: true,
    });
    if (denied.error) throw denied.error;
    window.location.assign(denied.data.redirect_url);
  }
}
