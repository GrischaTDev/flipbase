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
      if (img.tagName !== 'IMG') return;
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

  var INTERVAL_MS = 6500;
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
        if (stage && activeKey) stage.dataset.activeSlide = activeKey;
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

  // Live-Animation für die Vinted-Sniper-Folie im Hero (Sekundenzähler + neue Treffer)
  var sniperGrid = showcase.querySelector('[data-hero-sniper-grid]');
  var sniperCountLabel = showcase.querySelector('[data-hero-sniper-count]');
  if (!sniperGrid) return;

  var sniperPool = [
    {
      img: '/images/feed/feed-1.webp',
      title: 'Nike Vintage Windbreaker',
      price: isEn ? '€22' : '22 €',
      brand: 'Nike',
      size: 'L',
    },
    {
      img: '/images/feed/feed-2.webp',
      title: 'Retro Colorblock Fleece',
      price: isEn ? '€26' : '26 €',
      brand: 'Adidas',
      size: 'M',
    },
    {
      img: '/images/feed/feed-3.webp',
      title: 'Heavy Boxy Hoodie',
      price: isEn ? '€18' : '18 €',
      brand: 'Carhartt',
      size: 'L',
    },
    {
      img: '/images/feed/feed-4.webp',
      title: 'Levi’s 501 Vintage Jeans',
      price: isEn ? '€24' : '24 €',
      brand: 'Levi’s',
      size: '32/32',
    },
    {
      img: '/images/studio-before.webp',
      title: 'Vintage Crewneck Forest',
      price: isEn ? '€16' : '16 €',
      brand: 'Champion',
      size: 'M',
    },
    {
      img: '/images/feed/feed-1.webp',
      title: 'Nike Nylon Anorak Jacket',
      price: isEn ? '€29' : '29 €',
      brand: 'Nike',
      size: 'XL',
    },
    {
      img: '/images/feed/feed-2.webp',
      title: 'Patagonia Retro Fleece Zip',
      price: isEn ? '€34' : '34 €',
      brand: 'Patagonia',
      size: 'M',
    },
    {
      img: '/images/feed/feed-3.webp',
      title: 'Carhartt Logo Hoodie',
      price: isEn ? '€25' : '25 €',
      brand: 'Carhartt',
      size: 'L',
    },
    {
      img: '/images/feed/feed-4.webp',
      title: 'Levi’s Relaxed Indigo 550',
      price: isEn ? '€21' : '21 €',
      brand: 'Levi’s',
      size: '33/32',
    },
    {
      img: '/images/studio-before.webp',
      title: 'Ralph Lauren Knit Half-Zip',
      price: isEn ? '€28' : '28 €',
      brand: 'Ralph Lauren',
      size: 'M',
    },
  ];

  var sniperState = sniperPool.slice(0, 6).map(function (item, idx) {
    return { item: item, seconds: [3, 9, 17, 26, 38, 51][idx], incoming: false };
  });
  var sniperPointer = 6;
  var sniperLiveCount = 8;
  var sniperTick = 0;

  function formatSniperAge(sec) {
    if (sec < 60) return isEn ? sec + 's ago' : 'vor ' + sec + ' s';
    var mins = Math.floor(sec / 60);
    return isEn ? mins + 'm ago' : 'vor ' + mins + ' min';
  }

  function updateSniperCount() {
    if (!sniperCountLabel) return;
    sniperCountLabel.textContent = isEn
      ? 'Live · ' + sniperLiveCount + ' items'
      : 'Live · ' + sniperLiveCount + ' Artikel';
  }

  function createSniperEl(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderSniperGrid() {
    sniperGrid.textContent = '';
    sniperState.forEach(function (entry) {
      var card = createSniperEl(
        'article',
        'hero-sniper-card' + (entry.incoming ? ' is-incoming' : ''),
      );
      var media = createSniperEl('div', 'hero-sniper-media');
      var img = document.createElement('img');
      img.src = entry.item.img;
      img.alt = entry.item.title;
      img.width = 360;
      img.height = 480;
      img.loading = 'lazy';

      var age = createSniperEl(
        'span',
        'hero-sniper-age' + (entry.seconds > 15 ? ' is-older' : ''),
        formatSniperAge(entry.seconds),
      );
      age.dataset.sniperAge = '';

      var heart = createSniperEl('span', 'hero-sniper-heart', '♡');
      heart.setAttribute('aria-hidden', 'true');
      media.append(img, age, heart);

      var body = createSniperEl('div', 'hero-sniper-body');
      var row = createSniperEl('div', 'hero-sniper-row');
      row.append(
        createSniperEl('span', 'hero-sniper-title', entry.item.title),
        createSniperEl('span', 'hero-sniper-price', entry.item.price),
      );
      var meta = createSniperEl('div', 'hero-sniper-meta');
      var tags = createSniperEl('span', 'hero-sniper-tags');
      tags.append(
        createSniperEl('span', 'hero-sniper-tag', entry.item.brand),
        createSniperEl('span', 'hero-sniper-tag', entry.item.size),
      );
      meta.append(tags, createSniperEl('span', 'hero-sniper-vinted', 'Vinted ↗'));
      body.append(row, meta);
      card.append(media, body);
      sniperGrid.appendChild(card);
    });
  }

  function stepSniper() {
    if (reducedMotion || document.hidden) return;
    var feedVisible = tabs[current] && tabs[current].dataset.showcaseTab === 'feed';
    if (!feedVisible) return;
    sniperTick += 1;
    sniperState.forEach(function (entry) {
      entry.seconds += 1;
      entry.incoming = false;
    });
    if (sniperTick % 3 === 0) {
      var nextItem = sniperPool[sniperPointer % sniperPool.length];
      sniperPointer += 1;
      sniperLiveCount += 1;
      sniperState.unshift({ item: nextItem, seconds: 1, incoming: true });
      if (sniperState.length > 6) sniperState.pop();
      updateSniperCount();
      renderSniperGrid();
      return;
    }
    var ageNodes = sniperGrid.querySelectorAll('[data-sniper-age]');
    for (var i = 0; i < ageNodes.length && i < sniperState.length; i += 1) {
      var sec = sniperState[i].seconds;
      ageNodes[i].textContent = formatSniperAge(sec);
      ageNodes[i].classList.toggle('is-older', sec > 15);
    }
  }

  var sniperInterval = window.setInterval(stepSniper, 1000);
  window.addEventListener('beforeunload', function () {
    window.clearInterval(sniperInterval);
  });
})();
