// Isolierter Router: bestehende Supabase-Functions und deren JWT-Regeln bleiben erhalten.
declare const EdgeRuntime: {
  userWorkers: {
    create(options: {
      servicePath: string;
      memoryLimitMb: number;
      workerTimeoutMs: number;
      noModuleCache: boolean;
      envVars: [string, string][];
    }): Promise<{ fetch(request: Request): Promise<Response> }>;
  };
};
Deno.serve(async (request: Request) => {
  const path = new URL(request.url).pathname;
  if (path === '/healthz')
    return Response.json({ healthy: true, commit: Deno.env.get('FLIPBASE_COMMIT') ?? '' });
  const billing = [
    '/cloud-billing',
    '/cloud-billing/reconcile',
    '/cloud-billing/portal',
    '/cloud-billing/cancel',
    '/cloud-billing/withdraw',
    '/cloud-billing/partners',
  ].includes(path);
  const functionName = billing
    ? 'cloud-billing'
    : path === '/ai-connection/oauth/token' ||
        path === '/ai-connection' ||
        path === '/ai-connection/.well-known/oauth-protected-resource'
      ? 'ai-connection'
      : path === '/push-settings'
        ? 'push-settings'
        : path === '/push-revoke'
          ? 'push-revoke'
          : path === '/ebay-order-observer'
            ? 'ebay-order-observer'
            : path === '/provider-interface-probe'
              ? 'provider-interface-probe'
              : null;
  if (!functionName) return new Response(null, { status: 404 });
  if (
    request.method !== 'POST' &&
    request.method !== 'OPTIONS' &&
    !(
      request.method === 'GET' &&
      (functionName === 'ai-connection' || path === '/cloud-billing/portal')
    )
  )
    return new Response(null, { status: 405 });
  try {
    const worker = await EdgeRuntime.userWorkers.create({
      servicePath: `/home/deno/functions/${functionName}`,
      memoryLimitMb: functionName === 'ai-connection' ? 384 : 128,
      workerTimeoutMs:
        functionName === 'ai-connection'
          ? 150000
          : functionName === 'ebay-order-observer'
            ? 85000
            : functionName === 'provider-interface-probe'
              ? 40000
              : path === '/cloud-billing/reconcile'
                ? 40000
                : 15000,
      noModuleCache: false,
      envVars: Object.entries(Deno.env.toObject()).filter(
        ([name]) =>
          billing ||
          !['STRIPE_', 'CLOUD_BILLING_', 'BETA_SMTP_'].some((prefix) => name.startsWith(prefix)),
      ),
    });
    return await worker.fetch(request);
  } catch {
    return Response.json({ error: 'unavailable' }, { status: 503 });
  }
});
