import { Injector } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import type { PreparePage } from '../../layout/page-preload.service';
import {
  PreparedReadService,
  whileOperatorConfirmed,
} from '../../core/services/prepared-read.service';
import { openingQueryParams } from '../../core/utils/opening-query-params';
import { PrivacyRequestService, privacyReadKey } from './privacy-request.service';

/** Bereitet die erste Seite der Liste vor. Der Dienst prüft dabei dieselben Rechte wie die Seite. */
export function preloadPrivacyRequests(admin: boolean): PreparePage {
  return async (parent, { params, isCurrent }) => {
    const usable = admin ? whileOperatorConfirmed(parent, isCurrent) : isCurrent;
    const api = Injector.create({
      parent,
      providers: [
        { provide: PrivacyRequestService },
        { provide: ActivatedRoute, useValue: { snapshot: { data: { admin } } } },
      ],
    }).get(PrivacyRequestService);
    const prepare = (key: string, read: () => Promise<unknown>) =>
      Promise.allSettled([parent.get(PreparedReadService).prepare(key, read, usable)]);
    switch (admin && params['section']) {
      case 'evidence':
        // Mit verknüpfter Anfrage liest die Seite zuerst den Fall, und das wird protokolliert.
        if (!openingQueryParams(parent).has('request'))
          await prepare(privacyReadKey('tickets'), () => api.request('tickets', { offset: 0 }));
        return;
      case 'archives':
        await prepare(privacyReadKey('archives'), () => api.request('archives', { offset: 0 }));
        return;
      case 'holds':
        await prepare(privacyReadKey('holds'), () => api.request('holds', { offset: 0 }));
        return;
      case 'monitor':
        await prepare(privacyReadKey('monitor'), () => api.request('monitor', {}));
        return;
      default:
        await prepare(privacyReadKey('list', admin), () =>
          api.request('list', { admin, closed: false, offset: 0 }),
        );
    }
  };
}
