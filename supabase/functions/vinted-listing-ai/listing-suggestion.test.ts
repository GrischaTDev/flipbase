import { assertEquals, assertMatch, assertThrows } from 'jsr:@std/assert@1';
import { defaultAiSystemPrompts, mergeAiSystemPrompts } from '../_shared/ai-system-prompts.ts';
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
    assertEquals(suggestion.title, 'Nike Wollpullover Gr. S Herren Beige Golf Vintage');
    const [intro, details, footer] = suggestion.description.split('\n\n');
    assertEquals(intro, golfCopy.intro);
    assertEquals(
      details,
      '📏 Größe: S · Etikett XL, fällt wie S aus\n🎨 Farbe: Beige\n🧵 Material: Wolle\n✨ Zustand: Gut\n📦 Versand innerhalb eines Tages\n💳 Zahlung per Überweisung oder PayPal',
    );
    const tags = footer.split(' ');
    assertEquals(tags.length, 10);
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
    assertEquals(suggestion.title, 'Nike Wollpullover Gr. S Herren Beige Golf Vintage');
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
    assertEquals(
      suggestion.description.split('\n\n')[1],
      details + '\n📦 Versand innerhalb eines Tages\n💳 Zahlung per Überweisung oder PayPal',
    );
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
    assertEquals(suggestion.title, 'Nike Sneaker Gr. 44 Beige Air Max 97');
    assertEquals(suggestion.size, '44');
    assertEquals(suggestion.brand, 'Nike');
    assertEquals(suggestion.description.includes('Zustand:'), false);
    assertEquals(suggestion.description.includes('Material:'), false);
    assertEquals(suggestion.description.split('\n\n').at(-1)?.split(' ').length, 10);
  },
);

Deno.test('Das belegte Hauptmaterial steht direkt hinter der Farbe im Titel', () => {
  const input = readSuggestionInput({
    action: 'complete',
    facts: { ...facts, title: '', description: '', material: 'Baumwolle, Elasthan' },
    photos: [photo],
  });
  const copy = {
    ...golfCopy,
    articleType: 'Strickjacke',
    audience: 'Damen',
    brand: 'Ralph Lauren',
    color: 'Navy',
    size: 'M',
    sizeNote: '',
    material: '',
    keywords: ['Cable Knit', 'Old Money'],
    hashtags: ['RalphLauren', 'Cardigan', 'CableKnit', 'OldMoney', 'Strickjacke'],
  };
  const suggestion = parseSuggestionResult(providerResult(copy), input);
  assertEquals(
    suggestion.title,
    'Ralph Lauren Strickjacke Gr. M Damen Navy Baumwolle Cable Knit Old Money',
  );
  assertEquals(suggestion.description.split('\n\n').at(-1)?.split(' ').length, 5);
});

Deno.test(
  'Längere Beschreibungen behalten ihre Fakten und höchstens 10 Tags innerhalb des Zeichenlimits',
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
    assertEquals(count >= 5 && count <= 10, true);
  },
);
Deno.test('Optimierung trennt EA7 und internationale Suchbegriffe von Etikettcodes', () => {
  const input = readSuggestionInput({
    action: 'optimize',
    facts: {
      ...facts,
      brand: 'EA7 Emporio Armani',
      title: 'EA7 Emporio Armani Trainingsanzug Herren Blau Baumwolle M 8MPV51',
      size: 'M',
      description: '🏷️ Produktionskennzeichnung: 8er 2000\n📐 Länge: 68 cm\n#8MPV51 #EA7',
    },
    photos: [photo],
  });
  const request = listingSuggestionRequest(input);
  assertMatch(
    request.instructions,
    /brand, articleType, size, audience, color, material, keywords/,
  );
  assertMatch(request.instructions, /Trainingsanzug Gr\. M Herren/);
  assertMatch(request.instructions, /Produktionscodes/);
  assertMatch(request.instructions, /Versand innerhalb eines Tages.*Überweisung oder PayPal/);
  const copy = {
    ...golfCopy,
    brand: 'EA7 Emporio Armani',
    articleType: 'Trainingsanzug 8NPV51',
    color: 'Blau',
    material: 'Baumwolle',
    size: 'M',
    sizeNote: '',
    intro:
      'EA7 Trainingsanzug (8NPV51 PJ05Z 1554) mit Reißverschluss. Produktionskennzeichnung 8er 2000. Kleiner Fleck am Saum.',
    keywords: ['8MPV', '8N', '8NPV51-PJ05Z-1554', 'Slate Blue', 'Full Zip Tracksuit'],
    hashtags: ['EA7', 'EmporioArmani', 'Trainingsanzug', '8NPV51', 'Tracksuit', 'FullZip'],
  };
  const suggestion = parseSuggestionResult(providerResult(copy), input);
  assertEquals(
    suggestion.title,
    'EA7 Emporio Armani Trainingsanzug Gr. M Herren Blau Baumwolle Slate Blue Full Zip Tracksuit',
  );
  const [intro, details, tags] = suggestion.description.split('\n\n');
  assertEquals(intro, 'EA7 Trainingsanzug mit Reißverschluss. Kleiner Fleck am Saum.');
  assertEquals(
    details,
    '📏 Größe: M\n🎨 Farbe: Blau\n🧵 Material: Baumwolle\n✨ Zustand: Gut\n📐 Länge: 68 cm\n📦 Versand innerhalb eines Tages\n💳 Zahlung per Überweisung oder PayPal',
  );
  assertEquals(tags, '#EA7 #EmporioArmani #Trainingsanzug #Tracksuit #FullZip');

  // Live lieferte das Modell die englische Farbe als Klammerzusatz direkt in color.
  for (const keywords of [['Full Zip Tracksuit'], ['Slate Blue', 'Full Zip Tracksuit']]) {
    const result = parseSuggestionResult(
      providerResult({ ...copy, color: 'Blau (Slate Blue)', keywords }),
      input,
    );
    assertEquals(result.title, suggestion.title);
    assertMatch(result.description, /🎨 Farbe: Blau \(Slate Blue\)/u);
  }
});

Deno.test(
  'Größen, Maße und Modellnamen bleiben trotz technischer Codes und langer Suchbegriffe erhalten',
  () => {
    const input = readSuggestionInput({
      action: 'optimize',
      facts: { ...facts, brand: 'EA7', size: '3XL' },
      photos: [],
    });
    const copy = {
      ...golfCopy,
      articleType: 'Hoodie',
      sizeNote: '',
      size: '3XL',
      material: 'Baumwolle',
      keywords: ['Artikelnummer: AB-12345', 'X'.repeat(100), 'Y2K'],
      intro:
        'EA7 Hoodie aus 70 % Baumwolle. Länge 1m. SKU: AB-12345. Kleine Naht offen. Versand innerhalb eines Tages. Zahlung per Überweisung oder PayPal.',
    };
    const result = parseSuggestionResult(providerResult(copy), input);
    assertEquals(result.title, 'EA7 Hoodie Gr. 3XL Herren Beige Baumwolle Y2K');
    assertEquals(
      result.description.split('\n\n')[0],
      'EA7 Hoodie aus 70 % Baumwolle. Länge 1m. Kleine Naht offen.',
    );
  },
);

Deno.test(
  'Versand und Zahlung stehen beim erneuten Optimieren genau einmal am Ende der Details',
  () => {
    const terms = '📦 Versand innerhalb eines Tages\n💳 Zahlung per Überweisung oder PayPal';
    const input = readSuggestionInput({
      action: 'optimize',
      facts: { ...golfFacts, description: terms + '\n📐 Länge: 68 cm' },
      photos: [],
    });
    const copy = { ...golfCopy, intro: golfCopy.intro + '\n' + terms };
    const { description } = parseSuggestionResult(providerResult(copy), input);
    assertEquals(description.split('Versand').length, 2);
    assertEquals(description.split('PayPal').length, 2);
    assertEquals(description.split('\n\n')[1].endsWith('📐 Länge: 68 cm\n' + terms), true);
  },
);

Deno.test('Keine widersprüchlichen Zusagen bei abweichenden Angaben oder neuer Vorlage', () => {
  const terms = '📦 Nur Abholung\n💳 Zahlung: nur bar';
  const input = readSuggestionInput({
    action: 'optimize',
    facts: { ...golfFacts, description: terms },
    photos: [],
  });
  const { description } = parseSuggestionResult(providerResult(golfCopy), input);
  assertEquals(description.split('\n\n')[1].endsWith(terms), true);
  assertEquals(/Versand|PayPal/u.test(description), false);
  const complete = readSuggestionInput({ action: 'complete', facts: golfFacts, photos: [] });
  assertEquals(
    /Versand|PayPal/u.test(parseSuggestionResult(providerResult(golfCopy), complete).description),
    false,
  );
});

Deno.test('Gespeicherte Systemprompts ersetzen nur ihren eigenen Baustein', () => {
  const updatedAt = '2026-12-08T10:00:00Z';
  const prompts = mergeAiSystemPrompts([
    { prompt_key: 'listing_complete', content: 'EIGENE AUFGABE', updated_at: updatedAt },
    { prompt_key: 'listing_core', content: '   ', updated_at: updatedAt },
    { prompt_key: 'unbekannt', content: 'Ignorieren', updated_at: updatedAt },
  ]);
  assertEquals(prompts.listing_core, defaultAiSystemPrompts.listing_core);
  const input = readSuggestionInput({ action: 'complete', facts, photos: [photo] });
  assertEquals(
    listingSuggestionRequest(input, prompts).instructions,
    `${defaultAiSystemPrompts.listing_core}\nEIGENE AUFGABE`,
  );
  assertEquals(listingSuggestionRequest(input).instructions.includes('EIGENE AUFGABE'), false);
});

Deno.test('Textüberarbeitung sendet nur vorhandene Fakten und keine Fotos', () => {
  const input = readSuggestionInput({ action: 'rewrite', facts, photos: [] });
  const request = listingSuggestionRequest(input);
  assertEquals(request.input[0].content.length, 1);
  assertEquals(request.store, false);
  assertThrows(() => readSuggestionInput({ action: 'rewrite', facts, photos: [photo] }));
  assertThrows(() => parseSuggestionResult({ status: 'incomplete', output: [] }, input));
});

Deno.test(
  'Optimierung übermittelt Artikelhinweise als Daten und erhält sie im Beschreibungsvorschlag',
  () => {
    const articleNotes = 'Etikett XL, fällt wie S aus. Kleiner Fleck am Saum.';
    const input = readSuggestionInput({
      action: 'optimize',
      facts: golfFacts,
      photos: [],
      articleNotes: `  ${articleNotes}\n`,
    });
    const request = listingSuggestionRequest(input);
    assertEquals(JSON.parse(request.input[0].content[0].text).articleNotes, articleNotes);
    assertMatch(request.instructions, /articleNotes.*Artikelfakten/);
    assertEquals(request.instructions.includes(articleNotes), false);
    const result = parseSuggestionResult(
      providerResult({
        ...golfCopy,
        intro: 'Der Pullover hat einen kleinen Fleck am Saum.',
        sizeNote: 'Etikett XL, fällt wie S aus',
      }),
      input,
    );
    assertMatch(result.description, /kleinen Fleck am Saum/);
    assertMatch(result.description, /Größe: S · Etikett XL, fällt wie S aus/);
  },
);

Deno.test(
  'Artikelhinweise sind optional, längenbegrenzt und nur für die Optimierung vorgesehen',
  () => {
    for (const articleNotes of [undefined, '  \n', 'x'.repeat(1000)]) {
      const request = listingSuggestionRequest(
        readSuggestionInput({ action: 'optimize', facts, photos: [], articleNotes }),
      );
      assertEquals(
        JSON.parse(request.input[0].content[0].text).articleNotes,
        articleNotes?.trim() || undefined,
      );
    }
    for (const articleNotes of [null, 123, 'x'.repeat(1001)]) {
      assertThrows(() =>
        readSuggestionInput({ action: 'optimize', facts, photos: [], articleNotes }),
      );
    }
    const request = listingSuggestionRequest(
      readSuggestionInput({ action: 'complete', facts, photos: [], articleNotes: 'Hinweis' }),
    );
    assertEquals(JSON.parse(request.input[0].content[0].text).articleNotes, undefined);
  },
);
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

Deno.test(
  'Optimieren erhält zusätzliche Icon-Detailzeilen, ordnet bestehende Verkäufer-Hashtags neu an und variiert identische Titel',
  () => {
    const existingTags = golfCopy.hashtags
      .slice(0, 6)
      .map((t) => (t.startsWith('#') ? t : `#${t.replace(/\s+/gu, '')}`));
    const sourceDescription = [
      'Toller Vintage Pullover aus Wolle.',
      '📏 Größe: S · Etikett XL, fällt wie S aus',
      '🎨 Farbe: Beige',
      '🧵 Material: 70 % Wolle',
      '✨ Zustand: Gut',
      '🏷️ Marke: Nike Golf',
      '📐 Maße: Achsel zu Achsel 54 cm, Länge 68 cm',
      existingTags.join(' '),
    ].join('\n');
    const input = readSuggestionInput({
      action: 'optimize',
      facts: {
        ...golfFacts,
        title: 'Nike Wollpullover Gr. S Herren Beige Golf Vintage',
        description: sourceDescription,
      },
      photos: [],
    });
    assertEquals(input.creditOperation, 'rewrite');
    const req = listingSuggestionRequest(input);
    assertEquals(req.instructions.includes('AUFGABE – INSERAT OPTIMIEREN'), true);
    const suggestion = parseSuggestionResult(
      providerResult({
        ...golfCopy,
        intro: `${golfCopy.intro}\n🏷️ Marke: Nike Golf`,
      }),
      input,
    );
    // Identischer Titel wird gezielt variiert, behält aber Marke, Artikelart und Größe.
    assertEquals(suggestion.title, 'Nike Wollpullover Gr. S Herren Beige Vintage Golf');
    assertEquals(suggestion.title.length <= 100, true);
    // Zusätzliche Nutzer-Icon-Zeilen bleiben im Detailblock erhalten und werden im Intro nicht dupliziert.
    const [intro, details, footer] = suggestion.description.split('\n\n');
    assertEquals(intro.includes('🏷️ Marke:'), false);
    assertEquals(details.includes('🏷️ Marke: Nike Golf'), true);
    assertEquals(details.includes('📐 Maße: Achsel zu Achsel 54 cm, Länge 68 cm'), true);
    // Alle ursprünglichen Verkäufer-Hashtags bleiben erhalten, stehen aber in neuer Reihenfolge.
    const resultTags = footer.split(' ');
    const lowerResult = resultTags.map((tag) => tag.toLowerCase());
    const uniqueSource = [...new Set(existingTags.map((tag) => tag.toLowerCase()))];
    for (const tag of uniqueSource) assertEquals(lowerResult.includes(tag), true);
    const sourcePositions = lowerResult.filter((tag) => uniqueSource.includes(tag));
    assertEquals(
      sourcePositions.every((tag, index) => tag === uniqueSource[index]),
      false,
    );
  },
);

Deno.test(
  'complete und optimize akzeptieren Foto und/oder Text und ordnen Credits sauber zu',
  () => {
    const textOnlyComplete = readSuggestionInput({
      action: 'complete',
      facts: { ...facts, title: 'Burberry Kaschmirschal', description: '' },
      photos: [],
    });
    assertEquals(textOnlyComplete.creditOperation, 'rewrite');
    assertEquals(
      listingSuggestionRequest(textOnlyComplete).instructions.includes(
        'AUFGABE – INSERAT VERVOLLSTÄNDIGEN',
      ),
      true,
    );

    const photoOptimize = readSuggestionInput({
      action: 'optimize',
      facts: { ...golfFacts, material: '' },
      photos: [photo],
    });
    assertEquals(photoOptimize.creditOperation, 'details');
    assertEquals(photoOptimize.images.length, 1);
    const suggestion = parseSuggestionResult(providerResult(golfCopy), photoOptimize);
    assertEquals(suggestion.material, 'Wolle');

    for (const action of ['complete', 'optimize']) {
      assertThrows(() =>
        readSuggestionInput({
          action,
          facts: { ...facts, title: '', description: '' },
          photos: [],
        }),
      );
    }
  },
);
