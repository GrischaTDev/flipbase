import { Injectable } from '@angular/core';
import {
  TrackingCarrier,
  InboundTrackingStatus,
  InboundTrackingInfo,
} from '../../../core/models/flipbase.models';

export interface CarrierMeta {
  id: TrackingCarrier;
  name: string;
  badgeClass: string;
  borderClass: string;
  textClass: string;
  bgClass: string;
  placeholder: string;
}

export const CARRIER_METAS: Record<TrackingCarrier, CarrierMeta> = {
  dhl: {
    id: 'dhl',
    name: 'DHL Paket',
    badgeClass: 'bg-fb-brand-strong/15 text-fb-warning border-fb-brand-strong/30',
    borderClass: 'border-fb-brand-strong/40',
    textClass: 'text-fb-warning',
    bgClass: 'bg-fb-brand-strong/10',
    placeholder: 'z.B. 00340434... oder JJD00...',
  },
  dpd: {
    id: 'dpd',
    name: 'DPD',
    badgeClass: 'bg-fb-critical-strong/15 text-fb-critical border-fb-critical-strong/30',
    borderClass: 'border-fb-critical-strong/40',
    textClass: 'text-fb-critical',
    bgClass: 'bg-fb-critical-strong/10',
    placeholder: 'z.B. 01458923456789 (14 Ziffern)',
  },
  hermes: {
    id: 'hermes',
    name: 'Hermes',
    badgeClass: 'bg-fb-info-strong/15 text-fb-info border-fb-info-strong/30',
    borderClass: 'border-fb-info-strong/40',
    textClass: 'text-fb-info',
    bgClass: 'bg-fb-info-strong/10',
    placeholder: 'z.B. H100234567890123456',
  },
  ups: {
    id: 'ups',
    name: 'UPS',
    badgeClass: 'bg-fb-warning/20 text-fb-warning border-fb-warning/40',
    borderClass: 'border-fb-warning/40',
    textClass: 'text-fb-warning',
    bgClass: 'bg-fb-warning/10',
    placeholder: 'z.B. 1Z9999999999999999',
  },
  gls: {
    id: 'gls',
    name: 'GLS',
    badgeClass: 'bg-fb-info/15 text-fb-info border-fb-info-strong/30',
    borderClass: 'border-fb-info-strong/40',
    textClass: 'text-fb-info',
    bgClass: 'bg-fb-info/10',
    placeholder: 'z.B. 12345678901 (11-12 Ziffern)',
  },
  fedex: {
    id: 'fedex',
    name: 'FedEx',
    badgeClass: 'bg-fb-info-strong/15 text-fb-info border-fb-info-strong/30',
    borderClass: 'border-fb-info-strong/40',
    textClass: 'text-fb-info',
    bgClass: 'bg-fb-info-strong/10',
    placeholder: 'z.B. 123456789012 (12 Ziffern)',
  },
  deutsche_post: {
    id: 'deutsche_post',
    name: 'Deutsche Post',
    badgeClass: 'bg-fb-success-strong/15 text-fb-success border-fb-success-strong/30',
    borderClass: 'border-fb-success-strong/40',
    textClass: 'text-fb-warning',
    bgClass: 'bg-fb-success-strong/10',
    placeholder: 'z.B. RR123456789DE',
  },
  other: {
    id: 'other',
    name: 'Sonstiger Paketdienst',
    badgeClass: 'bg-fb-well text-fb-text-secondary border-fb-line',
    borderClass: 'border-fb-line',
    textClass: 'text-fb-text-muted',
    bgClass: 'bg-fb-well',
    placeholder: 'Sendungsnummer eingeben',
  },
};

export const TRACKING_STATUS_CONFIG: Record<
  InboundTrackingStatus,
  { label: string; badgeClass: string; iconName: string; step: number }
> = {
  pending: {
    label: 'Angekündigt',
    badgeClass: 'bg-fb-well text-fb-text-secondary border-fb-line',
    iconName: 'Clock',
    step: 1,
  },
  in_transit: {
    label: 'Unterwegs',
    badgeClass: 'bg-fb-info-strong/15 text-fb-info border-fb-info-strong/30',
    iconName: 'Truck',
    step: 2,
  },
  out_for_delivery: {
    label: 'In Zustellung',
    badgeClass: 'bg-fb-brand-strong/15 text-fb-warning border-fb-brand-strong/30',
    iconName: 'Package',
    step: 3,
  },
  delivered: {
    label: 'Zugestellt',
    badgeClass: 'bg-fb-success-strong/15 text-fb-success border-fb-success-strong/30',
    iconName: 'CheckCircle2',
    step: 4,
  },
  exception: {
    label: 'Verzögerung / Problem',
    badgeClass: 'bg-fb-critical-strong/15 text-fb-critical border-fb-critical-strong/30',
    iconName: 'AlertTriangle',
    step: 2,
  },
};

@Injectable({
  providedIn: 'root',
})
export class InboundTrackingService {
  readonly carrierMetas = CARRIER_METAS;
  readonly statusConfig = TRACKING_STATUS_CONFIG;

  readonly carrierOptions = [
    { value: 'dhl', label: 'DHL Paket' },
    { value: 'dpd', label: 'DPD' },
    { value: 'hermes', label: 'Hermes' },
    { value: 'ups', label: 'UPS' },
    { value: 'gls', label: 'GLS' },
    { value: 'fedex', label: 'FedEx' },
    { value: 'deutsche_post', label: 'Deutsche Post' },
    { value: 'other', label: 'Sonstige' },
  ];

  /**
   * Automatische Erkennung des Paketdienstes anhand der Sendungsnummer
   */
  autoDetectCarrier(trackingNumber: string): TrackingCarrier {
    const raw = trackingNumber.trim().replace(/[\s\-_]/g, '');
    if (!raw) return 'other';

    // 1. UPS (starts with 1Z and ~18 chars)
    if (/^1Z[0-9A-Z]{16}$/i.test(raw)) {
      return 'ups';
    }

    // 2. DPD (14 digits or starts with 01)
    if (/^(01\d{12}|05\d{12}|\d{14})$/.test(raw)) {
      return 'dpd';
    }

    // 3. Hermes (Starts with H + 19-20 chars or 11/14/20 digits)
    if (/^(H\d{15,20}|\d{11}|\d{14}|\d{20})$/i.test(raw)) {
      if (raw.length === 14 && (raw.startsWith('01') || raw.startsWith('05'))) {
        return 'dpd';
      }
      if (raw.startsWith('H') || raw.length === 11) {
        return 'hermes';
      }
    }

    // 4. DHL (10, 12, 20 digits, JJD, CY, etc.)
    if (/^(0034\d{16}|JJD\d{16,20}|CY\d{9}[A-Z]{2}|\d{10}|\d{12}|\d{20})$/i.test(raw)) {
      return 'dhl';
    }

    // 5. GLS (11-12 digits)
    if (/^\d{11,12}$/.test(raw)) {
      return 'gls';
    }

    // 6. Deutsche Post (Letter tracking / Einspeisung)
    if (/^[A-Z]{2}\d{9}[A-Z]{2}$/i.test(raw)) {
      return 'deutsche_post';
    }

    // 7. FedEx (12 digits)
    if (/^\d{12}$/.test(raw)) {
      return 'fedex';
    }

    // Fallback: If starts with JJD or 0034 -> DHL
    if (raw.toUpperCase().startsWith('JJD') || raw.startsWith('0034')) {
      return 'dhl';
    }

    return 'dhl'; // Default to DHL in Germany if ambiguous
  }

  /**
   * Generiert den 1-Click-Direktlink zur offiziellen Tracking-Webseite
   */
  getTrackingPortalUrl(carrier: TrackingCarrier, trackingNumber: string): string {
    const code = encodeURIComponent(trackingNumber.trim().replace(/\s+/g, ''));
    if (!code) return '';

    switch (carrier) {
      case 'dhl':
        return `https://www.dhl.de/de/privatkunden/pakete-empfangen/verfolgen.html?piececode=${code}`;
      case 'dpd':
        return `https://tracking.dpd.de/status/de_DE/shipment/${code}`;
      case 'hermes':
        return `https://www.myhermes.de/empfangen/sendungsverfolgung/sendungsdetails#${code}`;
      case 'ups':
        return `https://www.ups.com/track?tracknum=${code}`;
      case 'gls':
        return `https://gls-group.com/DE/de/sendungsverfolgung?match=${code}`;
      case 'fedex':
        return `https://www.fedex.com/fedextrack/?trknbr=${code}`;
      case 'deutsche_post':
        return `https://www.deutschepost.de/sendung/simpleQuery.html?locale=de_DE&form.sendungsnummer=${code}`;
      default:
        return `https://www.google.com/search?q=Sendungsverfolgung+${code}`;
    }
  }

  /**
   * Liefert aufbereitete Tracking-Details inkl. Status, Checkpoints und Portal-Link
   */
  /**
   * Stellt die Angaben zu einer Sendung zusammen.
   *
   * Wichtig: Hier wird **nichts abgefragt**. Der Status ist der Wert, den der
   * Nutzer selbst gesetzt hat, und die Adresse ist der Link auf die Seite des
   * Zustellers. Frueher hat diese Stelle zusaetzlich Stationen und eine
   * Zustellprognose erfunden - berechnet aus dem Einkaufsdatum. Das sah aus
   * wie eine echte Auskunft, und danach wurde entschieden, ob man beim
   * Verkaeufer reklamiert. Erfundene Daten sind an dieser Stelle schlimmer als
   * gar keine, deshalb sind sie raus, bis eine echte Abfrage angebunden ist.
   */
  getTrackingInfo(
    trackingNumber?: string | null,
    carrier?: TrackingCarrier | null,
    currentStatus?: InboundTrackingStatus | null,
  ): InboundTrackingInfo | null {
    if (!trackingNumber || !trackingNumber.trim()) {
      return null;
    }

    const trimmed = trackingNumber.trim();
    const effectiveCarrier = carrier || this.autoDetectCarrier(trimmed);
    const meta = CARRIER_METAS[effectiveCarrier] || CARRIER_METAS.other;
    const status: InboundTrackingStatus = currentStatus || 'in_transit';
    const statusCfg = TRACKING_STATUS_CONFIG[status];
    const trackingUrl = this.getTrackingPortalUrl(effectiveCarrier, trimmed);

    return {
      carrier: effectiveCarrier,
      carrier_name: meta.name,
      tracking_number: trimmed,
      status,
      status_label: statusCfg.label,
      tracking_url: trackingUrl,
      // Keine Stationen und keine Zustellprognose: Beides gaebe es nur aus
      // einer echten Abfrage. Die Felder bleiben im Modell, damit die spaetere
      // Anbindung sie fuellen kann, ohne dass hier etwas umgebaut wird.
      estimated_delivery: null,
      last_checkpoint: null,
      checkpoints: [],
    };
  }
}
