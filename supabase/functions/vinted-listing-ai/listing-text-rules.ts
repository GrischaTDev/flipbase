// Feste Regeln für KI-Inserattexte. Sie gelten unabhängig vom bearbeitbaren Systemprompt,
// damit Modellkommentare, Vermutungen und Werbesätze nicht im Inserat landen.

const wholeWords = (pattern: string, flags = 'iu') =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`, flags);

const guessTerms =
  'vermutlich|wahrscheinlich|möglicherweise|eventuell|evtl\\.?|vielleicht|anscheinend|offenbar|scheinbar|mutmaßlich';
const guess = wholeWords(`${guessTerms}|könnten?|dürften?|scheint|scheinen`);
const guessWords = new RegExp(`(?<![\\p{L}\\p{N}])(?:${guessTerms})[ \\t]+`, 'giu');
const approximate = wholeWords('ungefähr|circa|zirka|ca\\.?');
const unknownValue =
  /\?|(?<!\p{L})(?:unbekannt|unklar|unsicher|keine angabe|k\.\s?a\.|n\/a|nicht \p{L}+|oder)(?!\p{L})/iu;

// Aussagen über die Auswertung statt über den Artikel.
const modelComments = [
  /(?<!\p{L})(?:anhand|aufgrund|auf basis|basierend auf|laut)(?!\p{L})[^.!?]*(?:bild|foto|aufnahme|artikeldaten)/iu,
  /(?<!\p{L})(?:nicht|kein\p{L}*)(?!\p{L})[^.!?]*(?:erkennbar|erkennen|ersichtlich|feststell|festgestellt|bestimm|zuordn|zugeordnet|ermittel|identifizier|lesbar|verifizier|bestätig|beurteil)/iu,
  /(?<!\p{L})(?:KI|AI|Sprachmodell)(?!\p{L})/u,
];

const advertising = [
  wholeWords(
    'verleiht|verleihen|besticht|bestechen|unterstreicht|unterstreichen|must-?haves?|hingucker|blickfang|eyecatcher',
  ),
  /(?<!\p{L})(?:perfekt|ideal|wie gemacht)\p{L}* (?:für|zu|zum|als)(?!\p{L})/iu,
  /(?<!\p{L})(?:setzt|setzen)(?!\p{L})[^.!?]*akzent/iu,
  /(?<!\p{L})(?:rundet|runden)(?!\p{L})[^.!?]*(?<!\p{L})ab(?!\p{L})/iu,
  /(?<!\p{L})sorg(?:t|en) für(?!\p{L})[^.!?]*(?:look|stil|auftritt|note|flair)/iu,
];

const foreignNameHint =
  /(?<!\p{L})(?:international|auch) (?:auch )?(?:als|bekannt|gesucht)(?!\p{L})/iu;

const sizeCode = '(?:\\d?x{0,4}[sml]|\\d{2,3})';
const sizeComparison = new RegExp(
  [
    `(?<!\\p{L})(?:etikett|label|ausgeschildert|tagged)\\p{L}*[ \\t]*(?:ist|sagt|zeigt|als|mit|:|=)?[ \\t]*(?:gr(?:öße|\\.)?[ \\t]*)?${sizeCode}(?![\\p{L}\\p{N}])`,
    `(?<!\\p{L})(?:fällt|fallen)(?!\\p{L})[^.!?]*(?<!\\p{L})aus(?!\\p{L})`,
    `(?<!\\p{L})(?:passt|sitzt|entspricht)[ \\t]+(?:wie|eher|einer|etwa)(?!\\p{L})`,
  ].join('|'),
  'iu',
);

const defect =
  /fleck|(?<!\p{L})(?:motten|brand)?loch(?!\p{L})|löcher|(?<!\p{L})riss|beschädig|kaputt|defekt|pilling|verfärb|ausgeblichen|abrieb|abgenutzt|gebrauchsspur|kratzer|reparatur|repariert|(?<!\p{L})fehlt|naht[^.!?]*offen/iu;
const negatedDefect =
  /(?<!\p{L})(?:kein\p{L}*|ohne)(?!\p{L})(?:[ \t]+\p{L}+){0,2}[ \t]+\p{L}*(?:fleck|loch|löcher|riss|beschädig|gebrauchsspur|kratzer)/iu;
const measurement = /\d[ \t]*(?:cm|mm|m|%|g|kg)(?![\p{L}\p{N}])/iu;
const sentenceBreak =
  /(?<=[.!?])(?<!(?<!\p{L})(?:Gr|ca|Nr|inkl|bzw|evtl|z\. ?B)\.)[ \t]+(?=[\p{Lu}„"])/u;

export function hasSizeComparison(text: string): boolean {
  return sizeComparison.test(text);
}

/** Ein Feldwert zählt nur, wenn er eine klare Angabe ist. */
export function certainValue(value: string): string {
  const text = value.trim().replace(/\s+/gu, ' ');
  return guess.test(text) || approximate.test(text) || unknownValue.test(text) ? '' : text;
}

function numbersIn(text: string): string[] {
  return text.match(/\d+(?:[.,]\d+)?/gu) ?? [];
}

/** „ca. 60 cm“ darf nur stehen bleiben, wenn der Verkäufer es selbst so angegeben hat. */
function sellerApproximation(sentence: string, source: string): boolean {
  const known = new Set(numbersIn(source));
  const values = numbersIn(sentence);
  return approximate.test(source) && values.length > 0 && values.every((value) => known.has(value));
}

function cleanSentence(sentence: string, source: string, allowSizeComparison: boolean): string {
  // Mängel nennt nur der Verkäufer. Aus Fotos abgeleitete Mängel oder „keine Flecken“ entfallen,
  // seine eigenen Angaben gehen nie verloren; dort entfällt nur das Wort der Vermutung.
  if (defect.test(sentence) && !defect.test(source)) return '';
  if (defect.test(sentence) && !negatedDefect.test(sentence))
    return sentence.replace(guessWords, '');
  if (!allowSizeComparison && sizeComparison.test(sentence)) return '';
  if (approximate.test(sentence) && !sellerApproximation(sentence, source)) return '';
  if (modelComments.some((pattern) => pattern.test(sentence))) return '';
  if (measurement.test(sentence)) return sentence.replace(guessWords, '');
  const unnatural =
    guess.test(sentence) ||
    foreignNameHint.test(sentence) ||
    advertising.some((pattern) => pattern.test(sentence));
  return unnatural ? '' : sentence;
}

/** Entfernt ganze Sätze, die ein Verkäufer so nicht schreiben würde. */
export function naturalListingText(
  text: string,
  source: string,
  allowSizeComparison: boolean,
): string {
  return text
    .split(/\r?\n/u)
    .map((line) =>
      line
        .split(sentenceBreak)
        .map((sentence) => cleanSentence(sentence, source, allowSizeComparison))
        .filter(Boolean)
        .join(' '),
    )
    .join('\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

const colorFamilies: readonly (readonly [string, RegExp])[] = [
  ['black', /^(?:schwarz\p{L}*|black|noire?|ner[oa]|zwarte?)$/iu],
  ['white', /^(?:wei(?:ß|ss)(?:e[rsnm]?)?|white|blanc(?:he)?|bianc[oa]|witte?|wit)$/iu],
  ['grey', /^(?:grau(?:e[rsnm]?)?|gr[ea]y|grise?|grigi[oa]|grijze?|grijs|anthrazit)$/iu],
  ['blue', /^(?:\p{L}*blau(?:e[rsnm]?)?|blue|navy|marine|bleue?|blu|blauwe?|türkis|turquoise)$/iu],
  ['green', /^(?:\p{L}*grün(?:e[rsnm]?)?|green|verte?|verde|groene?|khaki|olive?)$/iu],
  [
    'red',
    /^(?:(?:dunkel|hell|wein|burgunder|korallen)?rot(?:e[rsnm]?)?|red|rouge|ross[oa]|rood|rode|bordeaux|burgundy)$/iu,
  ],
  ['pink', /^(?:rosa|pink|rose|roze|koralle|coral)$/iu],
  ['yellow', /^(?:gelb(?:e[rsnm]?)?|yellow|jaune|giall[oa]|gele|geel|senffarben)$/iu],
  ['orange', /^(?:orange[rsnm]?|arancione|oranje|apricot|aprikose)$/iu],
  ['brown', /^(?:\p{L}*braun(?:e[rsnm]?)?|brown|brune?|marrone?|bruine?|camel)$/iu],
  ['beige', /^(?:beige[rsnm]?|creme|cream|crema|écru|ecru|camel|khaki)$/iu],
  ['purple', /^(?:lila|violett(?:e[rsnm]?)?|purple|violette?|viola|paarse?|flieder)$/iu],
];

function colorsIn(text: string): Set<string> {
  const words = text.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').match(/\p{L}+/gu) ?? [];
  return new Set(
    words.flatMap((part) =>
      colorFamilies.filter(([, pattern]) => pattern.test(part)).map(([name]) => name),
    ),
  );
}

/** Ob ein Suchbegriff nur andere Farben nennt als die Artikelangaben. */
export function contradictsColor(text: string, articleColor: string, brand: string): boolean {
  const allowed = colorsIn(articleColor);
  if (!allowed.size || /mehrfarbig|bunt|multi/iu.test(articleColor)) return false;
  const brandColors = colorsIn(brand);
  const found = [...colorsIn(text)].filter((color) => !brandColors.has(color));
  return found.length > 0 && !found.some((color) => allowed.has(color));
}
