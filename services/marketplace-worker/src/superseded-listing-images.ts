const batchSize = 20;
const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const listingImagePath = new RegExp(`^${uuid}/([1-9][0-9]{0,18})/${uuid}\\.(?:jpg|jpeg|png|webp)$`);

function validPath(value: unknown): value is string {
  const match = typeof value === 'string' && listingImagePath.exec(value);
  return !!match && BigInt(match[1]!) <= 9223372036854775807n;
}

/** Nur ausdrücklich ersetzte und vom RPC bereits gesperrte Pfade entfernen.
 * Solange ein Objekt noch existiert, liefert die Datenbank es beim nächsten Durchlauf wieder. */
export async function removeSupersededListingImages(
  url: string,
  serviceRoleKey: string,
  request: typeof fetch = fetch,
): Promise<void> {
  const origin = new URL(url);
  if (
    !serviceRoleKey.trim() ||
    !['https:', 'http:'].includes(origin.protocol) ||
    origin.username ||
    origin.password
  )
    throw new Error('Zugang zur Fotobereinigung ungültig.');
  const options = {
    headers: {
      apikey: serviceRoleKey,
      Authorization: 'Bearer ' + serviceRoleKey,
      'Content-Type': 'application/json',
    },
    redirect: 'error' as const,
    signal: AbortSignal.timeout(10_000),
  };
  const batch = await request(
    new URL('/rest/v1/rpc/marketplace_take_superseded_listing_images', origin),
    { ...options, method: 'POST', body: JSON.stringify({ p_limit: batchSize }) },
  );
  if (!batch.ok || batch.redirected) {
    await batch.body?.cancel();
    throw new Error('Fotobereinigung nicht freigegeben.');
  }
  const paths: unknown = await batch.json();
  if (
    !Array.isArray(paths) ||
    paths.length > batchSize ||
    !paths.every(validPath) ||
    new Set(paths).size !== paths.length
  )
    throw new Error('Ungültige Pfade zur Fotobereinigung.');
  if (paths.length === 0) return;
  const removed = await request(new URL('/storage/v1/object/marketplace-listing-media', origin), {
    ...options,
    method: 'DELETE',
    body: JSON.stringify({ prefixes: paths }),
  });
  await removed.body?.cancel();
  if (!removed.ok || removed.redirected) throw new Error('Fotobereinigung ausstehend.');
}
