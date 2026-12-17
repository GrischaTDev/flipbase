import { beforeVintedWrite } from './vinted-write-authorization.ts';
import type { Page } from 'playwright';
import { readVintedAccountIdentity } from './vinted-browser-reader.ts';
import type { VintedEditResult } from './vinted-browser-listing-edit.ts';
import { confirmVintedEdit } from './vinted-edit-confirmation.ts';

const url = 'https://www.vinted.de/settings/profile';

async function verifyProfileAccount(page: Page, accountId: string): Promise<void> {
  const identity = await readVintedAccountIdentity(page);
  if (!identity || identity.id !== accountId) throw new Error('Vinted-Konto stimmt nicht überein');
}

export async function openVintedUsernameChange(page: Page, accountId: string): Promise<void> {
  await verifyProfileAccount(page, accountId);
  const target = new URL(url + '/username_change');
  const response = await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  const landed = new URL(page.url());
  if (
    !response?.ok() ||
    landed.origin !== target.origin ||
    ![target.pathname, '/settings/profile'].includes(landed.pathname)
  )
    throw new Error('Vinted-Namensdialog nicht verfügbar');
}

export async function openVintedProfile(page: Page, accountId: string): Promise<void> {
  await verifyProfileAccount(page, accountId);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  if (
    new URL(page.url()).origin !== 'https://www.vinted.de' ||
    new URL(page.url()).pathname !== '/settings/profile'
  )
    throw new Error('Profilformular nicht verfügbar');
  await page.locator('textarea[name="about"]').waitFor({ state: 'visible', timeout: 15_000 });
}

export async function readVintedProfileAbout(page: Page, accountId: string): Promise<string> {
  await openVintedProfile(page, accountId);
  return page.locator('textarea[name="about"]').inputValue();
}

export async function updateVintedProfileAbout(
  page: Page,
  accountId: string,
  about: string,
  authorize: () => Promise<void>,
  expectedAbout?: string,
): Promise<VintedEditResult> {
  await openVintedProfile(page, accountId);
  if (
    expectedAbout !== undefined &&
    (await page.locator('textarea[name="about"]').inputValue()) !== expectedAbout
  )
    return 'conflict';
  await page.locator('textarea[name="about"]').fill(about);
  const save = page.getByRole('button', { name: 'Profil aktualisieren', exact: true });
  if (!(await save.isVisible()) || !(await save.isEnabled()))
    throw new Error('Profilspeichern nicht verfügbar');
  await authorize();
  try {
    await beforeVintedWrite(authorize);
    await save.click({ timeout: 10_000 });
  } catch {
    // Auch bei Klick-Timeout kann die Änderung bereits gesendet worden sein.
    return 'unconfirmed';
  }
  return confirmVintedEdit(
    () => readVintedProfileAbout(page, accountId),
    (saved) => saved === about,
  );
}
