// @ts-check
const eslint = require('@eslint/js');
const tseslint = require('typescript-eslint');
const angular = require('angular-eslint');

module.exports = tseslint.config(
  {
    // Erzeugte und fremde Verzeichnisse pruefen wir nicht.
    ignores: [
      'dist/**',
      'test-results/**',
      'playwright-report/**',
      'services/marketplace-worker/dist/**',
      'services/push-worker/dist/**',
      'coverage/**',
      'coverage-critical/**',
      '.angular/**',
      'node_modules/**',
      'supabase/**',
      // Arbeitsordner anderer Zweige. ESLint liest die .gitignore nicht von
      // allein, lief also in fremde, halbfertige Staende hinein und liess
      // `npm run verify` an Code scheitern, an dem gerade jemand anders
      // arbeitet - fuer den Ausfuehrenden nicht als solcher erkennbar.
      '.worktrees/**',
      // Arbeitsnotizen aus lokalen Planungszweigen enthalten generierte
      // Supabase-Typen und gehoeren nicht zum Anwendungscode.
      '.superpowers/**',
      // Erzeugt durch `supabase gen types` - Aenderungen hier waeren beim
      // naechsten Erzeugen wieder weg.
      'src/app/core/models/supabase.types.ts',
    ],
  },
  {
    files: ['**/*.ts'],
    extends: [
      eslint.configs.recommended,
      ...tseslint.configs.recommended,
      ...tseslint.configs.stylistic,
      ...angular.configs.tsRecommended,
    ],
    processor: angular.processInlineTemplates,
    rules: {
      // Leere catch-Bloecke sind im Projekt bewusst gesetzt und jeweils
      // kommentiert (z. B. blockierter Speicherzugriff). Sonstige leere
      // Bloecke bleiben ein Fehler.
      'no-empty': ['error', { allowEmptyCatch: true }],
      // `any` ist ein echter Mangel, aber 51 Stellen gehoeren zur Umstellung
      // auf den Strict Mode (Plan 8.11). Bis dahin sichtbar, aber nicht
      // blockierend.
      '@typescript-eslint/no-explicit-any': 'warn',
      // Projektkonvention: Selektoren mit Praefix "app", Komponenten in
      // Bindestrichschreibweise, Direktiven in Binnenmajuskel.
      '@angular-eslint/component-selector': [
        'error',
        { type: 'element', prefix: 'app', style: 'kebab-case' },
      ],
      '@angular-eslint/directive-selector': [
        'error',
        { type: 'attribute', prefix: 'app', style: 'camelCase' },
      ],
      // Verbindliche Angular-Regeln aus AGENTS.md: `host` statt
      // @HostBinding/@HostListener und `output()` statt @Output().
      '@angular-eslint/prefer-host-metadata-property': 'error',
      '@angular-eslint/prefer-output-emitter-ref': 'error',
      '@angular-eslint/prefer-output-readonly': 'error',
      '@angular-eslint/computed-must-return': 'error',
      // Ausgaben laufen ueber den LoggerService, damit sie an einer Stelle
      // umgelenkt werden koennen. Ausnahmen unten fuer den Dienst selbst und
      // den Programmstart, der vor der Abhaengigkeitsverwaltung liegt.
      'no-console': 'error',
      // Nicht genutzte Variablen sind ein Fehler - fuehrende Unterstriche
      // gelten als bewusst ungenutzt.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          // Das Muster `const { a, b, ...rest } = obj` trennt Felder bewusst
          // ab. Die abgetrennten Namen sind dabei nie in Gebrauch - das ist
          // der Zweck, kein Versehen.
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  {
    // Der Logger schreibt selbst auf die Konsole, und main.ts laeuft vor dem
    // Aufbau der Abhaengigkeitsverwaltung - dort gibt es noch keinen Dienst.
    files: ['src/app/core/services/logger.service.ts', 'src/main.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['**/*.html'],
    // Die Marketing-Seite und E-Mail-Vorlagen sind keine Angular Templates, sondern
    // Go-Templates mit {{ }} Syntax. Der Angular Parser kann diese nicht lesen.
    ignores: ['landing/index.html', '**/templates/*.html'],
    extends: [...angular.configs.templateRecommended, ...angular.configs.templateAccessibility],
    rules: {
      // `class`- und `style`-Bindings statt ngClass/ngStyle (AGENTS.md).
      '@angular-eslint/template/prefer-class-binding': 'error',
      '@angular-eslint/template/prefer-style-binding': 'error',
      // Mehrere Klassen in einem Schluessel verwirft Angular sonst still.
      '@angular-eslint/template/no-multi-token-class-key': 'error',
    },
  },
);
