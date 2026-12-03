/** Die Auswahlregeln betreffen Pfade des zentralen Baums, nicht wechselnde Vinted-IDs. */
export const VINTED_CATEGORY_PATH_RULES = {
  excluded: new Set([
    'Home > Werkzeuge & Heimwerken',
    'Home > Außenbereich & Garten',
    'Home > Haustierbedarf',
    'Sport > Fahrradfahren > Räder für Kinder',
    'Sport > Fahrradfahren > Fahrradzubehör & -werkzeuge',
    'Sport > Fahrradfahren > Fahrradanhänger',
    'Sport > Fahrradfahren > Fahrradsitze für Kinder',
    'Sport > Fahrradfahren > Fahrrad-Ersatzteile',
    'Sport > Wassersport > Aufblasbare Flöße',
    'Sport > Wassersport > Kayaks',
  ]),
  included: new Set([
    'Home > Werkzeuge & Heimwerken > Smart Home & Sicherheit',
    'Home > Werkzeuge & Heimwerken > Malerbedarf > Schutzanzüge',
    'Home > Werkzeuge & Heimwerken > Schutzausrüstung > Arbeitshandschuhe',
    'Home > Werkzeuge & Heimwerken > Schutzausrüstung > Arbeitsschürzen',
    'Home > Werkzeuge & Heimwerken > Schutzausrüstung > Warnwesten',
    'Home > Außenbereich & Garten > Manuelle Gartengeräte > Gartenschutzkleidung > Gartenhandschuhe',
    'Home > Außenbereich & Garten > Manuelle Gartengeräte > Gartenschutzkleidung > Gartenschürzen',
    'Sport > Fahrradfahren > Fahrradzubehör & -werkzeuge > Fahrradtaschen',
  ]),
};
