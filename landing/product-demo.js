// Steuert die Hero-Vorschau mit den echten Flipbase-Produktaufnahmen (/images/product-demo/*.webp).
// Spiegelt die aktuelle Workspace-Navigation (Rail + Seitenmenü) und reagiert auf Hell/Dunkel und Mobil.
(function () {
  var isEn = document.documentElement.lang === 'en';
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[data-showcase-page]'));
  var railButtons = Array.prototype.slice.call(document.querySelectorAll('[data-showcase-rail]'));
  var screen = document.getElementById('app-showcase-img');
  var tabList = tabs.length ? tabs[0].closest('[role="tablist"]') : null;
  if (!tabs.length || !screen) return;

  var labels = isEn
    ? {
        overview: 'Flipbase Overview with revenue, profit, margin, and full-year chart.',
        purchases: 'Purchases view with recorded orders and suppliers.',
        sales: 'Sales view across marketplaces with calculated profit.',
        vinted: 'Vinted workspace with connected accounts and listings.',
        feed: 'Vinted feed showing newly published offers side by side.',
        ebay: 'eBay orders and active listings linked to Flipbase.',
        kleinanzeigen: 'Kleinanzeigen draft import from your own Vinted listings.',
      }
    : {
        overview: 'Flipbase Übersicht mit Umsatz, Gewinn, Marge und Jahresverlauf.',
        purchases: 'Einkäufe mit erfassten Bestellungen und Lieferanten.',
        sales: 'Verkäufe über alle Marktplätze mit berechnetem Gewinn.',
        vinted: 'Vinted-Bereich mit verbundenen Konten und Inseraten.',
        feed: 'Vinted-Feed mit neu eingestellten Angeboten nebeneinander.',
        ebay: 'eBay-Bestellungen und aktive Angebote in Flipbase.',
        kleinanzeigen: 'Kleinanzeigen-Entwürfe aus eigenen Vinted-Inseraten.',
      };

  function railForPage(page) {
    if (page === 'vinted' || page === 'feed') return 'vinted';
    if (page === 'ebay') return 'ebay';
    if (page === 'kleinanzeigen') return 'kleinanzeigen';
    return 'home';
  }

  var currentPage = 'overview';

  function updateImage() {
    var theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    var device =
      window.matchMedia && window.matchMedia('(max-width: 640px)').matches ? 'mobile' : 'desktop';
    screen.src = '/images/product-demo/' + currentPage + '-' + device + '-' + theme + '.webp';
    screen.alt = labels[currentPage] || 'Flipbase';
  }

  function selectPage(page) {
    currentPage = page;
    tabs.forEach(function (tab) {
      var active = tab.dataset.showcasePage === page;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    var activeRail = railForPage(page);
    railButtons.forEach(function (btn) {
      var isCurrent = btn.dataset.showcaseRail === activeRail;
      if (isCurrent) btn.setAttribute('aria-current', 'true');
      else btn.removeAttribute('aria-current');
    });
    updateImage();
  }

  tabs.forEach(function (tab, index) {
    tab.addEventListener('click', function () {
      selectPage(tab.dataset.showcasePage);
    });
    tab.addEventListener('keydown', function (event) {
      var horizontal =
        tabList && window.matchMedia && window.matchMedia('(max-width: 860px)').matches;
      var nextKey = horizontal ? 'ArrowRight' : 'ArrowDown';
      var prevKey = horizontal ? 'ArrowLeft' : 'ArrowUp';
      var next = index;
      if (event.key === nextKey) next = (index + 1) % tabs.length;
      else if (event.key === prevKey) next = (index + tabs.length - 1) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      else return;
      event.preventDefault();
      selectPage(tabs[next].dataset.showcasePage);
      tabs[next].focus();
    });
  });

  railButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var area = btn.dataset.showcaseRail;
      if (area === 'vinted') selectPage('vinted');
      else if (area === 'ebay') selectPage('ebay');
      else if (area === 'kleinanzeigen') selectPage('kleinanzeigen');
      else selectPage('overview');
    });
  });

  if ('MutationObserver' in window) {
    new MutationObserver(updateImage).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
  }
  var mobileQuery = window.matchMedia && window.matchMedia('(max-width: 640px)');
  if (mobileQuery && mobileQuery.addEventListener) {
    mobileQuery.addEventListener('change', updateImage);
  }
  selectPage('overview');
})();
