import {
  parseTemplate,
  TmplAstRecursiveVisitor,
  TmplAstSwitchBlock,
  tmplAstVisitAll,
} from '@angular/compiler';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const nativeSelectPattern = /<select\b/giu;
const localStatusPillPattern =
  /<span\b[^>]*class\s*=\s*"[^"]*(?:rounded-full|rounded-lg|rounded-md)[^"]*px-[^"]*(?:bg-(?:amber|blue|emerald|rose)-|text-(?:amber|blue|emerald|rose)-)[^"]*"[^>]*>/giu;
const blackPrimaryVariantPattern =
  /<app-button\b[^>]*\bvariant\s*=\s*["']primary-dark["'][^>]*>/giu;
const directTableColumnMenuPattern = /<app-table-column-menu\b/giu;
const legacyTableToolbarPattern = /<app-table-toolbar\b/giu;
const nativeTableSearchPattern = /<input\b[^>]*\btype\s*=\s*["']search["'][^>]*>/giu;
const purchaseWorkspacePath =
  /\/purchases\/(?:components|pages)\/(?:purchase-entry-form|purchase-line-editor|purchase-cost-editor|purchase-cost-summary|purchase-cost-overview-dialog|purchase-create|purchase-detail)\//u;
const nativeWorkspaceControlPattern = /<(?:button|input|textarea)\b[^>]*>/giu;
const strictSharedFormPath = /^src\/app\/features\/(?:expenses|settings)\//u;
const nativeFormControlPattern = /<(?:input|textarea)\b[^>]*>/giu;
const nativeFormControlTypes = new Set([
  'text',
  'email',
  'password',
  'url',
  'tel',
  'number',
  'date',
  'time',
  'datetime-local',
  'search',
]);

const legacyNativeFormControlPaths = new Set();

const legacyCustomModalPaths = new Set();

/**
 * Freigegebene Arten eigener Knöpfe. Alles andere läuft über `app-button`
 * oder `app-segmented-choice`; jede Ausnahme nennt ihre Art am Element.
 */
const approvedButtonExceptions = new Set([
  'backdrop', // Klickfläche hinter einer Schublade, schließt sie
  'card-action', // ganze Karte oder Kachel ist die Aktion
  'disclosure', // Kopfzeile, die einen Bereich auf- und zuklappt
  'filter-chip', // Mehrfachauswahl- oder Statuschip
  'info-trigger', // öffnet erklärende Details in der Preiskarte
  'inline-link', // Aktion im Fließtext
  'media-control', // Steuerung auf Bild- oder Browserflächen
  'media-thumbnail', // anklickbares Vorschaubild
  'menu-item', // Eintrag in Kopfzeilenmenüs
  'navigation', // Navigationseintrag in Leiste, Kopfzeile oder unterer Leiste
]);

const approvedTableExceptions = new Map([
  // Tageswerte als Textalternative zum Diagramm.
  [
    'src/app/features/marketplaces/components/ebay-traffic-overview/ebay-traffic-overview.component.html',
    new Set(['static-table']),
  ],
  // Positionseditor im Verkaufsformular, keine verwaltete Datensatzliste.
  [
    'src/app/features/sales/components/sale-create-modal/sale-create-modal.component.html',
    new Set(['embedded-table']),
  ],
  [
    'src/app/features/purchases/pages/purchase-print/purchase-print.component.html',
    new Set(['static-table']),
  ],
  [
    'src/app/features/purchases/components/purchase-line-editor/purchase-line-editor.component.html',
    new Set(['embedded-table']),
  ],
  [
    'src/app/features/purchases/components/purchase-detail-table/purchase-detail-table.component.html',
    new Set(['static-table']),
  ],
  ['src/app/features/accounting/accounting.component.html', new Set(['static-table'])],
  ['src/app/features/analytics/analytics.component.html', new Set(['static-table'])],
  ['src/app/features/fulfillment/fulfillment.component.html', new Set(['static-table'])],
  ['src/app/features/dashboard/dashboard.component.html', new Set(['static-table'])],
  ['src/app/features/catalog/catalog.component.html', new Set(['static-table'])],
  [
    // Textalternative des Diagramms: feste Wertetabelle ohne Suche, Sortierung oder Spaltenwahl.
    'src/app/features/marketplaces/components/vinted-statistics/vinted-reach-chart.component.html',
    new Set(['static-table']),
  ],
  // Textalternative des Umsatzdiagramms.
  [
    'src/app/shared/components/revenue-chart/revenue-chart.component.html',
    new Set(['static-table']),
  ],
  // Positionstabelle des Rechnungsbelegs (DIN-A4-Papieransicht).
  [
    'src/app/features/sales/components/invoice-modal/invoice-modal.component.html',
    new Set(['static-table']),
  ],
]);

function lineAt(source, offset) {
  return source.slice(0, offset).split(/\r?\n/u).length;
}

function attributeValue(node, name) {
  const attribute = [...(node.attributes ?? []), ...(node.templateAttrs ?? [])].find(
    (candidate) => candidate.name === name,
  );
  return attribute?.value ?? null;
}

// Angular kennt die Verzweigungen der Vorlage, auch gemeinsam genutzte @case-Blöcke.
// Für die Tabellenprüfung zählt nur die tatsächliche Verschachtelung der Elemente.
class TemplateElementVisitor extends TmplAstRecursiveVisitor {
  elements = [];
  ancestors = [];

  visitElement(node) {
    this.elements.push({ node, ancestors: [...this.ancestors] });
    this.ancestors.push(node);
    super.visitElement(node);
    this.ancestors.pop();
  }
}

function templateElements(source, path) {
  const parsed = parseTemplate(source, path, { preserveWhitespaces: false });
  if (parsed.errors?.length) {
    throw new Error(parsed.errors.map((error) => error.toString()).join('\n'));
  }
  const visitor = new TemplateElementVisitor();
  tmplAstVisitAll(visitor, parsed.nodes);
  return visitor.elements;
}

// Ein @switch im Textslot kann je nach Fall ein anderes Icon oder eine andere Aktion zeigen.
function buttonContent(children) {
  let text = '';
  let projectedIcon = false;
  let destructiveLabel = false;
  for (const child of children) {
    if (child instanceof TmplAstSwitchBlock) {
      for (const group of child.groups) {
        const branch = buttonContent(group.children);
        projectedIcon ||= branch.projectedIcon;
        destructiveLabel ||= branch.destructiveLabel;
      }
    } else if (
      String(child.name).endsWith(':svg') &&
      child.inputs?.some((input) => input.name === 'lucideIcon')
    ) {
      projectedIcon = true;
    } else if (typeof child.value === 'string') {
      text += child.value;
    }
  }
  const label = text.trim();
  return {
    projectedIcon,
    destructiveLabel: label ? /^(?:Entfernen|Löschen)$/u.test(label) : destructiveLabel,
  };
}

export function findAdminSharedUiViolations(path, source) {
  const violations = [];
  const normalizedPath = path.replaceAll('\\', '/');
  const elements = templateElements(source, path);
  const tables = elements.filter(({ node }) => node.name === 'table');

  const sharedControls = new Set([
    'app-button',
    'app-text-field',
    'app-number-input',
    'app-custom-select',
    'app-custom-search-input',
    'app-brand-picker',
    'app-category-picker',
    'app-attribute-picker',
    'app-form-field',
  ]);
  for (const { node } of elements) {
    if (
      ['button', 'a', 'label'].includes(node.name) &&
      /\blinear-btn-(?:primary|secondary)\b/u.test(attributeValue(node, 'class') || '')
    ) {
      violations.push({ rule: 'native-styled-action', line: node.sourceSpan.start.line + 1 });
    }
    if (!sharedControls.has(node.name)) continue;
    const classes = attributeValue(node, 'class') || '';
    if (
      /\[&[^\]]*\]:|(?:^|\s)!(?:h-|min-h-|rounded-|bg-|text-|border-|p[xytrbl]?-)/u.test(classes)
    ) {
      violations.push({ rule: 'shared-control-override', line: node.sourceSpan.start.line + 1 });
    }
  }

  for (const { node } of elements) {
    // Die Einkaufsmaske verbietet eigene Knöpfe bereits ganz (native-workspace-control).
    if (node.name !== 'button' || purchaseWorkspacePath.test(normalizedPath)) continue;
    const exception = attributeValue(node, 'data-shared-ui-exception');
    if (exception === null) {
      violations.push({ rule: 'unmarked-native-button', line: node.sourceSpan.start.line + 1 });
    } else if (!approvedButtonExceptions.has(exception)) {
      violations.push({
        rule: 'unapproved-button-exception',
        line: node.sourceSpan.start.line + 1,
      });
    }
  }

  for (const { node } of elements) {
    if (node.name !== 'app-button') continue;
    const { projectedIcon, destructiveLabel } = buttonContent(node.children);
    if (projectedIcon) {
      violations.push({ rule: 'projected-button-icon', line: node.sourceSpan.start.line + 1 });
    }
    const hasIcon = (node.inputs ?? []).some((input) => input.name === 'icon');
    if (destructiveLabel && !hasIcon) {
      violations.push({
        rule: 'text-only-destructive-action',
        line: node.sourceSpan.start.line + 1,
      });
    }
  }

  for (const match of source.matchAll(nativeSelectPattern)) {
    violations.push({ rule: 'native-select', line: lineAt(source, match.index) });
  }
  for (const match of source.matchAll(localStatusPillPattern)) {
    violations.push({ rule: 'local-status-pill', line: lineAt(source, match.index) });
  }
  for (const match of source.matchAll(blackPrimaryVariantPattern)) {
    violations.push({ rule: 'black-primary-variant', line: lineAt(source, match.index) });
  }
  for (const match of source.matchAll(directTableColumnMenuPattern)) {
    violations.push({ rule: 'direct-table-column-menu', line: lineAt(source, match.index) });
  }
  for (const match of source.matchAll(legacyTableToolbarPattern)) {
    violations.push({ rule: 'legacy-table-toolbar', line: lineAt(source, match.index) });
  }

  if (strictSharedFormPath.test(normalizedPath)) {
    for (const match of source.matchAll(nativeFormControlPattern)) {
      const tag = match[0];
      const hiddenFileTransport =
        /\btype=["']file["']/u.test(tag) &&
        /\bclass=["'][^"']*\b(?:hidden|sr-only)\b/u.test(tag) &&
        /\bdata-shared-ui-exception=["']native-file-picker["']/u.test(tag);
      if (!hiddenFileTransport) {
        violations.push({ rule: 'native-form-control', line: lineAt(source, match.index) });
      }
    }
  } else if (
    !purchaseWorkspacePath.test(normalizedPath) &&
    !legacyNativeFormControlPaths.has(normalizedPath)
  ) {
    for (const { node } of elements) {
      const isTextarea = node.name === 'textarea';
      const inputType = node.name === 'input' ? attributeValue(node, 'type') || 'text' : null;
      const isStandardInput = inputType !== null && nativeFormControlTypes.has(inputType);
      const tableSearchHandledSeparately = inputType === 'search' && tables.length > 0;
      if ((isTextarea || isStandardInput) && !tableSearchHandledSeparately) {
        violations.push({ rule: 'native-form-control', line: node.sourceSpan.start.line + 1 });
      }
    }
  }

  if (
    source.includes('appModalDialog') &&
    !source.includes('<app-modal-shell') &&
    !legacyCustomModalPaths.has(normalizedPath)
  ) {
    violations.push({
      rule: 'custom-modal-shell',
      line: lineAt(source, source.indexOf('appModalDialog')),
    });
  }

  if (tables.length > 0) {
    for (const match of source.matchAll(nativeTableSearchPattern)) {
      violations.push({ rule: 'native-table-search', line: lineAt(source, match.index) });
    }

    for (const { node, ancestors } of tables) {
      const line = node.sourceSpan.start.line + 1;
      const exception = attributeValue(node, 'data-shared-ui-exception');
      if (exception !== null) {
        if (!approvedTableExceptions.get(path)?.has(exception)) {
          violations.push({ rule: 'unapproved-table-exception', line });
        }
        continue;
      }

      const dataTableIndex = ancestors.findIndex((ancestor) => ancestor.name === 'app-data-table');
      const inContentSlot = ancestors
        .slice(dataTableIndex + 1)
        .some((ancestor) => attributeValue(ancestor, 'table-content') !== null);
      if (dataTableIndex < 0) {
        violations.push({ rule: 'managed-table-without-data-table', line });
      } else if (!inContentSlot) {
        violations.push({ rule: 'table-outside-content-slot', line });
      }
    }
  }

  if (purchaseWorkspacePath.test(normalizedPath)) {
    for (const match of source.matchAll(nativeWorkspaceControlPattern)) {
      const tag = match[0];
      const hiddenFileTransport =
        /\btype=["']file["']/u.test(tag) &&
        /\bclass=["'][^"']*\b(?:hidden|sr-only)\b/u.test(tag) &&
        /\bdata-shared-ui-exception=["']native-file-picker["']/u.test(tag);
      if (!hiddenFileTransport) {
        violations.push({ rule: 'native-workspace-control', line: lineAt(source, match.index) });
      }
    }
  }

  return violations.sort(
    (left, right) => left.line - right.line || left.rule.localeCompare(right.rule),
  );
}

export function findAdminSharedStyleViolations(path, source) {
  const normalizedPath = path.replaceAll('\\', '/');
  const feature = normalizedPath.startsWith('src/app/features/');
  const dialogs = normalizedPath === 'src/styles/flipbase-dialogs.css';
  if (!feature && !dialogs) return [];
  const violations = [];
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//gu, (comment) =>
    comment.replace(/[^\n]/gu, ' '),
  );
  for (const match of withoutComments.matchAll(/([^{}]+)\{/gu)) {
    const selector = match[1];
    if (
      (dialogs && /\blabel\b/u.test(selector)) ||
      (feature &&
        /app-(?:button|text-field|number-input|custom-select|custom-search-input|brand-picker|category-picker|attribute-picker|form-field)\b|\.linear-input\b|\.fb-button\b/u.test(
          selector,
        ))
    ) {
      const firstCharacter = selector.search(/\S/u);
      violations.push({
        rule: 'shared-control-css-override',
        line: lineAt(source, match.index + Math.max(firstCharacter, 0)),
      });
    }
  }
  return violations;
}

async function collectHtmlFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      const path = resolve(directory, entry.name);
      return entry.isDirectory() ? collectHtmlFiles(path) : [path];
    }),
  );
  return files.flat().filter((path) => /\.(?:html|css|scss)$/u.test(path));
}

export async function checkAdminSharedUi(root = process.cwd()) {
  const featuresRoot = resolve(root, 'src/app/features');
  const files = (await collectHtmlFiles(featuresRoot)).filter(
    (path) => !relative(featuresRoot, path).replaceAll('\\', '/').startsWith('store/'),
  );
  const layoutFiles = await collectHtmlFiles(resolve(root, 'src/app/layout')).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  files.push(...layoutFiles.filter((file) => file.endsWith('.html')));
  const sharedRoot = resolve(root, 'src/app/shared/components');
  const sharedFiles = await collectHtmlFiles(sharedRoot).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  files.push(...sharedFiles.filter((file) => file.endsWith('.html')));
  const dialogsPath = resolve(root, 'src/styles/flipbase-dialogs.css');
  const dialogsExist = await readFile(dialogsPath, 'utf8').then(
    () => true,
    (error) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    },
  );
  if (dialogsExist) files.push(dialogsPath);
  const violations = [];

  for (const path of files) {
    const source = await readFile(path, 'utf8');
    const relativePath = relative(root, path).replaceAll('\\', '/');
    const findings = path.endsWith('.html')
      ? findAdminSharedUiViolations(relativePath, source)
      : findAdminSharedStyleViolations(relativePath, source);
    const shared = relativePath.startsWith('src/app/shared/');
    const compositeForm = /\/barcode-scanner\//u.test(relativePath);
    for (const violation of findings) {
      if (
        shared &&
        ![
          'native-styled-action',
          'shared-control-override',
          'projected-button-icon',
          'managed-table-without-data-table',
          'unapproved-table-exception',
        ].includes(violation.rule) &&
        !(compositeForm && violation.rule === 'native-form-control')
      )
        continue;
      violations.push(`${relativePath}:${violation.line} ${violation.rule}`);
    }
  }

  if (violations.length > 0) {
    throw new Error(`Abweichungen von Shared-UI-Komponenten:\n${violations.join('\n')}`);
  }

  return { files: files.length, findings: 0 };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await checkAdminSharedUi(dirname(dirname(fileURLToPath(import.meta.url))));
  console.log(JSON.stringify(result));
}
