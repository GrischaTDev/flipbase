import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
const [destination, requestedCommit] = process.argv.slice(2);
const commit = requestedCommit || '0000000000000000000000000000000000000000';
if (!destination || !/^[a-f0-9]{40}$/u.test(commit ?? ''))
  throw new Error('Push artifact requires a release commit');
const sources = {
  'cloud-billing/partner-management.ts': 'supabase/functions/cloud-billing/partner-management.ts',
  'cloud-billing/partner-receipts.ts': 'supabase/functions/cloud-billing/partner-receipts.ts',
  'cloud-billing/checkout-promotion.ts': 'supabase/functions/cloud-billing/checkout-promotion.ts',
  'cloud-billing/account-subscription.ts':
    'supabase/functions/cloud-billing/account-subscription.ts',
  'cloud-billing/account-subscription-plans.ts':
    'supabase/functions/cloud-billing/account-subscription-plans.ts',
  'cloud-billing/account-subscription-change.ts':
    'supabase/functions/cloud-billing/account-subscription-change.ts',
  'cloud-billing/account-cloud-addons.ts':
    'supabase/functions/cloud-billing/account-cloud-addons.ts',
  'cloud-billing/account-payment-cancellation.ts':
    'supabase/functions/cloud-billing/account-payment-cancellation.ts',
  'cloud-billing/credit-purchase.ts': 'supabase/functions/cloud-billing/credit-purchase.ts',
  'cloud-billing/index.ts': 'supabase/functions/cloud-billing/index.ts',
  'cloud-billing/contract-mail-delivery.ts':
    'supabase/functions/cloud-billing/contract-mail-delivery.ts',
  'cloud-billing/contract-confirmation.ts':
    'supabase/functions/cloud-billing/contract-confirmation.ts',
  'cloud-billing/contract-documents.ts': 'supabase/functions/cloud-billing/contract-documents.ts',
  'cloud-billing/public-contract-requests.ts':
    'supabase/functions/cloud-billing/public-contract-requests.ts',
  '_shared/beta-email-delivery.ts': 'supabase/functions/_shared/beta-email-delivery.ts',
  '_shared/listing-ai-credits.ts': 'supabase/functions/_shared/listing-ai-credits.ts',
  'cloud-billing/stripe-client.ts': 'supabase/functions/cloud-billing/stripe-client.ts',
  'cloud-billing/subscription-checkout-notice.ts':
    'supabase/functions/cloud-billing/subscription-checkout-notice.ts',
  '_shared/limited-request-body.ts': 'supabase/functions/_shared/limited-request-body.ts',
  'push-main/index.ts': 'deploy/push-main/index.ts',
  'ai-connection/index.ts': 'supabase/functions/ai-connection/index.ts',
  'ai-connection/handler.ts': 'supabase/functions/ai-connection/handler.ts',
  'ai-connection/token-handler.ts': 'supabase/functions/ai-connection/token-handler.ts',
  'ai-connection/tools.ts': 'supabase/functions/ai-connection/tools.ts',
  'ai-connection/image-validation.ts': 'supabase/functions/ai-connection/image-validation.ts',
  'ai-connection/request-id.ts': 'supabase/functions/ai-connection/request-id.ts',
  'push-settings/index.ts': 'supabase/functions/push-settings/index.ts',
  'push-settings/handler.ts': 'supabase/functions/push-settings/handler.ts',
  'push-settings/contracts.ts': 'supabase/functions/push-settings/contracts.ts',
  'push-revoke/index.ts': 'supabase/functions/push-revoke/index.ts',
  'push-revoke/handler.ts': 'supabase/functions/push-revoke/handler.ts',
  'ebay-order-observer/index.ts': 'supabase/functions/ebay-order-observer/index.ts',
  'ebay-order-observer/handler.ts': 'supabase/functions/ebay-order-observer/handler.ts',
  'provider-interface-probe/index.ts': 'supabase/functions/provider-interface-probe/index.ts',
  'provider-interface-probe/handler.ts': 'supabase/functions/provider-interface-probe/handler.ts',
  'provider-interface-probe/endpoints.ts':
    'supabase/functions/provider-interface-probe/endpoints.ts',
};
for (const name of [
  'ebay-api',
  'ebay-config',
  'ebay-token-encryption',
  'ebay-contracts',
  'ebay-cache-contracts',
  'ebay-xml',
  'ebay-order-source',
  'ebay-order-amounts',
  'ebay-order-import-contracts',
  'ebay-sale-draft-contracts',
  'marketplace-contracts',
  'vinted-interfaces',
])
  sources[`_shared/${name}.ts`] = `supabase/functions/_shared/${name}.ts`;
await mkdir(destination, { recursive: true });
await writeFile(join(destination, 'deployment.json'), `${JSON.stringify({ commit })}\n`);
for (const [file, source] of Object.entries(sources)) {
  await mkdir(join(destination, file, '..'), { recursive: true });
  await copyFile(source, join(destination, file));
}
const manifest = [];
for (const file of [...Object.keys(sources), 'deployment.json'].sort())
  manifest.push(
    `${createHash('sha256')
      .update(await readFile(join(destination, file)))
      .digest('hex')}  ${file}`,
  );
await writeFile(join(destination, 'manifest.sha256'), `${manifest.join('\n')}\n`);
