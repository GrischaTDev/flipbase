import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isCiToolingPath } from './ci-tooling-paths.mjs';
import { classifyChanges } from './detect-supabase-changes.mjs';
import {
  selectAffectedTests,
  buildUnitMatrix,
  buildBrowserMatrix,
  readSelectionFiles,
} from './affected-tests.mjs';

test('Die Referenzbibliothek prüft ihre Module einmal in der regulären Matrix', () => {
  const spec = 'src/app/features/brand-labels/models/brand-label-reader.spec.ts';
  const other = 'src/app/features/brand-labels/models/size-reference.spec.ts';
  const labels = { [spec]: '', [other]: '' };
  for (const path of [
    'src/app/features/brand-labels/pages/label-library/label-library.component.html',
    'supabase/test-support/brand-label-candidate/schema.sql',
    'supabase/schemas/430_brand_labels.sql',
    'supabase/schemas/440_size_references.sql',
    'supabase/migrations/20260101000000_reference_library.sql',
    'supabase/functions/brand-label-media/index.ts',
    'scripts/run-brand-label-database-tests.test.mjs',
    '.github/workflows/brand-label-candidate.yml',
  ]) {
    const plan = selectAffectedTests([path], labels);
    assert.deepEqual(plan.units.node, [spec, other], path);
    assert.deepEqual(plan.localUnits.node, [spec, other], path);
  }
  assert.deepEqual(
    selectAffectedTests(['src/app/features/sales/sales.component.ts'], labels).units.node,
    [],
  );
});

test('Tarifänderungen wählen den Browsertest für den Vergleich und die Buchungsübersicht aus', () => {
  const file = 'src/app/features/subscriptions/models/subscription-plans.ts';
  const plan = selectAffectedTests([file], {
    [file]: 'export const plans = [];',
    'e2e/settings-layout.spec.ts': '',
    'e2e/subscription-checkout.spec.ts': '',
  });
  assert.equal(plan.full, false);
  assert.deepEqual(plan.uiBrowserFiles, ['e2e/subscription-checkout.spec.ts']);
});
const files = {
  'src/app/shared/components/product-gallery/product-gallery.component.ts': `@Component({templateUrl: './product-gallery.component.html'}) export class Gallery {}`,
  'src/app/shared/components/product-gallery/product-gallery.component.html':
    '<button>Foto</button>',
  'src/app/features/marketplaces/vinted/listings/components/vinted-listing-detail/detail.ts': `import { Gallery } from '../../../../../../shared/components/product-gallery/product-gallery.component';`,
  'src/app/features/marketplaces/vinted/listings/components/vinted-listing-detail/detail.angular.spec.ts': `import './detail';`,
  'src/app/features/purchases/purchases.ts': 'export const purchase = 1;',
  'src/app/features/purchases/purchases.spec.ts': `import './purchases';`,
  'e2e/vinted-listing-edge-cases.spec.ts': '',
  'e2e/purchase-profitability.spec.ts': '',
};

test('Verkaufsartikel kopieren wählt Verkaufs- und Editorfälle ohne fachfremde Kontenbrowser', () => {
  const service =
    'src/app/features/marketplaces/vinted/listings/services/vinted-sold-item-copy.service';
  const browserFiles = ['vinted-sales', 'vinted-listing-drafts', 'vinted-listing-edge-cases'].map(
    (name) => `e2e/${name}.spec.ts`,
  );
  const sources = {
    [service + '.ts']: 'export class Copy {}',
    [service + '.angular.spec.ts']: "import './vinted-sold-item-copy.service';",
    ...Object.fromEntries(browserFiles.map((file) => [file, 'test()'])),
  };
  const plan = selectAffectedTests([service + '.ts'], sources);
  assert.deepEqual(plan.localUnits.angular, [service + '.angular.spec.ts']);
  assert.deepEqual(plan.uiBrowserFiles, browserFiles.sort());
  assert.deepEqual(plan.browserFiles, []);
  assert.equal(plan.full, false);
  assert.equal(plan.pwa, false);
});

test('Vinted-Fotomasken-, KI- und Team-Einladungsfunktion aktivieren die verbindlichen Edge-Prüfungen', () => {
  for (const file of [
    'vinted-photo-background-mask/index.ts',
    'vinted-photo-background-mask/provider.ts',
    'vinted-photo-background-mask/index.test.ts',
    'vinted-listing-ai/index.ts',
    'vinted-listing-ai/listing-suggestion.test.ts',
    'team-invite/index.ts',
    'team-invite/index.test.ts',
  ]) {
    const path = 'supabase/functions/' + file;
    const plan = selectAffectedTests([path], { ...files, [path]: '' });
    assert.equal(plan.checks.marketplace, true);
  }
});

test('gemeinsame Controls prüfen lokal eigene Verträge und in CI alle betroffenen Verbraucher', () => {
  const button = 'src/app/shared/components/button/button.component';
  const purchase = 'src/app/features/purchases/components/purchase-form';
  const sources = {
    [button + '.ts']: 'export class Button {}',
    [button + '.angular.spec.ts']: "import './button.component';",
    [purchase + '.ts']: "import '../../../shared/components/button/button.component';",
    [purchase + '.angular.spec.ts']: "import './purchase-form';",
  };
  const plan = selectAffectedTests([button + '.ts'], sources);
  assert.deepEqual(plan.localUnits.angular, [button + '.angular.spec.ts']);
  assert.deepEqual(
    plan.units.angular,
    [purchase + '.angular.spec.ts', button + '.angular.spec.ts'].sort(),
  );
  const mixed = selectAffectedTests([button + '.ts', purchase + '.ts'], sources);
  assert.deepEqual(mixed.localUnits.angular, plan.units.angular);
});

const coreFixtures = Object.fromEntries(
  [
    'core-smoke',
    'inventory-sale',
    'purchase-tax-costs',
    'purchase-editable-draft',
    'company-documents',
    'login',
    'local-supabase',
    'vinted-kleinanzeigen-transfer',
  ].map((name) => [`e2e/${name}.spec.ts`, '']),
);

function selectedFeatureBrowserFiles(plan) {
  return [...plan.browserFiles, ...(plan.uiBrowserFiles ?? [])].sort();
}

test('Profiländerung wählt die Profilbearbeitung ohne Artikel- oder Verkaufsabläufe', () => {
  const profilePath =
    'src/app/features/marketplaces/vinted/accounts/components/vinted-profile-editor/vinted-profile-editor.component.ts';
  const plan = selectAffectedTests([profilePath], {
    ...files,
    [profilePath]: 'export class Editor {}',
    'e2e/vinted-profile.spec.ts': 'test()',
  });
  assert.equal(plan.full, false);
  assert.deepEqual(selectedFeatureBrowserFiles(plan), ['e2e/vinted-profile.spec.ts']);
});

test('Galerievorlage wählt abhängige Artikeltests statt Einkauf und PWA', () => {
  const plan = selectAffectedTests(
    ['src/app/shared/components/product-gallery/product-gallery.component.html'],
    files,
  );
  assert.equal(plan.full, false);
  assert.deepEqual(plan.units.angular, [
    'src/app/features/marketplaces/vinted/listings/components/vinted-listing-detail/detail.angular.spec.ts',
  ]);
  assert.deepEqual(plan.units.node, []);
  assert.deepEqual(selectedFeatureBrowserFiles(plan), ['e2e/vinted-listing-edge-cases.spec.ts']);
  assert.equal(plan.pwa, false);
});

test('generische Buttons erreichen PWA-Hinweis und App ohne globale Browser- oder PWA-Auswahl', () => {
  const button = 'src/app/shared/components/button/button.component';
  const notice = 'src/app/shared/components/pwa-update-notice/pwa-update-notice.component';
  const sources = {
    ...files,
    ...coreFixtures,
    [button + '.ts']: 'export class Button {}',
    [button + '.angular.spec.ts']: "import './button.component';",
    [notice + '.ts']: "import '../button/button.component';",
    [notice + '.angular.spec.ts']: "import './pwa-update-notice.component';",
    'src/app/app.ts': "import './shared/components/pwa-update-notice/pwa-update-notice.component';",
    'src/app/app.angular.spec.ts': "import './app';",
    'e2e/responsive-admin-layout.spec.ts': '',
    'e2e/settings-layout.spec.ts': '',
  };
  const plan = selectAffectedTests([button + '.ts'], sources);
  assert.equal(plan.full, false);
  assert.equal(plan.pwa, false);
  assert.deepEqual(plan.units.angular, [
    'src/app/app.angular.spec.ts',
    button + '.angular.spec.ts',
    notice + '.angular.spec.ts',
  ]);
  assert.deepEqual(plan.units.node, []);
  assert.deepEqual(plan.coreBrowserFiles, []);
  assert.deepEqual(plan.browserFiles, []);
  assert.deepEqual(plan.uiBrowserFiles, []);
  assert.deepEqual(plan.layoutBrowserFiles, [
    'e2e/responsive-admin-layout.spec.ts',
    'e2e/settings-layout.spec.ts',
  ]);
  assert.deepEqual(buildBrowserMatrix(plan), [
    { project: 'ui-layout', shard: '1/1', database: false },
  ]);
});

test('nichtvisuelle Provider über Appconfig behalten umfassende Anwendungstests und PWA', () => {
  const provider = 'src/app/core/services/application-settings.service.ts';
  const plan = selectAffectedTests([provider], {
    ...files,
    ...coreFixtures,
    [provider]: 'export class ApplicationSettings {}',
    'src/app/app.config.ts': "import './core/services/application-settings.service';",
    'e2e/responsive-admin-layout.spec.ts': '',
  });
  assert.equal(plan.full, true);
  assert.equal(plan.pwa, true);
  assert.deepEqual(plan.units.node, ['src/app/features/purchases/purchases.spec.ts']);
  assert.deepEqual(plan.units.angular, [
    'src/app/features/marketplaces/vinted/listings/components/vinted-listing-detail/detail.angular.spec.ts',
  ]);
  assert.deepEqual(plan.coreBrowserFiles, Object.keys(coreFixtures).sort());
  assert.deepEqual(plan.layoutBrowserFiles, []);
});

test('SQL-Schemaänderungen wählen keine pauschale Frontend- oder PWA-Regression', () => {
  const path = 'supabase/schemas/30_inventory.sql';
  const plan = selectAffectedTests([path], { ...files, ...coreFixtures, [path]: '' });
  assert.equal(plan.full, false);
  assert.equal(plan.pwa, false);
  assert.deepEqual(plan.units, { node: [], dom: [], angular: [] });
  assert.deepEqual(plan.coreBrowserFiles, []);
  assert.deepEqual(plan.layoutBrowserFiles, []);
  assert.deepEqual(plan.browserFiles, []);
  assert.deepEqual(plan.uiBrowserFiles, []);
  assert.deepEqual(buildBrowserMatrix(plan), []);
});

const marketplaceRoot = 'src/app/features/marketplaces/';

test('ausgelagerte Kontofunktionen wählen ihre Fachfälle bis zur Grenze des Kontospeichers', () => {
  const service = marketplaceRoot + 'vinted/accounts/services/marketplace-account';
  const storeTest = service + '.store.angular.spec.ts';
  const cases = [
    ['profile', ['vinted-profile']],
    ['selection', ['marketplace-accounts', 'vinted-account-grid', 'vinted-workspace-ui']],
    ['import-watcher', ['marketplace-accounts', 'vinted-workspace-ui']],
  ];
  for (const [part, expected] of cases) {
    const path = service + '-' + part + '.ts';
    const plan = selectAffectedTests([path], {
      ...coreFixtures,
      [path]: 'export class AccountPart {}',
      [service + '.store.ts']: `import './marketplace-account-${part}';`,
      [storeTest]: "import './marketplace-account.store';",
      [marketplaceRoot + 'vinted/messages/components/vinted-messages/vinted-messages.component.ts']:
        "import '../../../accounts/services/marketplace-account.store';",
      'e2e/marketplace-accounts.spec.ts': '',
      'e2e/vinted-account-grid.spec.ts': '',
      'e2e/vinted-inbox-experience.spec.ts': '',
      'e2e/vinted-profile.spec.ts': '',
      'e2e/vinted-workspace-ui.spec.ts': '',
    });
    assert.deepEqual(plan.units.angular, [storeTest], path);
    assert.deepEqual(plan.coreBrowserFiles, [], path);
    assert.deepEqual(
      plan.uiBrowserFiles,
      expected.map((name) => `e2e/${name}.spec.ts`),
      path,
    );
  }
});

test('Registrierungsformular und Browsersitzung erreichen Kontoanmeldung und Kontokacheln', () => {
  const component = marketplaceRoot + 'vinted/accounts/components/vinted-cloud-browser/';
  const session = marketplaceRoot + 'vinted/accounts/services/marketplace-browser-session.ts';
  const form = component + 'marketplace-registration-form.component';
  const browser = component + 'vinted-cloud-browser.component';
  const sources = {
    ...coreFixtures,
    [session]: 'export class Session {}',
    [marketplaceRoot + 'vinted/accounts/services/vinted-cloud-browser.store.ts']:
      "import './marketplace-browser-session';",
    [form + '.html']: '<form></form>',
    [form + '.ts']:
      "@Component({templateUrl: './marketplace-registration-form.component.html'}) export class Form {}",
    [browser + '.ts']:
      "import './marketplace-registration-form.component'; import '../../services/vinted-cloud-browser.store';",
    [browser + '.angular.spec.ts']: "import './vinted-cloud-browser.component';",
    [marketplaceRoot +
    'vinted/accounts/components/marketplace-accounts/marketplace-accounts.component.ts']:
      "import '../vinted-cloud-browser/vinted-cloud-browser.component';",
    [marketplaceRoot +
    'vinted/accounts/components/vinted-account-grid/vinted-account-grid.component.ts']:
      "import '../marketplace-accounts/marketplace-accounts.component';",
    'e2e/marketplace-accounts.spec.ts': '',
    'e2e/vinted-account-grid.spec.ts': '',
    'e2e/vinted-listing-drafts.spec.ts': '',
  };
  for (const path of [session, form + '.html']) {
    const plan = selectAffectedTests([path], sources);
    assert.deepEqual(plan.units.angular, [browser + '.angular.spec.ts'], path);
    assert.deepEqual(plan.coreBrowserFiles, [], path);
    assert.deepEqual(
      plan.uiBrowserFiles,
      ['e2e/marketplace-accounts.spec.ts', 'e2e/vinted-account-grid.spec.ts'],
      path,
    );
  }
});

test('Kleinanzeigen-Kategoriedaten erreichen über den Snapshot Kategorietest und Übertragungsdialog', () => {
  const snapshot = marketplaceRoot + 'kleinanzeigen/data/kleinanzeigen-category-snapshot.ts';
  const categories = marketplaceRoot + 'kleinanzeigen/models/kleinanzeigen-categories.ts';
  const categoryTest =
    marketplaceRoot + 'kleinanzeigen/models/kleinanzeigen-category-source.spec.ts';
  const dialog =
    marketplaceRoot +
    'kleinanzeigen/components/listing-transfer-dialog/listing-transfer-dialog.component';
  const modules = [snapshot, categories, categoryTest, dialog + '.ts', dialog + '.angular.spec.ts'];
  // Die Änderung liefert den JSON-Pfad. Der Importgraph benötigt nur den Quelltext der Verbraucher.
  const plan = selectAffectedTests(
    [marketplaceRoot + 'kleinanzeigen/data/kleinanzeigen-category-data.json'],
    {
      ...coreFixtures,
      ...Object.fromEntries(
        modules.map((file) => [file, readFileSync(new URL('../' + file, import.meta.url), 'utf8')]),
      ),
      'e2e/kleinanzeigen-accounts.spec.ts': '',
      'e2e/marketplace-overview.spec.ts': '',
      'e2e/vinted-profile.spec.ts': '',
    },
  );
  assert.deepEqual(plan.units.node, [categoryTest]);
  assert.deepEqual(plan.units.angular, [dialog + '.angular.spec.ts']);
  assert.deepEqual(plan.coreBrowserFiles, []);
  assert.deepEqual(plan.uiBrowserFiles, [
    'e2e/kleinanzeigen-accounts.spec.ts',
    'e2e/marketplace-overview.spec.ts',
    'e2e/vinted-kleinanzeigen-transfer.spec.ts',
  ]);
});

const pr547Paths = {
  model: marketplaceRoot + 'shared/models/marketplace-read.models.ts',
  source: marketplaceRoot + 'vinted/listings/models/vinted-listing-source.ts',
  originals: marketplaceRoot + 'vinted/photos/services/vinted-listing-original-photo.service.ts',
  operations: marketplaceRoot + 'vinted/listings/services/vinted-listing-operation.store.ts',
  api: marketplaceRoot + 'shared/services/marketplace-api.service.ts',
  store: marketplaceRoot + 'vinted/accounts/services/marketplace-account.store.ts',
  editor:
    marketplaceRoot +
    'vinted/listings/components/vinted-listing-editor/vinted-listing-editor.component.ts',
  editorTest:
    marketplaceRoot +
    'vinted/listings/components/vinted-listing-editor/vinted-listing-editor.component.angular.spec.ts',
  preview:
    marketplaceRoot +
    'vinted/listings/components/vinted-listing-editor/vinted-listing-photo-preview.component.ts',
  listings:
    marketplaceRoot + 'vinted/listings/components/vinted-listings/vinted-listings.component.ts',
  menu:
    marketplaceRoot +
    'vinted/actions/components/vinted-action-overview-menu/vinted-action-overview-menu.component.ts',
};

function relistingSelectionSources() {
  return {
    ...coreFixtures,
    [pr547Paths.model]: 'export interface MarketplaceEntry { readonly listingContent?: string; }',
    [pr547Paths.source]:
      "import type { MarketplaceEntry } from '../../../shared/models/marketplace-read.models'; export const content = (entry: MarketplaceEntry) => entry.listingContent;",
    [pr547Paths.originals]:
      "import type { MarketplaceEntry } from '../../../shared/models/marketplace-read.models'; export class OriginalPhotos {}",
    [pr547Paths.operations]:
      "import type { MarketplaceEntry } from '../../../shared/models/marketplace-read.models'; export class Operations {}",
    [pr547Paths.api]:
      "import '../../vinted/photos/services/vinted-listing-original-photo.service'; import type { MarketplaceEntry } from '../models/marketplace-read.models'; export class Api {}",
    [pr547Paths.store]:
      "import '../../../shared/services/marketplace-api.service'; export class AccountStore {}",
    [pr547Paths.editor]:
      "import '../../models/vinted-listing-source'; import '../../../photos/services/vinted-listing-original-photo.service'; import '../../services/vinted-listing-operation.store'; import './vinted-listing-photo-preview.component'; export class Editor {}",
    [pr547Paths.editorTest]: "import './vinted-listing-editor.component';",
    [pr547Paths.preview]: 'export class Preview {}',
    [pr547Paths.listings]:
      "import '../vinted-listing-editor/vinted-listing-editor.component'; @Component({templateUrl:'./vinted-listings.component.html'}) export class Listings {}",
    [pr547Paths.listings.replace(/\.ts$/u, '.html')]: '<button>Relisten</button>',
    [pr547Paths.menu]:
      "import '../../../listings/services/vinted-listing-operation.store'; @Component({templateUrl:'./vinted-action-overview-menu.component.html'}) export class Menu {}",
    [pr547Paths.menu.replace(/\.ts$/u, '.html')]: '<button>Aktionen</button>',
    [marketplaceRoot +
    'vinted/accounts/components/vinted-account-content/vinted-account-content.component.ts']:
      "import '../../../listings/components/vinted-listings/vinted-listings.component'; export class AccountContent {}",
    [marketplaceRoot + 'vinted/vinted-workspace.component.ts']:
      "import './accounts/components/vinted-account-content/vinted-account-content.component'; export class Workspace {}",
    [marketplaceRoot + 'vinted/accounts/components/vinted-profile/vinted-profile.component.ts']:
      "import '../../services/marketplace-account.store'; export class Profile {}",
    [marketplaceRoot +
    'vinted/accounts/components/vinted-profile/vinted-profile.component.angular.spec.ts']:
      "import './vinted-profile.component';",
    [marketplaceRoot + 'vinted/messages/components/vinted-messages/vinted-messages.component.ts']:
      "import '../../../accounts/services/marketplace-account.store'; export class Messages {}",
    [marketplaceRoot +
    'vinted/messages/components/vinted-messages/vinted-messages.component.angular.spec.ts']:
      "import './vinted-messages.component';",
    'e2e/vinted-listing-edge-cases.spec.ts': 'test()',
    'e2e/vinted-listing-drafts.spec.ts': 'test()',
    'e2e/vinted-workspace-ui.spec.ts': 'test()',
    'e2e/vinted-action-overview.spec.ts': 'test()',
    'e2e/vinted-profile.spec.ts': 'test()',
    'e2e/vinted-inbox-experience.spec.ts': 'test()',
    'e2e/vinted-negotiation.spec.ts': 'test()',
    'e2e/listing-studio.spec.ts': 'test()',
  };
}

test('PR 547 behält Relist-, Entwurfs- und Aktionsfälle ohne fachfremde Marktplatzbrowser', () => {
  const sources = relistingSelectionSources();
  const changed = [
    'e2e/vinted-listing-edge-cases.spec.ts',
    pr547Paths.menu.replace(/\.ts$/u, '.html'),
    pr547Paths.editorTest,
    pr547Paths.editor,
    pr547Paths.preview,
    pr547Paths.listings.replace(/\.ts$/u, '.html'),
    pr547Paths.model,
    pr547Paths.source,
    pr547Paths.operations,
    pr547Paths.originals,
  ];
  const plan = selectAffectedTests(changed, sources);
  assert.equal(plan.full, false);
  assert.deepEqual(plan.coreBrowserFiles, []);
  assert.deepEqual(selectedFeatureBrowserFiles(plan), [
    'e2e/vinted-action-overview.spec.ts',
    'e2e/vinted-listing-drafts.spec.ts',
    'e2e/vinted-workspace-ui.spec.ts',
  ]);
  assert.deepEqual(plan.changedUiBrowserFiles, ['e2e/vinted-listing-edge-cases.spec.ts']);
  assert.ok(plan.units.angular.includes(pr547Paths.editorTest));
  assert.ok(
    plan.units.angular.includes(
      marketplaceRoot +
        'vinted/accounts/components/vinted-profile/vinted-profile.component.angular.spec.ts',
    ),
  );
  assert.equal(plan.pwa, false);
});

test('reine Lesetypen behalten abhängige Anwendungstests ohne neue Browserlaufzeit', () => {
  const sources = relistingSelectionSources();
  const plan = selectAffectedTests([pr547Paths.model], sources);
  assert.ok(plan.units.angular.includes(pr547Paths.editorTest));
  assert.ok(
    plan.units.angular.includes(
      marketplaceRoot +
        'vinted/accounts/components/vinted-profile/vinted-profile.component.angular.spec.ts',
    ),
  );
  assert.deepEqual(buildBrowserMatrix(plan), []);
  assert.equal(plan.pwa, false);
  const locallyExportedType = 'type Content = string; export type { Content };';
  assert.deepEqual(
    buildBrowserMatrix(
      selectAffectedTests([pr547Paths.model], {
        ...sources,
        [pr547Paths.model]: locallyExportedType,
      }),
    ),
    [],
  );
});

test('explizite Typimporte und Typexporte erweitern nur den Unitgraph, gemischte Laufzeitimporte bleiben erhalten', () => {
  const source = marketplaceRoot + 'vinted/listings/models/vinted-listing-source';
  const profile =
    marketplaceRoot + 'vinted/accounts/components/vinted-profile/vinted-profile.component';
  for (const reference of [
    "import type { Entry } from '../../../listings/models/vinted-listing-source';",
    "import { type Entry } from '../../../listings/models/vinted-listing-source';",
    "export type { Entry } from '../../../listings/models/vinted-listing-source';",
    "export { type Entry } from '../../../listings/models/vinted-listing-source';",
    "type Entry = import('../../../listings/models/vinted-listing-source').Entry;",
  ]) {
    const plan = selectAffectedTests([source + '.ts'], {
      ...coreFixtures,
      [source + '.ts']: 'export interface Entry {} export const value = 1;',
      [profile + '.ts']: reference + ' export class Profile {}',
      [profile + '.angular.spec.ts']: "import './vinted-profile.component';",
      'e2e/vinted-listing-edge-cases.spec.ts': '',
      'e2e/vinted-profile.spec.ts': '',
    });
    assert.ok(plan.units.angular.includes(profile + '.angular.spec.ts'), reference);
    assert.deepEqual(
      selectedFeatureBrowserFiles(plan),
      ['e2e/vinted-listing-edge-cases.spec.ts'],
      reference,
    );
  }
  const runtime = selectAffectedTests([source + '.ts'], {
    [source + '.ts']: 'export interface Entry {} export const value = 1;',
    [profile + '.ts']:
      "import { type Entry, value } from '../../../listings/models/vinted-listing-source'; export class Profile {}",
    'e2e/vinted-listing-edge-cases.spec.ts': '',
    'e2e/vinted-profile.spec.ts': '',
  });
  assert.deepEqual(selectedFeatureBrowserFiles(runtime), [
    'e2e/vinted-listing-edge-cases.spec.ts',
    'e2e/vinted-profile.spec.ts',
  ]);
});

test('indirekte API-Sammler verbreitern Originalfotofehler nicht; direkte Sammler und unbekannte Laufzeit behalten den Schutzkern', () => {
  const sources = relistingSelectionSources();
  const photos = selectAffectedTests([pr547Paths.originals], sources);
  assert.deepEqual(photos.coreBrowserFiles, []);
  assert.ok(!selectedFeatureBrowserFiles(photos).includes('e2e/vinted-profile.spec.ts'));
  assert.ok(!selectedFeatureBrowserFiles(photos).includes('e2e/listing-studio.spec.ts'));
  for (const path of [
    pr547Paths.api,
    pr547Paths.store,
    marketplaceRoot + 'vinted/accounts/services/new-runtime.service.ts',
  ]) {
    const plan = selectAffectedTests([path], { ...sources, [path]: 'export const runtime = 1;' });
    assert.deepEqual(plan.coreBrowserFiles, Object.keys(coreFixtures).sort(), path);
    assert.deepEqual(selectedFeatureBrowserFiles(plan), [], path);
    assert.ok(plan.coreBrowserFiles.includes('e2e/login.spec.ts'), path);
    assert.ok(plan.coreBrowserFiles.includes('e2e/local-supabase.spec.ts'), path);
    assert.ok(plan.coreBrowserFiles.includes('e2e/vinted-kleinanzeigen-transfer.spec.ts'), path);
  }
});

test('gemischte Fachdateien behalten vollständige UI-Auswahl ohne Datenbank und ohne Duplikate', () => {
  const profile =
    'src/app/features/marketplaces/vinted/accounts/components/vinted-profile-editor/vinted-profile-editor.component.ts';
  const changedUi = 'e2e/marketplace-overview.spec.ts';
  const plan = selectAffectedTests(
    [profile, 'src/app/features/purchases/purchases.component.html', changedUi],
    {
      ...files,
      [profile]: 'export class ProfileEditor {}',
      'src/app/features/purchases/purchases.component.html': '<table />',
      'e2e/vinted-profile.spec.ts': '',
      [changedUi]: '',
    },
  );
  assert.equal(plan.full, false);
  assert.deepEqual(plan.browserFiles, ['e2e/purchase-profitability.spec.ts']);
  assert.deepEqual(plan.uiBrowserFiles, ['e2e/vinted-profile.spec.ts']);
  assert.deepEqual(plan.changedBrowserFiles, []);
  assert.deepEqual(plan.changedUiBrowserFiles, [changedUi]);
  const selected = [
    ...plan.coreBrowserFiles,
    ...plan.layoutBrowserFiles,
    ...plan.browserFiles,
    ...plan.uiBrowserFiles,
    ...plan.changedBrowserFiles,
    ...plan.changedUiBrowserFiles,
  ];
  assert.equal(new Set(selected).size, selected.length);
  assert.deepEqual([...selected].sort(), [
    changedUi,
    'e2e/purchase-profitability.spec.ts',
    'e2e/vinted-profile.spec.ts',
  ]);
  assert.deepEqual(buildBrowserMatrix(plan), [
    { project: 'chromium', shard: '1/1', database: true },
    { project: 'ui', shard: '1/1', database: false },
    { project: 'changed-ui', shard: '1/1', database: false },
  ]);
  const { result, invocations } = runBrowserGroups(plan);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    invocations.map(({ project }) => project),
    ['chromium', 'ui', 'changed-ui'],
  );
});

test('mehrere Änderungen bilden die Vereinigung der betroffenen Funktionen', () => {
  const plan = selectAffectedTests(
    [
      'src/app/features/purchases/purchases.ts',
      'src/app/shared/components/product-gallery/product-gallery.component.html',
    ],
    files,
  );
  assert.deepEqual(plan.units.node, ['src/app/features/purchases/purchases.spec.ts']);
  assert.deepEqual(selectedFeatureBrowserFiles(plan), [
    'e2e/purchase-profitability.spec.ts',
    'e2e/vinted-listing-edge-cases.spec.ts',
  ]);
});

test('gemeinsame Abhängigkeiten wählen auch fachübergreifende Nutzer aus', () => {
  const sources = {
    ...files,
    'src/app/core/models/value.ts': 'export const value = 1;',
    'src/app/features/purchases/purchases.ts': `import '../../core/models/value';`,
    'src/app/features/marketplaces/vinted/listings/components/vinted-listing-detail/detail.ts': `import '../../../../../../core/models/value';`,
  };
  const plan = selectAffectedTests(['src/app/core/models/value.ts'], sources);
  assert.equal(plan.full, false);
  assert.deepEqual(selectedFeatureBrowserFiles(plan), [
    'e2e/purchase-profitability.spec.ts',
    'e2e/vinted-listing-edge-cases.spec.ts',
  ]);
});

test('gelöschte Importe bleiben als Abhängigkeiten sichtbar', () => {
  const plan = selectAffectedTests(['src/app/features/purchases/purchases.ts'], {
    ...files,
    'src/app/features/purchases/purchases.ts': undefined,
  });
  assert.deepEqual(plan.units.node, ['src/app/features/purchases/purchases.spec.ts']);
});

test('Dokumentation und eigenständiger Worker starten keine Anwendungstests', () => {
  for (const paths of [
    ['AGENTS.md', 'docs/test-selection.md'],
    ['services/marketplace-worker/src/vinted-account-import.ts'],
  ]) {
    const plan = selectAffectedTests(paths, files);
    assert.equal(plan.full, false);
    assert.deepEqual(selectedFeatureBrowserFiles(plan), []);
    assert.deepEqual(plan.units.angular, []);
    assert.equal(plan.pwa, false);
  }
});

test('bekannte Landingpage startet ihre Vertragsprüfung ohne Anwendungs- oder Browserlauf', () => {
  for (const changed of [
    'landing/index.html',
    'scripts/landing-demo-capture.mjs',
    'scripts/landing-demo-capture-audit.mjs',
    'landing/images/product-demo/overview-desktop-light.webp',
  ]) {
    const plan = selectAffectedTests([changed], files);
    assert.equal(plan.full, false);
    assert.equal(plan.checks.landing, true);
    assert.deepEqual(selectedFeatureBrowserFiles(plan), []);
    assert.deepEqual(plan.units.node, []);
    assert.equal(plan.pwa, false);
  }
});

test('eigenständiger Push-Worker prüft ausschließlich seinen Dienst', () => {
  const plan = selectAffectedTests(['services/push-worker/src/main.ts'], files);
  assert.equal(plan.full, false);
  assert.deepEqual(plan.checks, {
    marketplace: false,
    push: true,
    landing: false,
    workflow: false,
  });
  assert.deepEqual(selectedFeatureBrowserFiles(plan), []);
  assert.deepEqual(plan.units.node, []);
  assert.equal(plan.pwa, false);
});

test('Workflowverträge folgen technischen Werkzeugänderungen statt jeder Fachkorrektur', () => {
  for (const [path, workflow] of [
    ['src/app/features/purchases/purchases.ts', false],
    ['docs/testing/lean-ci.md', false],
    ['services/marketplace-worker/src/vinted-account-import.ts', false],
    ['scripts/preflight.mjs', true],
    ['.github/workflows/ci.yml', true],
    ['deploy/apply-release-migrations.sh', true],
    ['docker/Dockerfile', true],
    ['angular.json', true],
    ['package-lock.json', true],
    ['.nvmrc', true],
  ]) {
    const plan = selectAffectedTests([path], files);
    assert.equal(plan.checks.workflow, workflow, path);
  }
});

test('bekannte CI-Werkzeuge prüfen ihre Verträge statt unveränderte Anwendungsfälle', () => {
  const toolingPaths = [
    '.github/workflows/ci.yml',
    'playwright.config.ts',
    'playwright.affected.config.ts',
    'playwright.ui.config.ts',
    'playwright.pr.config.ts',
    'playwright.browsers.config.ts',
    'scripts/deploy-script.test.mjs',
    'scripts/browser-test-selection.mjs',
    'scripts/browser-test-timings.mjs',
    'scripts/ci-tooling-paths.mjs',
    'scripts/install-test-selection-parser.mjs',
    'scripts/playwright-pr-smoke.test.mjs',
    'scripts/run-affected-tests.mjs',
    ...[
      'affected-tests',
      'ci-checks',
      'detect-supabase-changes',
      'marketplace-check-selection',
      'preflight',
      'required-checks',
      'reuse-pr-checks',
    ].flatMap((name) => [`scripts/${name}.mjs`, `scripts/${name}.test.mjs`]),
  ];
  const sources = { ...files, ...coreFixtures };
  for (const path of toolingPaths) {
    assert.equal(isCiToolingPath(path), true, path);
    const plan = selectAffectedTests([path], sources);
    assert.equal(plan.full, false, path);
    assert.deepEqual(buildUnitMatrix(plan), [], path);
    assert.deepEqual(buildBrowserMatrix(plan), [], path);
    assert.equal(plan.checks.workflow, true, path);
    assert.equal(plan.checks.marketplace, false, path);
    assert.equal(plan.checks.push, false, path);
    assert.equal(plan.pwa, false, path);
  }
  // Tatsächlicher Umfang von PR #548: Auch Dokumente verbreitern ihn nicht.
  const combined = selectAffectedTests(
    [
      '.github/workflows/ci.yml',
      'AGENTS.md',
      'docs/AI-CHANGELOG.md',
      'docs/testing/affected-test-selection.md',
      'docs/testing/test-guide.md',
      'docs/testing/lean-ci.md',
      'playwright.affected.config.ts',
      'playwright.ui.config.ts',
      'scripts/affected-tests.mjs',
      'scripts/affected-tests.test.mjs',
      'scripts/browser-test-selection.mjs',
      'scripts/ci-checks.test.mjs',
      'scripts/playwright-pr-smoke.test.mjs',
      'scripts/browser-test-timings.mjs',
      'scripts/install-test-selection-parser.mjs',
    ],
    sources,
  );
  assert.equal(combined.full, false);
  assert.deepEqual(buildUnitMatrix(combined), []);
  assert.deepEqual(buildBrowserMatrix(combined), []);
});

test('CI-Dateien verbergen weder echte Fachänderungen noch unbekannte Laufzeitpfade', () => {
  const featurePath = 'src/app/features/purchases/purchases.ts';
  const feature = selectAffectedTests([featurePath], files);
  const mixed = selectAffectedTests(['scripts/ci-checks.test.mjs', featurePath], files);
  assert.deepEqual(mixed.units, feature.units);
  assert.deepEqual(buildBrowserMatrix(mixed), buildBrowserMatrix(feature));
  for (const path of [
    'scripts/new-unregistered-runner.mjs',
    '.github/workflows/new-unregistered.yml',
    'unknown/config.json',
    'docker/Dockerfile',
    'package-lock.json',
  ]) {
    assert.equal(isCiToolingPath(path), false, path);
    const plan = selectAffectedTests(['scripts/ci-tooling-paths.mjs', path], {
      ...files,
      ...coreFixtures,
    });
    assert.equal(plan.full, true, path);
    assert.equal(plan.coreBrowserFiles.length, 8, path);
  }
});

test('Einkaufsübersicht wählt keine eigenständige Artikelanlage aus', () => {
  const plan = selectAffectedTests(['src/app/features/purchases/purchases.component.html'], {
    ...files,
    'src/app/features/purchases/purchases.component.html': '<table></table>',
    'e2e/purchase-entry.spec.ts': '',
  });
  assert.deepEqual(selectedFeatureBrowserFiles(plan), ['e2e/purchase-profitability.spec.ts']);
});

test('PWA-Änderungen wählen die Produktionsprüfung aus', () => {
  const plan = selectAffectedTests(['public/sw.js'], files);
  assert.equal(plan.pwa, true);
});

test('globale Vorbereitung behält den Kern, nur der Appstart verlangt zusätzlich PWA', () => {
  for (const [file, pwa] of [
    ['e2e/global-setup.ts', false],
    ['src/app/core/services/app-startup.service.ts', true],
  ]) {
    const plan = selectAffectedTests([file], { ...files, ...coreFixtures });
    assert.equal(plan.full, true, file);
    assert.equal(plan.pwa, pwa, file);
    assert.equal(plan.coreBrowserFiles.length, 8, file);
    assert.deepEqual(plan.layoutBrowserFiles, [], file);
  }
});

test('globale Provider und Testvorbereitung werden indirekt erkannt, Lazy-Routen bleiben begrenzt', () => {
  const sources = {
    ...files,
    'src/app/app.config.ts': `import './core/errors/app-error-handler'; import './app.routes';`,
    'src/app/core/errors/app-error-handler.ts': `import '../services/stale-chunk-recovery.service';`,
    'src/app/core/services/stale-chunk-recovery.service.ts': 'export const recover = true;',
    'src/app/app.routes.ts': `const load = () => import('./features/purchases/purchases');`,
    'e2e/global-setup.ts': `import './support/test-account';`,
    'e2e/support/test-account.ts': 'export const account = true;',
  };
  for (const path of [
    'src/app/core/errors/app-error-handler.ts',
    'src/app/core/services/stale-chunk-recovery.service.ts',
    'e2e/support/test-account.ts',
  ])
    assert.equal(selectAffectedTests([path], sources).full, true, path);
  assert.equal(
    selectAffectedTests(['src/app/features/purchases/purchases.ts'], sources).full,
    false,
  );
});

test('gemeinsame Hilfsdatei einer Produktions-PWA-Prüfung wählt PWA aus', () => {
  const plan = selectAffectedTests(['e2e/support/offline-fixture.ts'], {
    ...files,
    'e2e/support/offline-fixture.ts': 'export const ready = true;',
    'e2e/pwa-production.spec.ts': `import './support/offline-fixture';`,
  });
  assert.equal(plan.pwa, true);
});

test('unbekannte Änderungen, globale Konfiguration und fehlender Diff wählen umfassend', () => {
  for (const [paths, pwa] of [
    [null, true],
    [['package-lock.json'], true],
    [['src/app/core/guards/auth.guard.ts'], true],
    [['unknown/config.json'], false],
  ]) {
    const plan = selectAffectedTests(paths, { ...files, ...coreFixtures });
    assert.equal(plan.full, true, JSON.stringify(paths));
    assert.equal(plan.pwa, pwa, JSON.stringify(paths));
    assert.equal(plan.coreBrowserFiles.length, 8);
    assert.deepEqual(plan.layoutBrowserFiles, []);
    assert.deepEqual(plan.units.node, ['src/app/features/purchases/purchases.spec.ts']);
  }
});

test('direkt geänderte Browserfälle werden auch ohne Kernmarkierung ausgewählt', () => {
  const plan = selectAffectedTests(['e2e/purchase-profitability.spec.ts'], files);
  assert.deepEqual(plan.changedBrowserFiles, ['e2e/purchase-profitability.spec.ts']);
  assert.deepEqual(selectedFeatureBrowserFiles(plan), []);
});

test('Templates, JS-Importpfade, Reexports und zyklische Importe werden verfolgt', () => {
  const sources = {
    ...files,
    'src/app/features/purchases/purchases.ts': `export * from './bridge.js';`,
    'src/app/features/purchases/bridge.ts': `import './purchases'; export * from './amount';`,
    'src/app/features/purchases/amount.ts': 'export const amount = 2;',
  };
  const plan = selectAffectedTests(['src/app/features/purchases/amount.ts'], sources);
  assert.deepEqual(plan.units.node, ['src/app/features/purchases/purchases.spec.ts']);
});

test('fehlender Plan, leere Auswahl und fehlende Testdatei werden nie als Erfolg gemeldet', () => {
  const runner = fileURLToPath(new URL('./run-affected-tests.mjs', import.meta.url));
  for (const plan of [
    null,
    { full: false, units: { node: [] }, browserFiles: [], changedBrowserFiles: [] },
    {
      full: false,
      units: { node: ['src/missing-affected-test.spec.ts'] },
      browserFiles: [],
      changedBrowserFiles: [],
    },
  ]) {
    const result = spawnSync(process.execPath, [runner, 'unit', 'node', '1/1'], {
      encoding: 'utf8',
      env: { ...process.env, AFFECTED_TEST_PLAN: JSON.stringify(plan) },
    });
    assert.notEqual(result.status, 0, result.stdout);
  }
});

test('Marktplatzübersicht und ihre Auswahl wählen die eigenen Browserfälle', () => {
  const paths = [
    'src/app/features/marketplaces/overview/components/marketplace-overview/marketplace-overview.component.html',
    'src/app/features/marketplaces/overview/components/marketplace-listing-section/marketplace-listing-section.component.html',
    'src/app/features/marketplaces/overview/services/marketplace-overview.store.ts',
    'src/app/features/marketplaces/overview/models/marketplace-listing-selection.ts',
  ];
  for (const path of paths) {
    const plan = selectAffectedTests([path], {
      ...files,
      [path]: '',
      'e2e/marketplace-overview.spec.ts': '',
      'e2e/kleinanzeigen-accounts.spec.ts': '',
    });
    assert.equal(plan.full, false, path);
    assert.deepEqual(
      selectedFeatureBrowserFiles(plan),
      ['e2e/kleinanzeigen-accounts.spec.ts', 'e2e/marketplace-overview.spec.ts'],
      path,
    );
    assert.equal(plan.pwa, false, path);
  }
});

test('Kleinanzeigen-Konten wählen eigene Konten- und Übersichtsabläufe', () => {
  const path =
    'src/app/features/marketplaces/kleinanzeigen/services/kleinanzeigen-account.service.ts';
  const plan = selectAffectedTests([path], {
    ...files,
    [path]: '',
    'e2e/kleinanzeigen-accounts.spec.ts': '',
    'e2e/marketplace-overview.spec.ts': '',
  });
  assert.equal(plan.full, false);
  assert.deepEqual(selectedFeatureBrowserFiles(plan), [
    'e2e/kleinanzeigen-accounts.spec.ts',
    'e2e/marketplace-overview.spec.ts',
  ]);
});

test('Kleinanzeigen-Erweiterungsänderungen wählen den Transferablauf und seine Kontenprüfung', () => {
  const path = 'tools/flipbase-extension/kleinanzeigen-publication-jobs.js';
  const plan = selectAffectedTests([path], {
    ...files,
    [path]: '',
    'e2e/kleinanzeigen-accounts.spec.ts': '',
    'e2e/vinted-kleinanzeigen-transfer.spec.ts': '',
  });
  assert.deepEqual(selectedFeatureBrowserFiles(plan), [
    'e2e/kleinanzeigen-accounts.spec.ts',
    'e2e/vinted-kleinanzeigen-transfer.spec.ts',
  ]);
  assert.equal(plan.checks.marketplace, true);
});

function runBrowserGroups(
  plan,
  failProject = '',
  browserArgs = ['--list'],
  failShard = '',
  project = '',
) {
  const directory = mkdtempSync(join(tmpdir(), 'flipbase-browser-groups-'));
  try {
    const cliDirectory = join(directory, 'node_modules', '@playwright', 'test');
    mkdirSync(cliDirectory, { recursive: true });
    const logPath = join(directory, 'invocations.jsonl');
    writeFileSync(
      join(cliDirectory, 'cli.js'),
      `
      const { appendFileSync } = require('node:fs');
      const args = process.argv.slice(2);
      const project = args.find((arg) => arg.startsWith('--project='))?.slice(10);
      appendFileSync(process.env.BROWSER_GROUP_LOG, JSON.stringify({ project, args }) + '\\n');
      // Ein gemeinsamer Aufruf bildet die abgelaufene Anmeldung der zweiten Gruppe nach.
      const fail = project === process.env.BROWSER_FAIL_PROJECT && (!process.env.BROWSER_FAIL_SHARD || args.includes('--shard=' + process.env.BROWSER_FAIL_SHARD));
      process.exit(!project ? 86 : fail ? 7 : 0);
    `,
    );
    const runner = fileURLToPath(new URL('./run-affected-tests.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [runner, 'browser', ...browserArgs], {
      cwd: directory,
      encoding: 'utf8',
      env: {
        ...process.env,
        AFFECTED_TEST_PLAN: JSON.stringify(plan),
        BROWSER_GROUP_LOG: logPath,
        BROWSER_FAIL_PROJECT: failProject,
        BROWSER_FAIL_SHARD: failShard,
        AFFECTED_BROWSER_PROJECT: project,
      },
    });
    const invocations = readFileSync(logPath, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    return { result, invocations };
  } finally {
    assert.equal(dirname(directory), resolve(tmpdir()));
    assert.ok(basename(directory).startsWith('flipbase-browser-groups-'));
    rmSync(directory, { recursive: true, force: true });
  }
}

const twoBrowserGroups = {
  full: true,
  units: {},
  browserFiles: ['e2e/core-smoke.spec.ts'],
  changedBrowserFiles: ['e2e/admin-layout.spec.ts'],
};

test('jede Browsergruppe startet getrennt mit eigener Playwright-Vorbereitung', () => {
  const { result, invocations } = runBrowserGroups(twoBrowserGroups);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    invocations.map(({ project }) => project),
    ['chromium', 'changed-tests'],
  );
  assert.ok(invocations.every(({ args }) => args.includes('--list')));
  assert.ok(
    invocations.every(({ args }) => args.includes('--config=playwright.affected.config.ts')),
  );
});

test('ein fehlgeschlagener Browserlauf stoppt vor der nächsten Gruppe', () => {
  const { result, invocations } = runBrowserGroups(twoBrowserGroups, 'chromium');
  assert.equal(result.status, 7);
  assert.deepEqual(
    invocations.map(({ project }) => project),
    ['chromium'],
  );
});

test('auch die zweite Browsergruppe muss erfolgreich sein', () => {
  const { result, invocations } = runBrowserGroups(twoBrowserGroups, 'changed-tests');
  assert.equal(result.status, 7);
  assert.equal(invocations.length, 2);
});

test('auch umfassende Browserläufe führen jede kleinere Projektgruppe nur einmal aus', () => {
  const { result, invocations } = runBrowserGroups(twoBrowserGroups, '', []);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    invocations.map(({ project }) => project),
    ['chromium', 'changed-tests'],
  );
  assert.ok(invocations.every(({ args }) => !args.some((arg) => arg.startsWith('--shard='))));
});

test('gezielte Browserläufe bleiben ohne zusätzliche Teilgruppen', () => {
  const { result, invocations } = runBrowserGroups({ ...twoBrowserGroups, full: false }, '', []);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(invocations.length, 2);
  assert.ok(invocations.every(({ args }) => !args.some((arg) => arg.startsWith('--shard='))));
});

for (const project of ['chromium', 'changed-tests']) {
  test(`eine einzelne Browsergruppe ${project} wird genau einmal ausgeführt`, () => {
    const plan = {
      ...twoBrowserGroups,
      browserFiles: project === 'chromium' ? twoBrowserGroups.browserFiles : [],
      changedBrowserFiles: project === 'changed-tests' ? twoBrowserGroups.changedBrowserFiles : [],
    };
    const { result, invocations } = runBrowserGroups(plan);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      invocations.map(({ project: actual }) => actual),
      [project],
    );
  });
}

test('Finanzseiten wählen die vorhandenen Browserfälle für gemeinsame Controls', () => {
  for (const feature of ['accounting', 'analytics', 'expenses', 'fulfillment']) {
    const source = 'src/app/features/' + feature + '/' + feature + '.component.html';
    const plan = selectAffectedTests([source], {
      [source]: '<app-card />',
      'e2e/responsive-admin-layout.spec.ts': '',
    });
    assert.equal(plan.full, false);
    assert.ok(
      selectedFeatureBrowserFiles(plan).includes('e2e/responsive-admin-layout.spec.ts'),
      feature,
    );
    assert.equal(plan.pwa, false);
  }
});

test('Bankzuordnung wählt ihre Modelle, Dienste und den bestehenden Finanz-Browserfall', () => {
  const root = 'src/app/features/accounting/';
  const model = root + 'models/bank-assignment.models';
  const service = root + 'services/bank-assignment.service';
  const dialog = root + 'components/bank-assignment-dialog/bank-assignment-dialog.component';
  const bank = root + 'services/bank-reconciliation.service';
  const sources = {
    [model + '.ts']: 'export const target = 1;',
    [model + '.spec.ts']: "import './bank-assignment.models';",
    [service + '.ts']:
      "import '../models/bank-assignment.models'; import './bank-reconciliation.service';",
    [service + '.spec.ts']: "import './bank-assignment.service';",
    [dialog + '.ts']:
      "@Component({templateUrl: './bank-assignment-dialog.component.html'}) import '../../services/bank-assignment.service';",
    [dialog + '.html']: '<app-custom-select />',
    [bank + '.ts']: 'export class BankReconciliationService {}',
    [bank + '.spec.ts']: "import './bank-reconciliation.service';",
    'e2e/responsive-admin-layout.spec.ts': '',
  };
  for (const changed of [model + '.ts', service + '.ts', dialog + '.html', bank + '.ts']) {
    const plan = selectAffectedTests([changed], sources);
    assert.equal(plan.full, false, changed);
    assert.ok(
      selectedFeatureBrowserFiles(plan).includes('e2e/responsive-admin-layout.spec.ts'),
      changed,
    );
    assert.equal(plan.pwa, false, changed);
    if (changed === model + '.ts') {
      assert.ok(plan.units.node.includes(model + '.spec.ts'));
      assert.ok(plan.units.node.includes(service + '.spec.ts'));
    }
    if (changed === bank + '.ts') {
      assert.ok(plan.units.node.includes(bank + '.spec.ts'));
      assert.ok(plan.units.node.includes(service + '.spec.ts'));
    }
  }
});

test('vollständige Angular-Matrix verteilt alle Dateien auf ausreichend kleine Jobs', () => {
  for (const [count, groups] of [
    [1, 1],
    [60, 1],
    [61, 2],
    [100, 2],
    [101, 2],
    [260, 5],
    [273, 5],
  ]) {
    const plan = {
      full: true,
      units: {
        node: ['a.spec.ts'],
        dom: [],
        angular: Array.from({ length: count }, (_, i) => 'case-' + i + '.angular.spec.ts'),
      },
    };
    const matrix = buildUnitMatrix(plan);
    assert.deepEqual(matrix, [
      { suite: 'node', shard: '1/1' },
      ...Array.from({ length: groups }, (_, i) => ({
        suite: 'angular',
        shard: i + 1 + '/' + groups,
      })),
    ]);
  }
  assert.deepEqual(
    buildUnitMatrix({
      full: false,
      units: { node: [], dom: [], angular: Array(260).fill('case.angular.spec.ts') },
    }),
    Array.from({ length: 5 }, (_, index) => ({ suite: 'angular', shard: `${index + 1}/5` })),
  );
  assert.deepEqual(buildUnitMatrix({ full: true, units: { node: [], dom: [], angular: [] } }), []);
});

test('die Browsermatrix enthält jeden gewählten Bereich und jede Teilgruppe genau einmal', () => {
  for (const full of [false, true]) {
    for (const normal of [false, true]) {
      for (const changed of [false, true]) {
        const plan = {
          ...twoBrowserGroups,
          full,
          browserFiles: normal ? twoBrowserGroups.browserFiles : [],
          changedBrowserFiles: changed ? twoBrowserGroups.changedBrowserFiles : [],
        };
        const groups = 1;
        const expected = [normal ? 'chromium' : null, changed ? 'changed-tests' : null]
          .filter(Boolean)
          .flatMap((project) =>
            Array.from({ length: groups }, (_, index) => ({
              project,
              shard: String(index + 1) + '/' + String(groups),
              database: true,
            })),
          );
        assert.deepEqual(buildBrowserMatrix(plan), expected);
      }
    }
  }
});

test('direkte und indirekte Browserdateien teilen sich ohne leere oder doppelte Jobs auf', () => {
  for (const [field, project, database, limit] of [
    ['uiBrowserFiles', 'ui', false, 5],
    ['changedUiBrowserFiles', 'changed-ui', false, 5],
    ['browserFiles', 'chromium', true, 16],
    ['changedBrowserFiles', 'changed-tests', true, 16],
  ]) {
    for (const full of [false, true]) {
      for (const [count, groups] of [
        [0, 0],
        [1, 1],
        [limit, 1],
        [limit + 1, 2],
        [limit * 2, 2],
        [limit * 2 + 1, 3],
        [limit * 4 + 1, 5],
      ]) {
        const files = Array.from({ length: count }, (_, i) => 'e2e/example-' + i + '.spec.ts');
        const matrix = buildBrowserMatrix({ full, [field]: files });
        assert.deepEqual(
          matrix,
          Array.from({ length: groups }, (_, i) => ({
            project,
            shard: String(i + 1) + '/' + String(groups),
            database,
          })),
          project + ' ' + count + ' Dateien, full=' + full,
        );
        assert.equal(files.length, count);
      }
    }
  }
});

test('50 Backenddateien werden auf vier getrennte Datenbanken verteilt', () => {
  const plan = {
    ...twoBrowserGroups,
    full: true,
    browserFiles: Array.from({ length: 50 }, (_, index) => `e2e/feature-${index}.spec.ts`),
    changedBrowserFiles: [],
  };
  assert.deepEqual(
    buildBrowserMatrix(plan),
    Array.from({ length: 4 }, (_, index) => ({
      project: 'chromium',
      shard: `${index + 1}/4`,
      database: true,
    })),
  );
  const { result, invocations } = runBrowserGroups(plan, 'chromium', [], '4/4');
  assert.equal(result.status, 7);
  assert.deepEqual(
    invocations.map(({ project, args }) => ({
      project,
      shard: args.find((arg) => arg.startsWith('--shard='))?.slice(8),
      database: true,
    })),
    buildBrowserMatrix(plan),
  );
});

test('große Fachauswahlen erhalten die bestehenden Kern-, Layout- und Änderungsgruppen', () => {
  const files = (prefix) =>
    Array.from({ length: 15 }, (_, index) => `e2e/${prefix}-${index}.spec.ts`);
  for (const full of [false, true]) {
    const layout = full ? ['1/2', '2/2'] : ['1/1'];
    const plan = {
      ...twoBrowserGroups,
      full,
      coreBrowserFiles: files('core'),
      layoutBrowserFiles: files('layout'),
      browserFiles: files('feature'),
      changedBrowserFiles: files('changed'),
    };
    assert.deepEqual(buildBrowserMatrix(plan), [
      { project: 'core-smoke', shard: '1/1', database: true },
      ...layout.map((shard) => ({ project: 'layout', shard, database: true })),
      { project: 'chromium', shard: '1/1', database: true },
      { project: 'changed-tests', shard: '1/1', database: true },
    ]);
  }
});

test('ein Browsermatrixjob führt ausschließlich seine gewählte Teilgruppe aus', () => {
  for (const { project, shard } of buildBrowserMatrix(twoBrowserGroups)) {
    const { result, invocations } = runBrowserGroups(
      twoBrowserGroups,
      '',
      ['--shard=' + shard],
      '',
      project,
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(invocations.length, 1);
    assert.equal(invocations[0].project, project);
    assert.ok(invocations[0].args.includes('--shard=' + shard));
  }
});

test('die Browsermatrix reicht einen Testfehler unverändert an die Pflichtfreigabe weiter', () => {
  const { result, invocations } = runBrowserGroups(
    twoBrowserGroups,
    'changed-tests',
    ['--shard=2/3'],
    '2/3',
    'changed-tests',
  );
  assert.equal(result.status, 7);
  assert.equal(invocations.length, 1);
});

test('eine nicht gewählte Browsermatrixgruppe kann nie erfolgreich sein', () => {
  for (const project of ['missing', 'changed-tests']) {
    const runner = fileURLToPath(new URL('./run-affected-tests.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [runner, 'browser', '--list'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        AFFECTED_TEST_PLAN: JSON.stringify({ ...twoBrowserGroups, changedBrowserFiles: [] }),
        AFFECTED_BROWSER_PROJECT: project,
      },
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Nicht ausgewählte Browsergruppe/);
  }
});

test('Vinted-Verkaufsansicht wählt nur die zugehörigen Browserfälle', () => {
  const path =
    'src/app/features/marketplaces/vinted/sales/components/vinted-sales/vinted-sales.component.html';
  const plan = selectAffectedTests([path], {
    [path]: '<section>Verkäufe</section>',
    'e2e/vinted-sales.spec.ts': 'test()',
    'e2e/vinted-workspace-ui.spec.ts': 'test()',
  });
  assert.equal(plan.full, false);
  assert.deepEqual(selectedFeatureBrowserFiles(plan), ['e2e/vinted-sales.spec.ts']);
});

test('eBay-Inserate und Nachrichten wählen ihre eigene Browserabnahme statt Vinted', () => {
  for (const path of [
    'src/app/features/marketplaces/ebay/components/ebay-listing-create/ebay-listing-create.component.html',
    'src/app/features/marketplaces/ebay/services/ebay-inbox.store.ts',
  ]) {
    const plan = selectAffectedTests([path], {
      [path]: 'export const fixture = true;',
      'e2e/ebay-workspace.spec.ts': 'test()',
      'e2e/ebay-order-import.spec.ts': 'test()',
      'e2e/vinted-inbox-experience.spec.ts': 'test()',
      'e2e/vinted-listing-drafts.spec.ts': 'test()',
    });
    assert.equal(plan.full, false);
    assert.deepEqual(selectedFeatureBrowserFiles(plan), [
      'e2e/ebay-order-import.spec.ts',
      'e2e/ebay-workspace.spec.ts',
    ]);
  }
});

test('Vinted-Anbieterentwuerfe und Datenuebernahme waehlen ihre bestehenden Browserdateien', () => {
  for (const path of [
    'src/app/features/marketplaces/vinted/listings/components/vinted-provider-drafts/vinted-provider-drafts.component.ts',
    'src/app/features/marketplaces/vinted/listings/components/vinted-listing-copy-dialog/vinted-listing-copy-dialog.component.ts',
  ]) {
    const plan = selectAffectedTests([path], {
      [path]: 'export class Component {}',
      'e2e/vinted-listing-drafts.spec.ts': 'test()',
      'e2e/vinted-listing-edge-cases.spec.ts': 'test()',
      'e2e/vinted-workspace-ui.spec.ts': 'test()',
      'e2e/vinted-sales.spec.ts': 'test()',
    });
    assert.equal(plan.full, false);
    assert.deepEqual(selectedFeatureBrowserFiles(plan), [
      'e2e/vinted-listing-drafts.spec.ts',
      'e2e/vinted-listing-edge-cases.spec.ts',
      'e2e/vinted-workspace-ui.spec.ts',
    ]);
  }
});

test('Aktionsübersicht wählt ihre Browsermatrix für Anzeige und persönliche Einstellung', () => {
  const overview =
    'src/app/features/marketplaces/vinted/actions/components/vinted-action-overview/vinted-action-overview.component.ts';
  const preference = 'src/app/core/services/app-display-preferences.service.ts';
  const settings = 'src/app/features/settings/pages/app-settings/app-settings.component.ts';
  const browser = 'e2e/vinted-action-overview.spec.ts';
  const sources = {
    ...files,
    [overview]: 'export class Overview {}',
    [preference]: 'export class Preferences {}',
    [settings]: `import '../../../../core/services/app-display-preferences.service';`,
    [browser]: 'test()',
  };
  for (const changed of [overview, preference, settings]) {
    const plan = selectAffectedTests([changed], sources);
    assert.equal(plan.full, false);
    assert.ok(selectedFeatureBrowserFiles(plan).includes(browser), changed);
  }
});

test('unbekannte gemeinsame Dateien und gelöschte Browserdateien bleiben konservativ', () => {
  for (const path of [
    'src/app/shared/new-control.ts',
    'src/app/shared/components/new-control/new-control.component.ts',
    'src/app/core/new-boundary.ts',
    'e2e/removed.spec.ts',
  ]) {
    const plan = selectAffectedTests([path], { ...files, ...coreFixtures });
    assert.equal(plan.full, true, path);
    assert.equal(plan.coreBrowserFiles.length, 8, path);
    assert.deepEqual(plan.units.node, ['src/app/features/purchases/purchases.spec.ts']);
    assert.deepEqual(plan.units.angular, [
      'src/app/features/marketplaces/vinted/listings/components/vinted-listing-detail/detail.angular.spec.ts',
    ]);
    assert.deepEqual(plan.layoutBrowserFiles, [], path);
    assert.equal(plan.pwa, false, path);
  }
});

test('breite Konfiguration wählt den kleinen Kern ohne Layout und erhält geänderte Dateien', () => {
  const sources = {
    ...files,
    ...coreFixtures,
    'e2e/admin-layout.spec.ts': '',
    'e2e/pwa-mobile-layout.spec.ts': '',
  };
  const targeted = selectAffectedTests(
    ['src/app/features/purchases/purchases.component.html'],
    sources,
  );
  assert.deepEqual(targeted.coreBrowserFiles, []);
  assert.deepEqual(targeted.layoutBrowserFiles, []);
  const global = selectAffectedTests(
    ['package-lock.json', 'e2e/pwa-mobile-layout.spec.ts'],
    sources,
  );
  assert.deepEqual(global.coreBrowserFiles, Object.keys(coreFixtures).sort());
  assert.deepEqual(global.layoutBrowserFiles, []);
  assert.deepEqual(global.changedBrowserFiles, ['e2e/pwa-mobile-layout.spec.ts']);
  assert.deepEqual(
    buildBrowserMatrix(global).map(({ project }) => project),
    ['core-smoke', 'changed-tests'],
  );
});

test('Dateileser berücksichtigt unversionierte Quellen und Vorlagen, aber keine ignorierten Ausgaben', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'flipbase-selection-files-'));
  try {
    assert.equal(spawnSync('git', ['init', '--quiet', directory]).status, 0);
    for (const folder of [
      'src/app/features/purchases',
      'src/node_modules',
      'e2e',
      'supabase/functions/_shared',
    ])
      mkdirSync(join(directory, folder), { recursive: true });
    writeFileSync(join(directory, '.gitignore'), 'node_modules/\n');
    writeFileSync(join(directory, 'src/tracked.ts'), 'export const tracked = true;');
    assert.equal(spawnSync('git', ['add', 'src/tracked.ts'], { cwd: directory }).status, 0);
    const component = 'src/app/features/purchases/new-form';
    const shared = 'supabase/functions/_shared/new-form.mjs';
    writeFileSync(join(directory, shared), 'export const limit = 50;');
    writeFileSync(
      join(directory, shared.replace('.mjs', '.d.mts')),
      'export declare const limit: number;',
    );
    writeFileSync(
      join(directory, component + '.ts'),
      "import '../../../../supabase/functions/_shared/new-form.mjs'; @Component({templateUrl: './new-form.html'}) export class Form {}",
    );
    writeFileSync(join(directory, component + '.html'), '<button>Speichern</button>');
    writeFileSync(join(directory, component + '.spec.ts'), "import './new-form';");
    writeFileSync(join(directory, 'e2e/purchase-profitability.spec.ts'), '');
    writeFileSync(join(directory, 'src/node_modules/ignored.ts'), 'export const ignored = true;');
    const discovered = await readSelectionFiles(directory);
    assert.deepEqual(
      Object.keys(discovered).sort(),
      [
        'e2e/purchase-profitability.spec.ts',
        component + '.html',
        component + '.spec.ts',
        component + '.ts',
        'src/tracked.ts',
        shared,
        shared.replace('.mjs', '.d.mts'),
      ].sort(),
    );
    const plan = selectAffectedTests([component + '.html'], discovered);
    assert.equal(plan.full, false);
    assert.deepEqual(plan.units.node, [component + '.spec.ts']);
    assert.deepEqual(selectedFeatureBrowserFiles(plan), ['e2e/purchase-profitability.spec.ts']);
    const sharedPlan = selectAffectedTests([shared], discovered);
    assert.deepEqual(sharedPlan.units.node, [component + '.spec.ts']);
    assert.deepEqual(selectedFeatureBrowserFiles(sharedPlan), [
      'e2e/purchase-profitability.spec.ts',
    ]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('große umfassende Dateigruppen behalten getrennte Sitzungen ohne doppelte CI-Aufrufe', () => {
  const plan = {
    ...twoBrowserGroups,
    coreBrowserFiles: ['e2e/login.spec.ts'],
    layoutBrowserFiles: ['e2e/admin-layout.spec.ts', 'e2e/other-layout.spec.ts'],
    browserFiles: Array.from({ length: 17 }, (_, index) => 'e2e/feature-' + index + '.spec.ts'),
    changedBrowserFiles: Array.from(
      { length: 17 },
      (_, index) => 'e2e/changed-' + index + '.spec.ts',
    ),
  };
  const { result, invocations } = runBrowserGroups(plan, '', []);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    invocations.map(({ project, args }) => [
      project,
      args.find((arg) => arg.startsWith('--shard=')) ?? null,
    ]),
    [
      ['core-smoke', null],
      ['layout', '--shard=1/2'],
      ['layout', '--shard=2/2'],
      ['chromium', '--shard=1/2'],
      ['chromium', '--shard=2/2'],
      ['changed-tests', '--shard=1/2'],
      ['changed-tests', '--shard=2/2'],
    ],
  );
  const failed = runBrowserGroups(plan, 'changed-tests', [], '2/2');
  assert.equal(failed.result.status, 7);
  for (const { project, shard } of buildBrowserMatrix(plan)) {
    const ci = runBrowserGroups(plan, '', ['--shard=' + shard], '', project);
    assert.equal(ci.result.status, 0, ci.result.stderr);
    assert.equal(ci.invocations.length, 1);
    assert.equal(ci.invocations[0].project, project);
  }
});

test('unabhängige Änderungen verdecken keinen unbekannten Shared- oder Core-Pfad', () => {
  const sources = { ...files, ...coreFixtures, 'e2e/admin-layout.spec.ts': '' };
  const knownShared = 'src/app/shared/components/product-gallery/product-gallery.component.html';
  for (const orphan of ['src/app/shared/new-control.ts', 'src/app/core/new-boundary.ts']) {
    for (const unrelated of [
      'src/app/features/purchases/purchases.ts',
      'e2e/purchase-profitability.spec.ts',
      knownShared,
    ]) {
      const plan = selectAffectedTests([orphan, unrelated], sources);
      assert.equal(plan.full, true, orphan + ' + ' + unrelated);
      assert.equal(plan.pwa, false);
      assert.deepEqual(plan.layoutBrowserFiles, []);
      assert.ok(
        plan.coreBrowserFiles.length > 0 ||
          plan.browserFiles.length > 0 ||
          plan.changedBrowserFiles.length > 0,
      );
    }
  }
});

test('betroffene Fachdateien ersetzen ihre Kern-/Layoutüberschneidung vollständig', () => {
  const accounting =
    'src/app/features/accounting/components/bank-assignment-dialog/bank-assignment-dialog.component.html';
  const audit = 'src/app/features/audit/new-boundary.ts';
  const sources = {
    ...files,
    [accounting]: '<app-custom-select />',
    [audit]: 'export const boundary = true;',
    'e2e/responsive-admin-layout.spec.ts': "test('unmarked banking error', () => {});",
    'e2e/company-documents.spec.ts': "test('invoice boundary', () => {});",
  };
  for (const feature of [accounting, audit]) {
    const plan = selectAffectedTests(['package-lock.json', feature], sources);
    assert.equal(plan.full, true);
    assert.ok(selectedFeatureBrowserFiles(plan).includes('e2e/company-documents.spec.ts'));
    assert.ok(!plan.coreBrowserFiles.includes('e2e/company-documents.spec.ts'));
    const featureFiles = selectedFeatureBrowserFiles(plan);
    assert.ok(!plan.layoutBrowserFiles.some((file) => featureFiles.includes(file)));
    assert.ok(!plan.coreBrowserFiles.some((file) => featureFiles.includes(file)));
    const selected = [...plan.coreBrowserFiles, ...plan.layoutBrowserFiles, ...featureFiles];
    assert.equal(new Set(selected).size, selected.length);
    assert.equal(
      buildBrowserMatrix(plan).filter(({ project }) => project === 'chromium').length,
      1,
    );
  }
  const plan = selectAffectedTests([accounting], sources);
  assert.deepEqual(plan.coreBrowserFiles, []);
  assert.deepEqual(plan.layoutBrowserFiles, []);
});

test('freie Einkäufe und Shop-Einstellungen wählen ihren gemeinsamen Bedienablauf', () => {
  const sources = {
    'src/app/features/purchases/components/purchase-entry-form/purchase-entry-form.component.ts':
      'export class Purchases {}',
    'src/app/features/settings/pages/store-settings/store-settings.component.ts':
      'export class StoreSettings {}',
    'e2e/optional-shop.spec.ts': "test('free purchase and toggle', () => {});",
  };
  for (const path of Object.keys(sources).filter((path) => path.startsWith('src/'))) {
    const plan = selectAffectedTests([path], sources);
    assert.ok(selectedFeatureBrowserFiles(plan).includes('e2e/optional-shop.spec.ts'));
  }
});

test('Community-Chat und Emoji-Auswahl verwenden ausschließlich die lokale UI-Fixture', () => {
  const chat = 'src/app/features/community/chat/chat-message.component.html';
  const picker = 'src/app/features/community/emoji-picker.component.ts';
  const browser = 'e2e/community-support.spec.ts';
  const files = {
    [chat]: '<article />',
    [picker]: 'export class EmojiPickerComponent {}',
    [browser]: 'test.use({ storageState: { cookies: [], origins: [] } });',
  };
  for (const change of [chat, picker, browser]) {
    const plan = selectAffectedTests([change], files);
    assert.equal(plan.full, false);
    assert.deepEqual(change === browser ? plan.changedUiBrowserFiles : plan.uiBrowserFiles, [
      browser,
    ]);
    assert.deepEqual([...plan.browserFiles, ...plan.changedBrowserFiles], []);
  }
});

test('Kundenverwaltung prüft Wiederholen und Tabellenansichten mit lokalen Antworten', () => {
  const panel = 'src/app/features/platform-admin/pages/customer-panel/customer-panel.component';
  const browser = 'e2e/admin-customers.spec.ts';
  const files = {
    [panel + '.ts']: 'export class CustomerPanelComponent {}',
    [panel + '.html']: '<app-data-table />',
    [browser]: 'test.use({ storageState: { cookies: [], origins: [] } });',
  };
  const selection = selectAffectedTests([panel + '.ts'], files);
  assert.ok(selection.uiBrowserFiles.includes(browser));
  assert.ok(!selection.browserFiles.includes(browser));
  assert.deepEqual(selectAffectedTests([browser], files).changedUiBrowserFiles, [browser]);
});

test('Systemzustand wählt die datenbankfreie Vinted-Zugriffsprüfung aus', () => {
  const card =
    'src/app/features/platform-admin/components/vinted-feed-sources-card/vinted-feed-sources-card.component';
  const page = 'src/app/features/platform-admin/pages/platform-system/platform-system.component';
  const browserFile = 'e2e/platform-system-vinted-access.spec.ts';
  const sources = {
    [card + '.ts']: 'export class VintedFeedSourcesCardComponent {}',
    [card + '.angular.spec.ts']: "import './vinted-feed-sources-card.component';",
    [page + '.ts']:
      "import '../../components/vinted-feed-sources-card/vinted-feed-sources-card.component';",
    [browserFile]: 'test.use({ storageState: { cookies: [], origins: [] } });',
    'e2e/beta-registration.spec.ts': '',
    'e2e/beta-access-lifecycle.spec.ts': '',
  };
  for (const changed of [card + '.ts', page + '.ts']) {
    const plan = selectAffectedTests([changed], sources);
    assert.ok(plan.uiBrowserFiles.includes(browserFile), changed);
    assert.ok(!plan.browserFiles.includes(browserFile), changed);
  }
  const changedSpec = selectAffectedTests([browserFile], sources);
  assert.deepEqual(changedSpec.changedUiBrowserFiles, [browserFile]);
});

test('worker files outside the application list never select application tests in the real repository', async () => {
  // Sonst verlangt die CI Anwendungstests für eine reine Worker-Änderung, und die
  // Pflichtprüfung meldet einen Widerspruch zum Anwendungsumfang.
  const repository = fileURLToPath(new URL('..', import.meta.url));
  const discovered = await readSelectionFiles(repository);
  const workerOnly = Object.keys(discovered).filter(
    (file) =>
      file.startsWith('services/marketplace-worker/') && !classifyChanges([file]).application_tests,
  );
  assert.ok(workerOnly.length > 50);
  const plan = selectAffectedTests(workerOnly, discovered);
  assert.deepEqual(
    { units: buildUnitMatrix(plan), browsers: buildBrowserMatrix(plan), pwa: plan.pwa },
    { units: [], browsers: [], pwa: false },
  );
});
