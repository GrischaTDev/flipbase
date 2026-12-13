import { type EvidenceMessage, type RecordKind } from '../privacy-contracts';
import { archiveYear } from '../privacy-dates';

const retentionYears: Record<RecordKind, number> = { business: 6, receipt: 8 };

/** Das Jahr bezeichnet das letzte Jahr einschließlich 31.12., nicht den Löschzeitpunkt. */
export function existingDeadline(message: EvidenceMessage) {
  return message.archiveKind && message.archiveYear
    ? message.archiveYear + retentionYears[message.archiveKind]
    : null;
}

export function evidenceChange(
  message: EvidenceMessage,
  kind: RecordKind | null,
  receiptYear: string,
  checkedImage: boolean,
  currentYear = archiveYear(),
) {
  const previous = existingDeadline(message);
  const minimum = Math.max(
    1900,
    currentYear - retentionYears.receipt,
    (previous ?? 0) - retentionYears.receipt,
  );
  const year =
    kind === 'business'
      ? archiveYear(message.createdAt)
      : /^\d{4}$/.test(receiptYear)
        ? Number(receiptYear)
        : null;
  const deadline = kind && year ? year + retentionYears[kind] : null;
  const valid =
    !!kind &&
    !!year &&
    year >= 1900 &&
    year <= currentYear &&
    !!deadline &&
    deadline >= currentYear &&
    (!message.archived ||
      (!!previous &&
        deadline >= previous &&
        !(message.archiveKind === 'receipt' && kind === 'business')));
  const includeImage = checkedImage && !!message.imageId && !message.archivedImage;
  const changed =
    !message.archived ||
    kind !== message.archiveKind ||
    year !== message.archiveYear ||
    includeImage;
  return {
    minimum,
    currentYear,
    deadline: valid ? deadline : null,
    change: valid && changed && kind && year ? { kind, year, includeImage } : null,
  };
}
