// Steuert die Hero-Vorschau mit den echten Flipbase-Produktaufnahmen (/images/product-demo/*.webp).
// Reagiert automatisch auf Hell/Dunkel und Desktop/Mobil. Keine Serveraufrufe.
(function () {
  var isEn = document.documentElement.lang === 'en';
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[data-showcase-page]'));
  var screen = document.getElementById('app-showcase-img');
  var tabList = tabs.length ? tabs[0].closest('[role="tablist"]') : null;
  if (!tabs.length || !screen) return;

  var labels = isEn
    ? {
        overview: 'Flipbase Overview with revenue, profit, margin, and recent sales.',
        purchases: 'Purchases view with recorded items and sellers.',
        sales: 'Sales view across marketplaces with calculated profit.',
        vinted: 'Vinted workspace with connected accounts and listings.',
        feed: 'Vinted feed showing newly published offers for your filters.',
        ebay: 'eBay orders and active listings linked to Flipbase.',
        kleinanzeigen: 'Kleinanzeigen draft import from your own Vinted listings.',
        photos: 'Photo optimizer with cropping and export tools.',
      }
    : {
        overview: 'Flipbase Übersicht mit Umsatz, Gewinn, Marge und letzten Verkäufen.',
        purchases: 'Einkäufe mit erfassten Artikeln und Verkäufern.',
        sales: 'Verkäufe über alle Marktplätze mit berechnetem Gewinn.',
        vinted: 'Vinted-Bereich mit verbundenen Konten und Inseraten.',
        feed: 'Vinted-Feed mit neu eingestellten Angeboten für deine Filter.',
        ebay: 'eBay-Bestellungen und aktive Angebote in Flipbase.',
        kleinanzeigen: 'Kleinanzeigen-Entwürfe aus eigenen Vinted-Inseraten.',
        photos: 'Bildoptimierer mit Zuschnitt und Export.',
      };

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
