// Die Datenbank hält ausstehende Bestätigungen auch bei abgebrochenem Versand fest.
export function finishMailInBackground(delivery: Promise<void>): Promise<void> | void {
  const runtime = (
    globalThis as typeof globalThis & {
      EdgeRuntime?: { waitUntil(task: Promise<void>): void };
    }
  ).EdgeRuntime;
  if (runtime) runtime.waitUntil(delivery);
  else return delivery;
}
