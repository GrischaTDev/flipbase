// Zeigt Flipbase-Produktaufnahmen passend zu Hell/Dunkel und Desktop/Mobil.
// Reagiert automatisch auf Theme- und Viewport-Wechsel ohne Serveraufrufe.
(function () {
  var isEn = document.documentElement.lang === 'en';
  var overviewScreen = document.getElementById('app-showcase-img');
  var keyedScreens = Array.prototype.slice.call(document.querySelectorAll('img[data-demo-key]'));
  if (!overviewScreen && !keyedScreens.length) return;

  var altText = isEn
    ? 'Flipbase Overview with open items in Today in Focus, marketplace totals, KPIs, and full-year chart.'
    : 'Flipbase Übersicht mit offenen Punkten unter Heute im Fokus, Marktplätzen, Kennzahlen und Jahresverlauf.';

  function updateImages() {
    var theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    var device =
      window.matchMedia && window.matchMedia('(max-width: 640px)').matches ? 'mobile' : 'desktop';
    if (overviewScreen) {
      overviewScreen.src = '/images/product-demo/overview-' + device + '-' + theme + '.webp';
      overviewScreen.alt = altText;
    }
    keyedScreens.forEach(function (img) {
      var key = img.dataset.demoKey;
      if (!key) return;
      img.src = '/images/product-demo/' + key + '-' + device + '-' + theme + '.webp';
    });
  }

  if ('MutationObserver' in window) {
    new MutationObserver(updateImages).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
  }
  var mobileQuery = window.matchMedia && window.matchMedia('(max-width: 640px)');
  if (mobileQuery && mobileQuery.addEventListener) {
    mobileQuery.addEventListener('change', updateImages);
  }
  updateImages();
})();
