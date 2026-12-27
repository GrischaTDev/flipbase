import { inject, Injectable } from '@angular/core';
import type { Tables } from '../../../core/models/supabase.types';
import { SupabaseService } from '../../../core/services/supabase.service';

export type SupportFaq = Tables<'support_faqs'>;

export const SUPPORT_FAQ_KEY = 'support-faq';

@Injectable({ providedIn: 'root' })
export class SupportFaqService {
  private readonly db = inject(SupabaseService).client;

  async list() {
    const { data, error } = await this.db.from('support_faqs').select('*').order('id');
    if (error) throw error;
    return data;
  }

  async save(id: number | undefined, fields: Omit<SupportFaq, 'id'>) {
    const table = this.db.from('support_faqs');
    const change = id === undefined ? table.insert(fields) : table.update(fields).eq('id', id);
    const { data, error } = await change.select().single();
    if (error) throw error;
    return data;
  }
}
