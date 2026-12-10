import { monthlyListingCreditSummary, personalMonthlyCredits } from './listing-ai-credits.ts';

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

Deno.test('Ein bezahltes Abo zeigt kein zusätzliches persönliches Beta-Budget', () => {
  const balance = {
    credits: 500,
    planUsed: 125,
    personalUsed: 400,
    personalCreditsAllowed: false,
  };
  const summary = monthlyListingCreditSummary(balance);
  assert(personalMonthlyCredits(balance) === 0, 'Kein zusätzliches Testbudget nach dem Kauf');
  assert(summary.limit === 500, 'Das freigegebene Abo-Kontingent ist das Monatslimit');
  assert(summary.used === 125, 'Früherer Testverbrauch belastet das neue Abo nicht');
  const expired = monthlyListingCreditSummary({ ...balance, credits: 0, planUsed: 0 });
  assert(expired.limit === 0 && expired.used === 0, 'Nach Ablauf entsteht kein neues Testbudget');
});

Deno.test('Unbezahlte Beta-Konten behalten ihr konfiguriertes Testbudget', () => {
  const before = Deno.env.get('LISTING_AI_MONTHLY_CREDITS');
  Deno.env.set('LISTING_AI_MONTHLY_CREDITS', '600');
  try {
    const balance = { credits: 0, planUsed: 0, personalUsed: 40, personalCreditsAllowed: true };
    const summary = monthlyListingCreditSummary(balance);
    assert(summary.limit === 600 && summary.used === 40, 'Das bestehende Beta-Budget bleibt');
    assert(
      personalMonthlyCredits({ credits: 250, planUsed: 0, personalUsed: 0 }) === 600,
      'Alte RPC-Antworten bleiben während des Rollouts lesbar',
    );
  } finally {
    if (before === undefined) Deno.env.delete('LISTING_AI_MONTHLY_CREDITS');
    else Deno.env.set('LISTING_AI_MONTHLY_CREDITS', before);
  }
});
