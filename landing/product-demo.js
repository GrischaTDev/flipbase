// Zeigt Flipbase-Produktaufnahmen passend zu Hell/Dunkel und Desktop/Mobil
// und steuert die wechselnde Browser-Vorschau im Hero ohne Serveraufrufe.
(function () {
  var isEn = document.documentElement.lang === 'en';
  var overviewScreen = document.getElementById('app-showcase-img');
  var keyedScreens = Array.prototype.slice.call(document.querySelectorAll('img[data-demo-key]'));
  var slideScreens = Array.prototype.slice.call(
    document.querySelectorAll('img[data-showcase-slide]'),
  );
  if (!overviewScreen && !keyedScreens.length && !slideScreens.length) return;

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
    slideScreens.forEach(function (img) {
      var key = img.dataset.showcaseSlide;
      if (!key) return;
      img.src = '/images/product-demo/' + key + '-' + device + '-' + theme + '.webp';
    });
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

  var showcase = document.querySelector('[data-hero-showcase]');
  if (!showcase) return;
  var tabs = Array.prototype.slice.call(showcase.querySelectorAll('[data-showcase-tab]'));
  var slides = Array.prototype.slice.call(showcase.querySelectorAll('[data-showcase-slide]'));
  var urlLabel = showcase.querySelector('[data-showcase-url]');
  var stepLabel = showcase.querySelector('[data-showcase-step]');
  var stage = showcase.querySelector('#app-showcase-stage');
  var tablist = showcase.querySelector('[role="tablist"]');
  if (!tabs.length || tabs.length !== slides.length) return;

  var INTERVAL_MS = 5500;
  var current = 0;
  var timer = null;
  var pointerPaused = false;
  var focusPaused = false;
  var reducedMotion =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function canAutoplay() {
    return !reducedMotion && !pointerPaused && !focusPaused && !document.hidden;
  }

  function syncAutoplayState() {
    showcase.dataset.autoplay = canAutoplay() ? 'running' : 'paused';
  }

  function restartProgressBar(activeTab) {
    var bar = activeTab.querySelector('.app-showcase-progress');
    if (!bar) return;
    bar.style.animation = 'none';
    void bar.offsetWidth;
    bar.style.animation = '';
  }

  function activate(nextIndex, shouldRestartTimer) {
    current = (nextIndex + tabs.length) % tabs.length;
    var activeKey = tabs[current].dataset.showcaseTab;
    tabs.forEach(function (tab, idx) {
      var selected = idx === current;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      tab.setAttribute('tabindex', selected ? '0' : '-1');
      if (selected) {
        if (stage && tab.id) stage.setAttribute('aria-labelledby', tab.id);
        if (urlLabel && tab.dataset.showcasePath) {
          urlLabel.textContent = tab.dataset.showcasePath;
        }
        restartProgressBar(tab);
      }
    });
    slides.forEach(function (slide) {
      var active = slide.dataset.showcaseSlide === activeKey;
      slide.classList.toggle('is-active', active);
      slide.setAttribute('aria-hidden', active ? 'false' : 'true');
    });
    if (stepLabel) {
      stepLabel.textContent = current + 1 + ' / ' + tabs.length;
    }
    if (shouldRestartTimer) scheduleNext();
  }

  function stopTimer() {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  }

  function scheduleNext() {
    stopTimer();
    syncAutoplayState();
    if (!canAutoplay()) return;
    timer = window.setTimeout(function () {
      activate(current + 1, true);
    }, INTERVAL_MS);
  }

  tabs.forEach(function (tab, idx) {
    tab.addEventListener('click', function () {
      focusPaused = false;
      activate(idx, true);
    });
  });

  if (tablist) {
    tablist.addEventListener('keydown', function (event) {
      var targetIndex = null;
      if (event.key === 'ArrowRight') targetIndex = (current + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') targetIndex = (current - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') targetIndex = 0;
      else if (event.key === 'End') targetIndex = tabs.length - 1;
      if (targetIndex === null) return;
      event.preventDefault();
      tabs[targetIndex].focus();
      activate(targetIndex, true);
    });
  }

  showcase.addEventListener('mouseenter', function () {
    pointerPaused = true;
    stopTimer();
    syncAutoplayState();
  });
  showcase.addEventListener('mouseleave', function () {
    pointerPaused = false;
    var activeTab = tabs[current];
    if (activeTab && canAutoplay()) restartProgressBar(activeTab);
    scheduleNext();
  });
  showcase.addEventListener('focusin', function (event) {
    var isKeyboardFocus = false;
    try {
      isKeyboardFocus = Boolean(
        event.target && event.target.matches && event.target.matches(':focus-visible'),
      );
    } catch (_) {
      isKeyboardFocus = false;
    }
    if (!isKeyboardFocus) return;
    focusPaused = true;
    stopTimer();
    syncAutoplayState();
  });
  showcase.addEventListener('focusout', function (event) {
    if (event.relatedTarget && showcase.contains(event.relatedTarget)) return;
    focusPaused = false;
    scheduleNext();
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      stopTimer();
      syncAutoplayState();
    } else {
      scheduleNext();
    }
  });

  if (window.matchMedia) {
    var reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reducedQuery && reducedQuery.addEventListener) {
      reducedQuery.addEventListener('change', function (event) {
        reducedMotion = event.matches;
        if (reducedMotion) stopTimer();
        scheduleNext();
      });
    }
  }

  window.addEventListener('beforeunload', stopTimer);
  activate(0, true);
})();
