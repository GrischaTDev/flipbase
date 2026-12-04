import { assertEquals, assertThrows } from 'jsr:@std/assert@1';
import { estimateListingCost } from '../_shared/listing-ai-credits.ts';
import {
  listingSuggestionRequest,
  parseSuggestionResult,
  readSuggestionInput,
} from './listing-suggestion.ts';
const facts = {
  title: 'Jacke',
  description: 'Loch am Ärmel',
  category: '',
  brand: '',
  size: '',
  color: '',
  material: '',
  condition: 'Gut',
};
const photo =
  'data:image/jpeg;base64,' +
  btoa(String.fromCharCode(255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1));

const golfFacts = {
  title: 'Nike Golf Vintage Wollpullover Beige Gr. S',
  description: 'Etikett XL, fällt wie S aus. 70 % Wolle. Kleine Reparatur am Ärmel.',
  category: 'Herren > Kleidung > Pullover',
  brand: 'Nike',
  size: 'S',
  color: 'Beige',
  material: 'Wolle',
  condition: 'Gut',
};
const golfCopy = {
  articleType: 'Wollpullover',
  audience: 'Herren',
  brand: 'Nike',
  color: 'Beige',
  size: 'XL',
  sizeNote: 'Etikett XL, fällt wie S aus',
  material: 'Wolle',
  condition: 'Gut',
  category: 'Pullover',
  keywords: ['Golf', 'Etikett XL, fällt wie S aus', 'Vintage', 'XL'],
  intro: 'Vintage-Pullover mit gesticktem Swoosh und 70 % Wolle. Kleine Reparatur am Ärmel.',
  hashtags: [
    '#Nike',
    'Nike Golf',
    '#nikegolf',
    'NikeVintage',
    'NikeVintagePullover',
    'Wollpullover',
    'NikePullover',
    'GolfPullover',
    'GolfSweater',
    'Sweater',
    'Pullover',
    'VintageNike',
    'NikeSweater',
    'WoolSweater',
    'Herrenpullover',
    'VintageGolf',
    'GolfKleidung',
    'MensGolf',
    'Golfwear',
    'BeigerPullover',
    'VintageSweater',
    'Strickpullover',
  ],
};

function providerResult(copy: typeof golfCopy) {
  return {
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(copy) }] }],
  };
}

Deno.test(
  'Relist setzt die Inseratsgröße in den Titel und die Passform mit Details vor die Hashtags',
  () => {
    const input = readSuggestionInput({ action: 'rewrite', facts: golfFacts, photos: [] });
    const suggestion = parseSuggestionResult(providerResult(golfCopy), input);
    assertEquals(suggestion.title, 'Nike Wollpullover Herren Beige S Golf Vintage');
    const [intro, details, footer] = suggestion.description.split('\n\n');
    assertEquals(intro, golfCopy.intro);
    assertEquals(
      details,
      '📏 Größe: S · Etikett XL, fällt wie S aus\n🎨 Farbe: Beige\n🧵 Material: Wolle\n✨ Zustand: Gut',
    );
    const tags = footer.split(' ');
    assertEquals(tags.length, 21);
    assertEquals(tags.slice(0, 3), ['#Nike', '#NikeGolf', '#NikeVintage']);
    assertEquals(new Set(tags.map((tag) => tag.toLowerCase())).size, tags.length);
    assertEquals(suggestion.size, '');
  },
);

Deno.test(
  'Golf und Vintage bleiben als belegte Suchbegriffe aus dem bisherigen Titel erhalten',
  () => {
    const input = readSuggestionInput({ action: 'rewrite', facts: golfFacts, photos: [] });
    const suggestion = parseSuggestionResult(providerResult({ ...golfCopy, keywords: [] }), input);
    assertEquals(suggestion.title, 'Nike Wollpullover Herren Beige S Golf Vintage');
  },
);

Deno.test(
  'Ohne bestätigte Inseratsgröße bleibt der Größenvergleich ausschließlich im Beschreibungstext',
  () => {
    const input = readSuggestionInput({
      action: 'rewrite',
      facts: { ...golfFacts, size: '', title: 'Pullover XL fällt wie S aus' },
      photos: [],
    });
    assertEquals(
      parseSuggestionResult(providerResult(golfCopy), input).title,
      'Nike Wollpullover Herren Beige Golf Vintage',
    );
  },
);

Deno.test(
  'Vorhandener Emoji-Block behält genaue Materialangaben, Gebrauchsspuren und den Etiketthinweis',
  () => {
    const details =
      '📐 Größe: S (Etikett XL, fällt kleiner aus)\n🌈 Farbe: Beige/Camel\n🧶 Material: 70 % Wolle, 30 % Baumwolle\n💫 Zustand: Gut, kleine Reparatur am Ärmel';
    const input = readSuggestionInput({
      action: 'rewrite',
      facts: { ...golfFacts, description: details },
      photos: [],
    });
    const suggestion = parseSuggestionResult(providerResult({ ...golfCopy, sizeNote: '' }), input);
    assertEquals(suggestion.description.split('\n\n')[1], details);
  },
);

Deno.test(
  'Fotoentwurf behält erkennbare Eigenschaften, Modellnummern und Tags auch ohne Zustandsangabe',
  () => {
    const input = readSuggestionInput({
      action: 'details',
      facts: { ...facts, title: 'Nike Air Max 97', description: '', condition: '' },
      photos: [photo],
    });
    const copy = {
      ...golfCopy,
      articleType: 'Sneaker',
      audience: '',
      size: '44',
      sizeNote: '',
      material: '',
      condition: '',
      category: 'Sneaker',
      intro: 'Beige Nike Air Max 97.',
      keywords: ['Air Max 97', 'X'.repeat(100)],
      hashtags: [
        'Nike',
        'Sneaker',
        'AirMax',
        'NikeAirMax',
        'AirMax97',
        'NikeAirMax97',
        'NikeSneaker',
        'NikeSchuhe',
        'Schuhe',
        'BeigeSneaker',
        'AirMaxSneaker',
        'AirMaxSchuhe',
        'Turnschuhe',
        'NikeTurnschuhe',
        'Sneakers',
        'LowTop',
        'LowTopSneaker',
        'SneakerBeige',
        'NikeBeige',
        'AirMaxBeige',
      ],
    };
    const suggestion = parseSuggestionResult(providerResult(copy), input);
    assertEquals(suggestion.title, 'Nike Sneaker Beige 44 Air Max 97');
    assertEquals(suggestion.size, '44');
    assertEquals(suggestion.brand, 'Nike');
    assertEquals(suggestion.description.includes('Zustand:'), false);
    assertEquals(suggestion.description.includes('Material:'), false);
    assertEquals(suggestion.description.split('\n\n').at(-1)?.split(' ').length, 20);
  },
);

Deno.test(
  'Längere Beschreibungen behalten ihre Fakten und mindestens 20 Tags innerhalb des Zeichenlimits',
  () => {
    const input = readSuggestionInput({ action: 'rewrite', facts: golfFacts, photos: [] });
    const copy = {
      ...golfCopy,
      hashtags: [
        ...golfCopy.hashtags,
        'NikeStrick',
        'GolfMode',
        'Herrenstrick',
        'CamelPullover',
        'GolfVintage',
        'BeigeKnit',
      ],
    };
    const longText = 'Sichtbare Gebrauchsspuren. '.repeat(60).trim();
    const suggestion = parseSuggestionResult(providerResult({ ...copy, intro: longText }), input);
    assertEquals(suggestion.description.startsWith(longText), true);
    assertEquals(suggestion.description.length <= 2000, true);
    const count = suggestion.description.split('\n\n').at(-1)!.split(' ').length;
    assertEquals(count >= 20 && count < 27, true);
  },
);
Deno.test('Textüberarbeitung sendet nur vorhandene Fakten und keine Fotos', () => {
  const input = readSuggestionInput({ action: 'rewrite', facts, photos: [] });
  const request = listingSuggestionRequest(input);
  assertEquals(request.input[0].content.length, 1);
  assertEquals(request.store, false);
  assertThrows(() => readSuggestionInput({ action: 'rewrite', facts, photos: [photo] }));
  assertThrows(() => parseSuggestionResult({ status: 'incomplete', output: [] }, input));
});
Deno.test('Neue Inserate erfordern begrenzte echte Bilddaten', () => {
  assertEquals(readSuggestionInput({ action: 'details', facts, photos: [photo] }).images.length, 1);
  for (const photos of [
    [],
    [photo.repeat(200000)],
    ['https://example.test/a.jpg'],
    Array(6).fill(photo),
  ])
    assertThrows(() => readSuggestionInput({ action: 'details', facts, photos }));
});
Deno.test('Kosten unterscheiden Bild und Text sowie unbekannte Messwerte', () => {
  assertEquals(
    estimateListingCost(true, {
      input_tokens: 100,
      output_tokens: 1000,
      input_tokens_details: { image_tokens: 90, text_tokens: 10 },
    }),
    0.03077,
  );
  assertEquals(
    estimateListingCost(false, {
      input_tokens: 200,
      output_tokens: 100,
      input_tokens_details: { cached_tokens: 100 },
    }),
    0.000061,
  );
  assertEquals(estimateListingCost(true, { input_tokens: 100, output_tokens: 100 }), null);
  assertEquals(estimateListingCost(false, undefined), null);
});
