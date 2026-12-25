// Zeigt das fokussierte Flipbase-Dashboard im Hero passend zu Hell/Dunkel und Desktop/Mobil.
// Reagiert automatisch auf Theme- und Viewport-Wechsel ohne Serveraufrufe.
(function () {
  var isEn = document.documentElement.lang === 'en';
  var screen = document.getElementById('app-showcase-img');
  if (!screen) return;

  var altText = isEn
    ? 'Flipbase Overview with open items in Today in Focus, marketplace totals, KPIs, and full-year chart.'
    : 'Flipbase Übersicht mit offenen Punkten unter Heute im Fokus, Marktplätzen, Kennzahlen und Jahresverlauf.';

  function updateImage() {
    var theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    var device =
      window.matchMedia && window.matchMedia('(max-width: 640px)').matches ? 'mobile' : 'desktop';
    screen.src = '/images/product-demo/overview-' + device + '-' + theme + '.webp';
    screen.alt = altText;
  }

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
  updateImage();
})();
