if (process.env.PUSH_PROCESS === 'gateway') {
  const { createPushGateway } = await import('./push-gateway.ts');
  const server = createPushGateway({ commit: process.env.FLIPBASE_COMMIT ?? '' });
  server.listen(4177, '0.0.0.0');
  const billingToken = process.env.CLOUD_BILLING_RECONCILE_TOKEN;
  if (billingToken) {
    const reconcile = async () => {
      try {
        const response = await fetch('http://push-functions:9000/cloud-billing/reconcile', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + billingToken },
          signal: AbortSignal.timeout(45000),
        });
        if (!response.ok) throw new Error();
      } catch {
        process.stderr.write('Cloud-Abo-Abgleich fehlgeschlagen\n');
      }
    };
    void reconcile();
    const timer = setInterval(() => void reconcile(), 60000);
    server.once('close', () => clearInterval(timer));
  }
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => server.close());
} else if (!process.env.PUSH_PROCESS || process.env.PUSH_PROCESS === 'worker') {
  await import('./main.ts');
} else {
  throw new Error('Invalid push process');
}
