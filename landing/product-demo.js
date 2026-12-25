// Steuert die Hero-Vorschau mit den echten Flipbase-Produktaufnahmen (/images/product-demo/*.webp).
// Spiegelt die getrennten Bereiche der neuen Sidebar (Flipbase, Vinted, eBay, Kleinanzeigen)
// und reagiert automatisch auf Hell/Dunkel und Mobil.
(function () {
  var isEn = document.documentElement.lang === 'en';
  var railButtons = Array.prototype.slice.call(document.querySelectorAll('[data-showcase-rail]'));
  var menus = Array.prototype.slice.call(document.querySelectorAll('[data-showcase-menu]'));
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[data-showcase-page]'));
  var navTitle = document.getElementById('app-nav-title');
  var screen = document.getElementById('app-showcase-img');
  if (!tabs.length || !menus.length || !screen) return;

  var areaMeta = {
    home: { title: 'Flipbase', defaultPage: 'overview' },
    vinted: { title: 'Vinted', defaultPage: 'vinted' },
    ebay: { title: 'eBay', defaultPage: 'ebay' },
    kleinanzeigen: { title: 'Kleinanzeigen', defaultPage: 'kleinanzeigen' },
  };

  var labels = isEn
    ? {
        overview: 'Flipbase Overview with revenue, profit, margin, and full-year chart.',
        purchases: 'Purchases view with recorded orders and suppliers.',
        sales: 'Sales view across marketplaces with calculated profit.',
        expenses: 'Expenses view with recurring costs and receipts.',
        reports: 'Analytics view with profit trends and marketplace breakdown.',
        vinted: 'Vinted wardrobe with connected accounts and listings.',
        feed: 'Vinted feed showing newly published offers side by side.',
        ebay: 'eBay orders and active listings linked to Flipbase.',
        kleinanzeigen: 'Kleinanzeigen draft import from your own Vinted listings.',
      }
    : {
        overview: 'Flipbase Übersicht mit Umsatz, Gewinn, Marge und Jahresverlauf.',
        purchases: 'Einkäufe mit erfassten Bestellungen und Lieferanten.',
        sales: 'Verkäufe über alle Marktplätze mit berechnetem Gewinn.',
        expenses: 'Ausgaben mit laufenden Kosten und Belegen.',
        reports: 'Auswertungen mit Gewinnverlauf und Kanalvergleich.',
        vinted: 'Vinted-Kleiderschrank mit verbundenen Konten und Inseraten.',
        feed: 'Vinted-Feed mit neu eingestellten Angeboten nebeneinander.',
        ebay: 'eBay-Bestellungen und aktive Angebote in Flipbase.',
        kleinanzeigen: 'Kleinanzeigen-Entwürfe aus eigenen Vinted-Inseraten.',
      };

  var currentArea = 'home';
  var currentPage = 'overview';

  function areaForPage(page) {
    if (page === 'vinted' || page === 'feed') return 'vinted';
    if (page === 'ebay') return 'ebay';
    if (page === 'kleinanzeigen') return 'kleinanzeigen';
    return 'home';
  }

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

  function selectArea(areaId, optionalPage) {
    var meta = areaMeta[areaId] || areaMeta.home;
    currentArea = areaMeta[areaId] ? areaId : 'home';
    railButtons.forEach(function (btn) {
      var isCurrent = btn.dataset.showcaseRail === currentArea;
      if (isCurrent) btn.setAttribute('aria-current', 'true');
      else btn.removeAttribute('aria-current');
    });
    menus.forEach(function (menu) {
      menu.hidden = menu.dataset.showcaseMenu !== currentArea;
    });
    if (navTitle) navTitle.textContent = meta.title;
    selectPage(optionalPage || meta.defaultPage);
  }

  railButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      selectArea(btn.dataset.showcaseRail);
    });
  });

  tabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      var page = tab.dataset.showcasePage;
      var targetArea = areaForPage(page);
      if (targetArea !== currentArea) selectArea(targetArea, page);
      else selectPage(page);
    });
    tab.addEventListener('keydown', function (event) {
      var activeMenu = menus.find(function (m) {
        return !m.hidden;
      });
      if (!activeMenu) return;
      var visibleTabs = Array.prototype.slice.call(
        activeMenu.querySelectorAll('[data-showcase-page]'),
      );
      var index = visibleTabs.indexOf(tab);
      if (index === -1) return;
      var horizontal = window.matchMedia && window.matchMedia('(max-width: 780px)').matches;
      var nextKey = horizontal ? 'ArrowRight' : 'ArrowDown';
      var prevKey = horizontal ? 'ArrowLeft' : 'ArrowUp';
      var next = index;
      if (event.key === nextKey) next = (index + 1) % visibleTabs.length;
      else if (event.key === prevKey) next = (index + visibleTabs.length - 1) % visibleTabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = visibleTabs.length - 1;
      else return;
      event.preventDefault();
      var nextTab = visibleTabs[next];
      selectPage(nextTab.dataset.showcasePage);
      nextTab.focus();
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
  selectArea('home', 'overview');
})();
