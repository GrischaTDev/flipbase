import { Injectable, computed, inject, resource } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import type { AccountScope } from '../../../shared/models/marketplace.models';

@Injectable()
export class VintedAccountPhoneStore {
  private readonly client = inject(SupabaseService).client;
  private readonly workspace = inject(WorkspaceService);
  readonly owner = computed(() => {
    const context = this.workspace.readContext?.();
    return context?.role === 'owner' ? context : undefined;
  });

  // Keine privaten Nummern in der gemeinsamen Kontoliste oder im Profil-Cache.
  readonly phones = resource({
    params: this.owner,
    loader: async ({ params, abortSignal }) => {
      const { data, error } = await this.client
        .from('vinted_account_phones')
        .select('connection_id, phone_number')
        .eq('workspace_id', params.workspaceId)
        .eq('user_id', params.scope.userId)
        .abortSignal(abortSignal);
      if (error) throw error;
      return new Map(data.map((row) => [row.connection_id, row.phone_number]));
    },
  });

  async save({ workspaceId, connectionId }: AccountScope, number: string) {
    const owner = this.owner();
    if (!owner || owner.workspaceId !== workspaceId || !this.phones.hasValue()) return false;
    const table = this.client.from('vinted_account_phones');
    const key = {
      workspace_id: workspaceId,
      connection_id: connectionId,
      user_id: owner.scope.userId,
    };
    const request = !this.phones.value().has(connectionId)
      ? table.insert({ ...key, phone_number: number })
      : number
        ? table.update({ phone_number: number }).match(key)
        : table.delete().match(key);
    const { error } = await request.select('connection_id').single();
    if (error || this.owner() !== owner) return false;
    const next = new Map(this.phones.value());
    if (number) next.set(connectionId, number);
    else next.delete(connectionId);
    this.phones.set(next);
    return true;
  }
}
