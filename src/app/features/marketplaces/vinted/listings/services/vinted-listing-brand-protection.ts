import { Injectable, inject, signal } from '@angular/core';
import type { VintedBrand } from '../../../../../core/models/vinted-brand.model';
import { SupabaseService } from '../../../../../core/services/supabase.service';

@Injectable({ providedIn: 'root' })
export class VintedListingBrandProtection {
  private readonly database = inject(SupabaseService);
  private readonly flags = signal(new Map<number, boolean>());

  readonly loadingId = signal<number | null>(null);

  protectedBrand(id: number | null | undefined): boolean {
    return !!id && this.flags().get(id) === true;
  }

  remember(brands: readonly VintedBrand[]): void {
    const next = new Map(this.flags());
    for (const brand of brands)
      if (typeof brand.isHvf === 'boolean') next.set(brand.id, brand.isHvf);
    this.flags.set(next);
  }

  async load(id: number): Promise<void> {
    if (this.flags().has(id) || this.loadingId() === id) return;
    this.loadingId.set(id);
    try {
      const { data } = await this.database.client
        .from('vinted_listing_brands')
        .select('is_hvf')
        .eq('id', id)
        .abortSignal(AbortSignal.timeout(3000))
        .maybeSingle();
      if (typeof data?.is_hvf === 'boolean' && !this.flags().has(id))
        this.flags.update((flags) => new Map(flags).set(id, data.is_hvf));
    } catch {
      // Bei fehlenden Katalogdaten bleibt die Prüfung im echten Vinted-Formular maßgeblich.
    } finally {
      if (this.loadingId() === id) this.loadingId.set(null);
    }
  }
}
