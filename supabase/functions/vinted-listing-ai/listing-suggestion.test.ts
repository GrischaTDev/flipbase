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
Deno.test('Textüberarbeitung sendet nur vorhandene Fakten und keine Fotos', () => {
  const input = readSuggestionInput({ action: 'rewrite', facts, photos: [] });
  const request = listingSuggestionRequest(input);
  assertEquals(request.input[0].content.length, 1);
  assertEquals(request.store, false);
  assertThrows(() => readSuggestionInput({ action: 'rewrite', facts, photos: [photo] }));
  assertThrows(() => parseSuggestionResult({ status: 'incomplete', output: [] }));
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
