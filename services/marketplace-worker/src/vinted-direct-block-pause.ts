/**
 * Nutzervorgabe: Nach einer Blockade versucht es der nächste Abgleich wieder direkt. Nach vier
 * Blockaden in Folge setzt der direkte Weg jeweils zwei Abgleiche aus; dort übernimmt der Browser.
 */
export class VintedDirectBlockPause {
  private readonly accounts = new Map<string, { blocks: number; skip: number }>();

  /** Fragt vor jedem Abgleich und zählt dabei ausgesetzte Abgleiche herunter. */
  mayReadDirectly(profileId: string): boolean {
    const account = this.accounts.get(profileId);
    if (!account || account.skip === 0) return true;
    account.skip -= 1;
    return false;
  }

  succeeded(profileId: string): void {
    this.accounts.delete(profileId);
  }

  blocked(profileId: string): void {
    const blocks = (this.accounts.get(profileId)?.blocks ?? 0) + 1;
    this.accounts.set(profileId, { blocks, skip: blocks >= 4 ? 2 : 0 });
  }
}
