import type { SupabaseService } from '../../../../../core/services/supabase.service';
import type { VintedCategoryService } from '../../../../../core/services/vinted-category.service';
import type { VintedCategory } from '../../../../../core/models/vinted-category.model';
import { buildVintedCategoryTree } from '../../../../../core/models/vinted-category-tree';
import type { VintedListingCategoryFields } from '../models/vinted-listing-category-fields';
import {
  vintedListingCatalogCategoryFields,
  vintedListingCatalogExtraFields,
  type VintedListingCatalogRows,
  type VintedListingExtraField,
} from '../models/vinted-listing-catalog-fields';

export interface VintedPublicationCategories {
  readonly categories: VintedCategory[];
  readonly publishableCategoryIds: ReadonlySet<number>;
}

export async function readVintedPublicationCategories(
  catalog: VintedCategoryService,
): Promise<VintedPublicationCategories> {
  const { categories } = await catalog.readSnapshot();
  const tree = buildVintedCategoryTree(categories);
  return {
    categories,
    publishableCategoryIds: new Set(
      categories.filter(({ id }) => tree.get(id)?.isLeaf).map(({ id }) => id),
    ),
  };
}

export interface VintedCategoryCatalog {
  readonly fields: VintedListingCategoryFields | null;
  readonly extras: readonly VintedListingExtraField[];
  readonly colorSwatches: Readonly<Record<string, string>>;
}

/** Felder, Größengruppen und Werte einer Kategorie aus dem zentralen Vinted-Katalog. */
export async function readVintedCategoryCatalog(
  client: SupabaseService['client'],
  categoryId: number,
): Promise<VintedCategoryCatalog | null> {
  const fields = await client
    .from('vinted_listing_category_fields')
    .select(
      'field_code,position,option_ids,title,required,selection_type,selection_limit,recommended_option_id',
    )
    .eq('category_id', categoryId);
  if (fields.error) throw fields.error;
  if (!fields.data?.length) return null;
  const codes = fields.data.map((row) => row.field_code).filter((code) => code !== 'size');
  const [groups, options] = await Promise.all([
    client
      .from('vinted_listing_category_size_groups')
      .select('size_group_id,position')
      .eq('category_id', categoryId),
    codes.length
      ? client
          .from('vinted_listing_options')
          .select('field_code,id,title,position,hex')
          .in('field_code', codes)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (groups.error) throw groups.error;
  if (options.error) throw options.error;
  const colors = (options.data ?? []).filter(
    (row) => row.field_code === 'color' && row.hex && /^[0-9a-f]{6}$/i.test(row.hex),
  );
  const groupIds = (groups.data ?? []).map((group) => group.size_group_id);
  const sizes = groupIds.length
    ? await client
        .from('vinted_listing_sizes')
        .select('id,size_group_id,title,position')
        .in('size_group_id', groupIds)
    : { data: [], error: null };
  if (sizes.error) throw sizes.error;
  const rows: VintedListingCatalogRows = {
    fields: fields.data,
    sizeGroups: groups.data ?? [],
    sizes: sizes.data ?? [],
    options: options.data ?? [],
  };
  return {
    fields: vintedListingCatalogCategoryFields(categoryId, rows),
    extras: vintedListingCatalogExtraFields(rows),
    colorSwatches: Object.fromEntries(colors.map((row) => [row.title, '#' + row.hex])),
  };
}
