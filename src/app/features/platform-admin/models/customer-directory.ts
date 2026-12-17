import type { PlatformUser } from './platform-user.model';
import type { PartnerReport } from './partner-report';
import { subscriptionPlan } from '../../subscriptions/models/subscription-plans';

export function customerProfile(user: PlatformUser, report: PartnerReport, now: number) {
  const id = user.userId;
  const member = report.customers[id];
  const invoices = report.invoices.filter((i) => i.account_id === id);
  const first = invoices.find((i) => i.first_order);
  const code = first?.stripe_code_id
    ? report.codes.find((c) => c.stripe_code_id === first.stripe_code_id)
    : undefined;
  const partner = code?.partner_id
    ? report.partners.find((p) => p.id === code.partner_id)
    : undefined;
  const subscribed =
    !!member?.paid ||
    (!!member?.since && ['active', 'past_due', 'unpaid', 'paused'].includes(member.status));
  const beta =
    !member?.since &&
    !subscribed &&
    !!user.applicationId &&
    !user.revokedAt &&
    user.applicationStatus === 'accepted';
  const group = subscribed ? 0 : beta ? 1 : 3;
  const status =
    group === 0 && member
      ? member.status === 'past_due' || member.status === 'unpaid'
        ? 'Zahlung offen'
        : member.ends
          ? 'Läuft aus'
          : member.scheduled
            ? 'Wechsel geplant'
            : member.paid
              ? 'Aktiv'
              : 'Pausiert'
      : group === 1
        ? user.registeredAt
          ? user.betaEndedAt
            ? 'Beta beendet'
            : user.betaEndsAt && Date.parse(user.betaEndsAt) <= now
              ? 'Beta abgelaufen'
              : user.licenseStatus === 'active'
                ? 'Beta aktiv'
                : 'Beta ausstehend'
          : user.invitationExpiresAt && Date.parse(user.invitationExpiresAt) <= now
            ? 'Registrierungsfrist abgelaufen'
            : user.invitationStatus === 'failed'
              ? 'Einladung fehlgeschlagen'
              : 'Wartet auf Registrierung'
        : member?.since
          ? 'Beendet'
          : 'Ohne Abo';
  const plan = subscriptionPlan(member?.plan);
  const extras = report.gifts.filter((g) => g.account_id === id);
  const seats = (gift: boolean) =>
    member?.bookings.filter((b) => !!b.gift === gift).reduce((n, b) => n + b.quantity, 0) ?? 0;
  const bought = (member?.extras ?? 0) + seats(false);
  const free = seats(true);
  const cloudSeats = subscribed && member ? member.seats + seats(false) + free : null;
  const cloudCapacity =
    subscribed && member && typeof member.capacity === 'number' ? member.capacity : null;
  const maxCloudGift =
    cloudSeats !== null && cloudCapacity !== null
      ? Math.max(0, Math.min(cloudCapacity, 99999) - cloudSeats)
      : 99999;
  const credits = member
    ? Math.max(0, member.credit.credits - member.credit.planUsed) + member.balance
    : 0;
  const search = [user.fullName, user.email, code?.code, partner?.handle, partner?.name]
    .join(' ')
    .toLowerCase();
  return {
    user,
    initials: user.fullName
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0))
      .join('')
      .toUpperCase(),
    id,
    member,
    days: user.betaEndsAt
      ? Math.max(0, Math.ceil((Date.parse(user.betaEndsAt) - now) / 86400000))
      : 0,
    invoices: invoices.map((i) => ({
      ...i,
      code: i.stripe_code_id
        ? report.codes.find((c) => c.stripe_code_id === i.stripe_code_id)?.code
        : null,
    })),
    first,
    code,
    partner,
    group,
    status,
    plan,
    extras,
    bought,
    free,
    cloudSeats,
    cloudCapacity,
    maxCloudGift,
    credits,
    search,
    canGiveCloud: subscribed && !!member?.paid && member.status === 'active',
    monthly: (plan?.price ?? 0) + bought * 999,
    total: invoices.filter((i) => !i.refunded).reduce((n, i) => n + i.paid_cents, 0),
  };
}
export type Customer = ReturnType<typeof customerProfile>;
