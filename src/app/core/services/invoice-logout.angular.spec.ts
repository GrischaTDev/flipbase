import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sale } from '../models/flipbase.models';
import { AuthService } from './auth.service';
import { CompanyProfileService } from './company-profile.service';
import { InvoiceService } from './invoice.service';
import { SupabaseService } from './supabase.service';
import { WorkspaceAccessService } from './workspace-access.service';
import { WorkspaceService } from './workspace.service';

const party = { name: 'Ada', street: '', postalCode: '', city: '', country: 'DE' };

function invoiceRow(workspaceId: string, suffix: string) {
  return {
    id: `invoice-${suffix}`,
    workspace_id: workspaceId,
    invoice_number: `RE-${suffix}`,
    order_number: `ORDER-${suffix}`,
    invoice_date: '2026-12-01',
    delivery_date: '2026-12-01',
    seller: party,
    buyer: { ...party, email: `buyer-${suffix}@example.test` },
    items: [{ title: `Artikel ${suffix}`, quantity: 1, unit_price: 50, total_price: 50 }],
    subtotal: 50,
    shipping_cost: 0,
    total: 50,
    tax_mode: 'diff_25a',
    payment_status: 'paid',
    sale_id: `sale-${suffix}`,
  };
}

function emailRow(workspaceId: string, suffix: string) {
  return {
    id: `email-${suffix}`,
    workspace_id: workspaceId,
    recipient_email: `buyer-${suffix}@example.test`,
    recipient_name: 'Ada',
    subject: `Kaufbestätigung ${suffix}`,
    sent_at: '2026-12-01T10:00:00Z',
    status: 'draft',
    invoice_number: `RE-${suffix}`,
    order_number: `ORDER-${suffix}`,
  };
}

function browserStorageContent(): string {
  return [localStorage, sessionStorage]
    .flatMap((storage) =>
      Array.from({ length: storage.length }, (_, index) => {
        const key = storage.key(index) ?? '';
        return `${key}=${storage.getItem(key)}`;
      }),
    )
    .join('\n');
}

describe('Rechnungen und E-Mail-Bestätigungen nach Abmeldung und Kontowechsel', () => {
  const currentUser = signal<{ id: string } | null>(null);
  const access = signal<Record<string, unknown>[]>([]);
  let tables: Record<string, Record<string, unknown>[]>;
  let service: InvoiceService;

  /** Meldet über den echten WorkspaceService an, damit auch dessen Rücksetzen geprüft wird. */
  function signIn(userId: string, workspaceId: string): void {
    access.set([
      { workspace_id: workspaceId, access_status: 'active', archived: false, member_role: 'owner' },
    ]);
    currentUser.set({ id: userId });
    TestBed.tick();
  }

  function signOut(): void {
    currentUser.set(null);
    access.set([]);
    TestBed.tick();
  }

  async function expectLoaded(...invoiceIds: string[]): Promise<void> {
    await vi.waitFor(() => {
      TestBed.tick();
      expect(service.isLoading()).toBe(false);
      expect(service.invoices().map(({ id }) => id)).toEqual(invoiceIds);
    });
  }

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    currentUser.set(null);
    access.set([]);
    tables = {
      workspaces: [
        { id: 'workspace-a', name: 'A' },
        { id: 'workspace-b', name: 'B' },
      ],
      workspace_members: [
        { workspace_id: 'workspace-a', user_id: 'user-a', role: 'owner' },
        { workspace_id: 'workspace-b', user_id: 'user-b', role: 'owner' },
      ],
      invoices: [invoiceRow('workspace-a', 'a'), invoiceRow('workspace-b', 'b')],
      email_confirmations: [emailRow('workspace-a', 'a'), emailRow('workspace-b', 'b')],
    };
    const from = (table: string) => {
      let rows = tables[table];
      const query = {
        select: () => query,
        in: (column: string, values: unknown[]) => {
          rows = rows.filter((row) => values.includes(row[column]));
          return query;
        },
        eq: (column: string, value: unknown) => {
          rows = rows.filter((row) => row[column] === value);
          return query;
        },
        order: () => query,
        insert: () => {
          rows = [{ id: 'email-new' }];
          return query;
        },
        maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
        then: (resolve: (response: { data: unknown; error: null }) => unknown) =>
          Promise.resolve({ data: rows, error: null }).then(resolve),
      };
      return query;
    };
    const rpc = vi.fn(() => {
      const invoice = invoiceRow('workspace-a', 'new');
      return Promise.resolve({
        data: { invoice, items: invoice.items, created: true },
        error: null,
      });
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: SupabaseService, useValue: { client: { from, rpc } } },
        { provide: AuthService, useValue: { currentUser } },
        {
          provide: WorkspaceAccessService,
          useValue: {
            access,
            verifiedUserId: () => currentUser()?.id ?? null,
            refresh: vi.fn(),
            trackAccount: vi.fn(),
          },
        },
        {
          provide: CompanyProfileService,
          useValue: { profile: () => null, taxMode: () => null },
        },
      ],
    });
    TestBed.inject(WorkspaceService);
    service = TestBed.inject(InvoiceService);
    TestBed.tick();
  });

  afterEach(() => TestBed.resetTestingModule());

  it('lädt beide aus der Datenbank und hinterlässt nach der Abmeldung nichts im Browser', async () => {
    signIn('user-a', 'workspace-a');
    await expectLoaded('invoice-a');
    expect(service.sentEmails().map(({ id }) => id)).toEqual(['email-a']);

    const created = await service.generateInvoiceForSale({
      id: 'sale-new',
      workspace_id: 'workspace-a',
      sale_price: 50,
      sale_date: '2026-12-01',
      platform: 'ebay',
    } as Sale);
    expect(created.error).toBeNull();
    const prepared = await service.prepareConfirmationEmail(created.data!);
    expect(prepared.success).toBe(true);
    expect(service.invoices()).toHaveLength(2);
    expect(service.sentEmails()).toHaveLength(2);
    service.openInvoiceModal(created.data!);

    signOut();

    expect(service.invoices()).toEqual([]);
    expect(service.sentEmails()).toEqual([]);
    expect(service.selectedInvoiceForView()).toBeNull();
    expect(browserStorageContent()).not.toMatch(/invoice|RE-|email|example\.test/i);
  });

  it('zeigt nach dem Wechsel zu einem anderen Nutzer nur dessen Daten', async () => {
    signIn('user-a', 'workspace-a');
    await expectLoaded('invoice-a');

    signOut();
    signIn('user-b', 'workspace-b');

    expect(service.invoices()).toEqual([]);
    await expectLoaded('invoice-b');
    expect(service.sentEmails().map(({ id }) => id)).toEqual(['email-b']);
    expect(browserStorageContent()).not.toMatch(/invoice|RE-|email|example\.test/i);
  });

  it('leert die Anzeige auch, wenn die Sitzung ohne Abmeldung direkt ersetzt wird', async () => {
    signIn('user-a', 'workspace-a');
    await expectLoaded('invoice-a');

    signIn('user-b', 'workspace-b');

    expect(service.invoices()).toEqual([]);
    expect(service.sentEmails()).toEqual([]);
    await expectLoaded('invoice-b');
  });
});
