import { createClient } from 'npm:@supabase/supabase-js@2.112.3';
import { searchVintedBrands } from './brand-source.ts';
import { createBrandSearchHandler } from './handler.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL');
const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Supabase configuration is missing');
}

function userClient(token: string) {
  return createClient(supabaseUrl!, supabaseAnonKey!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

Deno.serve(
  createBrandSearchHandler({
    async authenticate(token) {
      const { data, error } = await userClient(token).auth.getUser(token);
      if (error || !data.user) return null;
      return { id: data.user.id };
    },
    async isOperator(_userId, token) {
      const { data, error } = await userClient(token).rpc('is_platform_operator');
      if (error) throw error;
      if (data !== true) return false;
      const access = await userClient(token).rpc('list_my_workspace_access');
      if (access.error) throw access.error;
      return (access.data ?? []).some(
        (row: { access_status: string }) => row.access_status === 'active',
      );
    },
    async search(keyword) {
      const observedAt = new Date().toISOString();
      const brands = await searchVintedBrands(keyword);
      const known = brands.filter((brand) => brand.isHvf !== undefined);
      if (known.length) {
        try {
          const catalog = createClient(supabaseUrl!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
            auth: { persistSession: false, autoRefreshToken: false },
          });
          const { error } = await catalog
            .rpc('marketplace_save_vinted_listing_brands', {
              p_observed_at: observedAt,
              p_brands: known,
            })
            .abortSignal(AbortSignal.timeout(3000));
          if (error) throw error;
        } catch {
          console.warn('Vinted-Marken konnten nicht im Katalog gespeichert werden.');
        }
      }
      return brands;
    },
    async canUseFeed(_userId, token, workspaceId) {
      const { data, error } = await userClient(token).rpc('sniper_can_access_workspace', {
        p_workspace_id: workspaceId,
      });
      if (error) throw error;
      return data === true;
    },
    async isFeedEnabled(token) {
      const { data, error } = await userClient(token)
        .from('platform_feature_switches')
        .select('enabled')
        .eq('feature_key', 'vinted_feed')
        .maybeSingle();
      if (error) throw error;
      return data ? data.enabled === true : true;
    },
    async canManageWorkspace(_userId, token, workspaceId) {
      const { data, error } = await userClient(token).rpc('team_can_sell', {
        p_workspace_id: workspaceId,
      });
      if (error) throw error;
      return data === true;
    },
  }),
);
