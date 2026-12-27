import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';

/**
 * Prüft, dass jedes `formControlName` im Template auch ein Feld im Formular hat.
 *
 * **Warum es diesen Test gibt:** Im Verkaufsformular hießen vier Felder im
 * Template anders als im Formular — `platform_fees` statt `platform_fee`,
 * `shipping_costs` statt `shipping_cost`, dazu `payment_fees` und `notes`.
 *
 * Angular meldet das nur zur Laufzeit in der Browser-Konsole und bricht dann
 * das Rendern des restlichen Formulars ab. Übersetzung, Typprüfung, Lint und
 * Build waren grün. Sichtbar war es nur daran, dass die Beschriftung der
 * Speichern-Schaltfläche fehlte — und daran, dass jeder erfasste Verkauf
 * Plattformgebühr, Versandkosten und Zahlungsgebühren mit 0 speicherte. Bei
 * einem eBay-Verkauf fehlen damit rund elf Prozent auf der Kostenseite, und
 * Gewinn, ROI und alle Auswertungen darauf sind zu hoch.
 *
 * Gefunden wurde das durch Zufall beim Ausprobieren. Dieser Test macht daraus
 * eine Prüfung, die bei jedem Lauf greift.
 */
describe('Formularfelder in Templates', () => {
  const projectRoot = join(process.cwd(), 'src', 'app');

  /** Alle Templates unterhalb von src/app einsammeln. */
  function templates(directory: string): string[] {
    const found: string[] = [];
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        found.push(...templates(path));
      } else if (entry.name.endsWith('.html')) {
        found.push(path);
      }
    }
    return found;
  }

  /**
   * Die im Formular angelegten Felder.
   *
   * Bewusst über den ganzen Quelltext und nicht nur über eine FormGroup:
   * Verschachtelte Gruppen zählen mit, und ein Feld zu viel in dieser Menge
   * führt nie zu einem falschen Alarm.
   */
  function createdFields(sourceText: string): Set<string> {
    return new Set(
      [...sourceText.matchAll(/([a-zA-Z_$][\w$]*)\s*:\s*new FormControl/g)].map((t) => t[1]),
    );
  }

  function usedFields(template: string): Set<string> {
    return new Set([...template.matchAll(/formControlName="([^"]+)"/g)].map((t) => t[1]));
  }

  const checked: { file: string; missing: string[] }[] = [];

  for (const templatePath of templates(projectRoot)) {
    const component = join(dirname(templatePath), basename(templatePath, '.html') + '.ts');
    if (!existsSync(component)) continue;

    const sourceText = readFileSync(component, 'utf-8');
    const created = createdFields(sourceText);
    if (created.size === 0) continue;

    const used = usedFields(readFileSync(templatePath, 'utf-8'));
    const missing = [...used].filter((f) => !created.has(f));

    checked.push({ file: templatePath.replace(projectRoot, 'src/app'), missing });
  }

  it('findet überhaupt Formulare zum Prüfen', () => {
    // Ohne diese Gegenprobe wäre der Test unten auch dann grün, wenn die Suche
    // ins Leere läuft - und würde nichts mehr absichern.
    expect(checked.length).toBeGreaterThan(3);
  });

  for (const { file, missing } of checked) {
    it(`verwendet in ${file} nur angelegte Felder`, () => {
      expect(missing).toEqual([]);
    });
  }
});
