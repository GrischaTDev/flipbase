// Hero-OS-Vorschau, Benachrichtigungen & optionaler Viewer für echte App-Ansichten.
// Keine Anwendungs-, Backend- oder Anbieteraufrufe.
(function () {
  var isEn = document.documentElement.lang === 'en';
  var osTabs = Array.prototype.slice.call(document.querySelectorAll('[data-os-tab]'));
  var osPanels = Array.prototype.slice.call(document.querySelectorAll('[data-os-panel]'));
  var osTabList = osTabs.length ? osTabs[0].closest('[role="tablist"]') : null;

  function activateOsTab(target) {
    osTabs.forEach(function (tab) {
      var active = tab.dataset.osTab === target;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    osPanels.forEach(function (panel) {
      panel.hidden = panel.dataset.osPanel !== target;
    });
  }

  osTabs.forEach(function (tab, index) {
    tab.addEventListener('click', function () {
      activateOsTab(tab.dataset.osTab);
    });
    tab.addEventListener('keydown', function (event) {
      var horizontal =
        osTabList && window.matchMedia && window.matchMedia('(max-width: 900px)').matches;
      var nextKey = horizontal ? 'ArrowRight' : 'ArrowDown';
      var prevKey = horizontal ? 'ArrowLeft' : 'ArrowUp';
      var next = index;
      if (event.key === nextKey) next = (index + 1) % osTabs.length;
      else if (event.key === prevKey) next = (index + osTabs.length - 1) % osTabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = osTabs.length - 1;
      else return;
      event.preventDefault();
      activateOsTab(osTabs[next].dataset.osTab);
      osTabs[next].focus();
    });
  });

  // Benachrichtigungsglocke in der Hero-Vorschau
  var bellBtn = document.getElementById('os-bell-btn');
  var bellMenu = document.getElementById('os-bell-menu');
  var bellBadge = document.getElementById('os-bell-badge');
  var bellEmpty = document.getElementById('os-bell-empty');
  var bellList = document.getElementById('os-bell-list');

  function setBellOpen(open, returnFocus) {
    if (!bellBtn || !bellMenu) return;
    bellMenu.hidden = !open;
    bellBtn.setAttribute('aria-expanded', String(open));
    if (!open && returnFocus) bellBtn.focus();
  }

  function updateBellCount() {
    if (!bellList || !bellBadge) return;
    var items = Array.prototype.slice.call(bellList.querySelectorAll('[data-bell-item]'));
    var unread = items.filter(function (item) {
      return item.dataset.unread === 'true';
    }).length;
    bellBadge.textContent = String(unread);
    bellBadge.hidden = unread === 0;
    bellList.hidden = items.length === 0;
    if (bellEmpty) bellEmpty.hidden = items.length > 0;
  }

  if (bellBtn && bellMenu) {
    bellBtn.addEventListener('click', function (event) {
      event.stopPropagation();
      setBellOpen(bellMenu.hidden, false);
    });
    document.querySelectorAll('[data-bell-target]').forEach(function (entry) {
      entry.addEventListener('click', function () {
        var row = entry.closest('[data-bell-item]');
        if (row) row.dataset.unread = 'false';
        updateBellCount();
        activateOsTab(entry.dataset.bellTarget);
        setBellOpen(false, false);
      });
    });
    var readBtn = document.getElementById('os-bell-read');
    if (readBtn) {
      readBtn.addEventListener('click', function () {
        bellList.querySelectorAll('[data-bell-item]').forEach(function (item) {
          item.dataset.unread = 'false';
        });
        updateBellCount();
      });
    }
    var clearBtn = document.getElementById('os-bell-clear');
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        bellList.querySelectorAll('[data-bell-item]').forEach(function (item) {
          item.remove();
        });
        updateBellCount();
      });
    }
    document.addEventListener('click', function (event) {
      if (!bellMenu.hidden && !bellMenu.contains(event.target) && event.target !== bellBtn) {
        setBellOpen(false, false);
      }
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !bellMenu.hidden) {
        event.preventDefault();
        setBellOpen(false, true);
      }
    });
  }

  // Optionales Modal mit echten Produktaufnahmen (/images/product-demo/*.webp)
  var viewer = document.getElementById('demo-viewer-modal');
  var viewerImg = document.getElementById('demo-viewer-img');
  var viewerCaption = document.getElementById('demo-viewer-caption');
  var viewerClose = document.getElementById('demo-viewer-close');
  var viewerTabs = Array.prototype.slice.call(document.querySelectorAll('[data-viewer-page]'));
  var viewerReturnFocus = null;
  var currentViewerPage = 'overview';

  var viewerLabels = isEn
    ? {
        overview: 'Overview dashboard with live KPIs, chart, and recent sales.',
        purchases: 'Purchases with assigned receipts and seller filter.',
        sales: 'Sales across marketplaces with calculated profit.',
        marketplaces: 'Marketplace overview for Vinted, eBay, and Kleinanzeigen.',
        vinted: 'Vinted workspace with connected accounts and actions.',
        ebay: 'eBay orders and active listings linked to inventory.',
        kleinanzeigen: 'Kleinanzeigen draft import from Vinted listings.',
        expenses: 'Operating expenses with uploaded receipts.',
        accounting: 'Tax journal, bank reconciliation, and DATEV export.',
        reports: 'Monthly reports and category breakdowns.',
        feed: 'Vinted live feed with saved search filters.',
        brands: 'Brand label comparison and size reference library.',
        photos: 'Built-in photo optimizer with crop and ZIP export.',
      }
    : {
        overview: 'Übersicht mit Kennzahlen, Diagramm und letzten Verkäufen.',
        purchases: 'Einkäufe mit zugeordneten Belegen und Verkäuferfilter.',
        sales: 'Verkäufe über alle Marktplätze mit berechnetem Gewinn.',
        marketplaces: 'Marktplatzübersicht für Vinted, eBay und Kleinanzeigen.',
        vinted: 'Vinted-Bereich mit verbundenen Konten und Aktionen.',
        ebay: 'eBay-Bestellungen und aktive Angebote im Bestandsabgleich.',
        kleinanzeigen: 'Kleinanzeigen-Entwurfsübernahme aus Vinted-Inseraten.',
        expenses: 'Betriebsausgaben mit hinterlegten Belegen.',
        accounting: 'Steuerjournal, Bankabgleich und DATEV-Export.',
        reports: 'Auswertungen und Monatsvergleiche.',
        feed: 'Vinted-Live-Feed mit gespeicherten Suchfiltern.',
        brands: 'Marken-Labels vergleichen und Größen nachschlagen.',
        photos: 'Integrierter Bildoptimierer mit Zuschnitt und ZIP-Export.',
      };

  function updateViewerImage() {
    if (!viewerImg) return;
    var theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    var device =
      window.matchMedia && window.matchMedia('(max-width: 640px)').matches ? 'mobile' : 'desktop';
    viewerImg.src =
      '/images/product-demo/' + currentViewerPage + '-' + device + '-' + theme + '.webp';
    viewerImg.alt = viewerLabels[currentViewerPage] || '';
    if (viewerCaption) viewerCaption.textContent = viewerLabels[currentViewerPage] || '';
  }

  function selectViewerPage(page) {
    currentViewerPage = page;
    viewerTabs.forEach(function (tab) {
      tab.setAttribute('aria-selected', String(tab.dataset.viewerPage === page));
    });
    updateViewerImage();
  }

  function closeViewer() {
    if (!viewer || viewer.hidden) return;
    viewer.hidden = true;
    document.body.classList.remove('beta-dialog-open');
    if (viewerReturnFocus) viewerReturnFocus.focus();
  }

  document.querySelectorAll('[data-open-demo-viewer]').forEach(function (trigger) {
    trigger.addEventListener('click', function () {
      if (!viewer) return;
      viewerReturnFocus = trigger;
      selectViewerPage(trigger.dataset.openDemoViewer || 'overview');
      viewer.hidden = false;
      document.body.classList.add('beta-dialog-open');
      if (viewerClose) viewerClose.focus();
    });
  });

  viewerTabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      selectViewerPage(tab.dataset.viewerPage);
    });
  });

  if (viewerClose) viewerClose.addEventListener('click', closeViewer);
  if (viewer) {
    viewer.addEventListener('click', function (event) {
      if (event.target === viewer) closeViewer();
    });
  }
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && viewer && !viewer.hidden) {
      event.preventDefault();
      closeViewer();
    }
  });
  if ('MutationObserver' in window && viewer) {
    new MutationObserver(function () {
      if (!viewer.hidden) updateViewerImage();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }
})();
