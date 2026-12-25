(function () {
  var THEME_KEY = 'flipbase_landing_theme';
  var root = document.documentElement;
  var lang = root.lang === 'en' ? 'en' : 'de';
  var isEn = lang === 'en';
  var systemLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)');
  var prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  var themeToggle = document.getElementById('theme-toggle');
  var themeOptions = Array.prototype.slice.call(document.querySelectorAll('[data-theme-choice]'));

  function readPref(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function savePref(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Auswahl gilt weiter für die laufende Sitzung.
    }
  }

  function systemIsLight() {
    return Boolean(systemLight && systemLight.matches);
  }

  function normalizeTheme(value) {
    return value === 'light' || value === 'dark' || value === 'system' ? value : 'dark';
  }

  function effectiveTheme(pref) {
    if (pref === 'system') return systemIsLight() ? 'light' : 'dark';
    return pref;
  }

  var themePreference = normalizeTheme(readPref(THEME_KEY));

  function applyTheme(pref) {
    themePreference = normalizeTheme(pref);
    var resolved = effectiveTheme(themePreference);
    root.dataset.themePreference = themePreference;
    root.dataset.theme = resolved;
    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.content = resolved === 'light' ? '#f6f7fa' : '#14161b';
    themeOptions.forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.themeChoice === themePreference));
    });
    if (themeToggle) themeToggle.checked = resolved === 'light';
  }

  applyTheme(themePreference);

  themeOptions.forEach(function (button) {
    button.addEventListener('click', function () {
      var choice = button.dataset.themeChoice;
      savePref(THEME_KEY, choice);
      applyTheme(choice);
      closeAllPopovers(true);
    });
  });

  if (themeToggle) {
    themeToggle.addEventListener('change', function () {
      var next = themeToggle.checked ? 'light' : 'dark';
      savePref(THEME_KEY, next);
      applyTheme(next);
    });
  }

  if (systemLight && systemLight.addEventListener) {
    systemLight.addEventListener('change', function () {
      if (themePreference === 'system') applyTheme('system');
    });
  }

  window.addEventListener('pageshow', function (event) {
    if (event.persisted) applyTheme(normalizeTheme(readPref(THEME_KEY)));
  });

  window.addEventListener('storage', function (event) {
    if (event.key === THEME_KEY || event.key === null) {
      applyTheme(normalizeTheme(readPref(THEME_KEY)));
    }
  });

  // Popover-Steuerung im Header (Theme & Sprache)
  var popoverWraps = Array.prototype.slice.call(document.querySelectorAll('[data-popover]'));

  function closeAllPopovers(returnFocus) {
    popoverWraps.forEach(function (wrap) {
      var trigger = wrap.querySelector('[data-popover-trigger]');
      var menu = wrap.querySelector('[data-popover-menu]');
      if (!menu || menu.hidden) return;
      menu.hidden = true;
      if (trigger) {
        trigger.setAttribute('aria-expanded', 'false');
        if (returnFocus && wrap.contains(document.activeElement)) trigger.focus();
      }
    });
  }

  popoverWraps.forEach(function (wrap) {
    var trigger = wrap.querySelector('[data-popover-trigger]');
    var menu = wrap.querySelector('[data-popover-menu]');
    if (!trigger || !menu) return;
    trigger.addEventListener('click', function (event) {
      event.stopPropagation();
      var willOpen = menu.hidden;
      closeAllPopovers(false);
      menu.hidden = !willOpen;
      trigger.setAttribute('aria-expanded', String(willOpen));
    });
  });

  document.addEventListener('click', function (event) {
    var inside = popoverWraps.some(function (wrap) {
      return wrap.contains(event.target);
    });
    if (!inside) closeAllPopovers(false);
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') closeAllPopovers(true);
  });

  // Sprach-Links behalten einen vorhandenen Abschnittsanker.
  document.querySelectorAll('[data-lang-switch]').forEach(function (link) {
    link.addEventListener('click', function () {
      if (window.location.hash) {
        var base = link.getAttribute('href').split('#')[0];
        link.setAttribute('href', base + window.location.hash);
      }
    });
  });

  // Cookie-Einstellungen-Schalter (funktioniert lokal in der Vorschau und auf flipbase.de)
  document.querySelectorAll('[data-open-cookie-settings]').forEach(function (trigger) {
    trigger.addEventListener('click', function (event) {
      var banner = document.getElementById('analytics-consent');
      if (!banner) return;
      event.preventDefault();
      var stored = null;
      try {
        var parsed = JSON.parse(window.localStorage.getItem('flipbase_analytics_consent'));
        if (parsed && parsed.expires > Date.now()) stored = parsed.value;
      } catch {
        stored = null;
      }
      var acc = document.getElementById('analytics-current-accepted');
      var rej = document.getElementById('analytics-current-rejected');
      if (acc) acc.hidden = stored !== 'accepted';
      if (rej) rej.hidden = stored !== 'rejected';
      banner.hidden = false;
      banner.scrollTop = 0;
      banner.focus({ preventScroll: true });
    });
  });

  // Fallback für lokale Vorschau (analytics-consent.js ist nur auf flipbase.de aktiv)
  if (location.hostname !== 'flipbase.de' && location.hostname !== 'www.flipbase.de') {
    var localConsent = document.getElementById('analytics-consent');
    if (localConsent) {
      ['analytics-close', 'analytics-reject', 'analytics-accept'].forEach(function (id) {
        var btn = document.getElementById(id);
        if (!btn) return;
        btn.addEventListener('click', function () {
          if (id === 'analytics-accept')
            savePref(
              'flipbase_analytics_consent',
              JSON.stringify({ value: 'accepted', expires: Date.now() + 86400000 }),
            );
          else if (id === 'analytics-reject')
            savePref(
              'flipbase_analytics_consent',
              JSON.stringify({ value: 'rejected', expires: Date.now() + 86400000 }),
            );
          localConsent.hidden = true;
        });
      });
    }
  }

  // Sticky-Inhaltsverzeichnis (Scroll-Spy) auf Rechtsseiten
  var tocLinks = Array.prototype.slice.call(document.querySelectorAll('.legal-toc a[href^="#"]'));
  if (tocLinks.length && 'IntersectionObserver' in window) {
    var headingMap = {};
    tocLinks.forEach(function (link) {
      var id = link.getAttribute('href').slice(1);
      var target = document.getElementById(id);
      if (target) headingMap[id] = link;
    });
    function setActiveToc(id) {
      tocLinks.forEach(function (link) {
        var active = link.getAttribute('href') === '#' + id;
        link.classList.toggle('is-active', active);
        if (active) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      });
    }
    var firstId = Object.keys(headingMap)[0];
    if (firstId) setActiveToc(firstId);
    var tocObserver = new IntersectionObserver(
      function (entries) {
        var visible = entries
          .filter(function (entry) {
            return entry.isIntersecting;
          })
          .sort(function (a, b) {
            return a.boundingClientRect.top - b.boundingClientRect.top;
          });
        if (visible.length) setActiveToc(visible[0].target.id);
      },
      { rootMargin: '-12% 0px -70% 0px', threshold: 0 },
    );
    Object.keys(headingMap).forEach(function (id) {
      tocObserver.observe(document.getElementById(id));
    });
  }

  // Rechtsseiten benötigen ab hier keine Landing-Logik.
  var siteHeader = document.querySelector('.site-header');
  if (!siteHeader) return;

  // Mobil-Menü
  var navMenuButton = document.getElementById('nav-menu-button');
  var landingNavigation = document.getElementById('landing-navigation');

  function setNavigationOpen(open, returnFocus) {
    siteHeader.classList.toggle('nav-open', open);
    if (navMenuButton) navMenuButton.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (!open && returnFocus && navMenuButton) navMenuButton.focus();
  }

  if (navMenuButton && landingNavigation) {
    navMenuButton.addEventListener('click', function () {
      closeAllPopovers(false);
      setNavigationOpen(navMenuButton.getAttribute('aria-expanded') !== 'true', false);
    });
    landingNavigation.querySelectorAll('a').forEach(function (link) {
      link.addEventListener('click', function () {
        setNavigationOpen(false, false);
      });
    });
    document.addEventListener('click', function (event) {
      if (
        navMenuButton.getAttribute('aria-expanded') === 'true' &&
        !siteHeader.contains(event.target)
      ) {
        setNavigationOpen(false, false);
      }
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && navMenuButton.getAttribute('aria-expanded') === 'true') {
        event.preventDefault();
        setNavigationOpen(false, true);
      }
    });
  }

  // Deterministische Funken für 1:1 app-premium-effect in den Tarifköpfen
  var sparkleWeather = {
    yellow: { count: 13, cycle: 4.7, forms: ['trail', 'dust', 'diamond', 'trail', 'dust', 'star'] },
    blue: { count: 5, cycle: 10, forms: ['dust', 'dust', 'seed'] },
    green: { count: 10, cycle: 7.7, forms: ['dust', 'seed', 'diamond', 'dust'] },
    purple: {
      count: 15,
      cycle: 8.6,
      forms: ['dust', 'star', 'seed', 'diamond', 'dust', 'star', 'dust'],
    },
  };

  document.querySelectorAll('.premium-effect[data-tone]').forEach(function (host) {
    var tone = host.dataset.tone;
    var weather = sparkleWeather[tone];
    var container = host.querySelector('.premium-sparkles');
    if (!weather || !container) return;
    container.textContent = '';
    for (var i = 0; i < weather.count; i += 1) {
      var cycle = weather.cycle + (i % 4) * 0.63;
      var particle = document.createElement('i');
      particle.className = 'premium-sparkle ' + weather.forms[i % weather.forms.length];
      particle.style.left = 7 + ((i * 37) % 91) + '%';
      particle.style.setProperty('--rest', ((i * 43) % 99) + '%');
      particle.style.setProperty('--cycle', cycle.toFixed(2) + 's');
      particle.style.setProperty(
        '--phase',
        ((-cycle * ((i * 31 + 3) % 100)) / 100).toFixed(2) + 's',
      );
      particle.style.setProperty('--drift', (i % 2 === 0 ? 1 : -1) * (3 + (i % 8)) + 'px');
      container.appendChild(particle);
    }
  });

  // Sichtbarkeit für ruhige Schleifen
  var visibleMap = {};
  if ('IntersectionObserver' in window) {
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          visibleMap[entry.target.id] = entry.isIntersecting;
        });
      },
      { threshold: 0.2 },
    );
    ['feed-bot', 'automatisierung'].forEach(function (id) {
      var node = document.getElementById(id);
      if (node) observer.observe(node);
    });
  }

  function isSceneActive(id) {
    if (Boolean(prefersReduced && prefersReduced.matches) || document.hidden) return false;
    if (id in visibleMap) return visibleMap[id];
    return true;
  }

  // Vinted-Feed-Bot: Live-Artikelkarten nebeneinander mit echten Fotos & Sekundenanzeige
  var dealPool = isEn
    ? [
        {
          img: '/images/feed/feed-1.webp',
          title: 'Black Half-Zip Windbreaker',
          brand: 'Nike',
          size: 'L',
          cond: 'Very good',
          price: '€22',
          cat: 'jackets',
        },
        {
          img: '/images/feed/feed-2.webp',
          title: 'Colorblock Fleece Jacket',
          brand: 'Adidas',
          size: 'M',
          cond: 'Good',
          price: '€26',
          cat: 'jackets',
        },
        {
          img: '/images/feed/feed-3.webp',
          title: 'Heavy Boxy Hoodie',
          brand: 'Carhartt',
          size: 'L',
          cond: 'Very good',
          price: '€18',
          cat: 'sweatshirts',
        },
        {
          img: '/images/feed/feed-4.webp',
          title: '501 Straight Vintage Jeans',
          brand: 'Levi’s',
          size: '32/32',
          cond: 'Very good',
          price: '€24',
          cat: 'sweatshirts',
        },
        {
          img: '/images/studio-before.webp',
          title: 'Vintage Crewneck Sweatshirt',
          brand: 'Champion',
          size: 'M',
          cond: 'Very good',
          price: '€14',
          cat: 'sweatshirts',
        },
        {
          img: '/images/feed/feed-2.webp',
          title: 'Retro Zip Fleece',
          brand: 'Patagonia',
          size: 'M',
          cond: 'Very good',
          price: '€31',
          cat: 'jackets',
        },
      ]
    : [
        {
          img: '/images/feed/feed-1.webp',
          title: 'Half-Zip Windbreaker Schwarz',
          brand: 'Nike',
          size: 'L',
          cond: 'Sehr gut',
          price: '22 €',
          cat: 'jackets',
        },
        {
          img: '/images/feed/feed-2.webp',
          title: 'Colorblock Fleecejacke',
          brand: 'Adidas',
          size: 'M',
          cond: 'Gut',
          price: '26 €',
          cat: 'jackets',
        },
        {
          img: '/images/feed/feed-3.webp',
          title: 'Heavy Boxy Hoodie',
          brand: 'Carhartt',
          size: 'L',
          cond: 'Sehr gut',
          price: '18 €',
          cat: 'sweatshirts',
        },
        {
          img: '/images/feed/feed-4.webp',
          title: '501 Straight Vintage Jeans',
          brand: 'Levi’s',
          size: '32/32',
          cond: 'Sehr gut',
          price: '24 €',
          cat: 'sweatshirts',
        },
        {
          img: '/images/studio-before.webp',
          title: 'Vintage Crewneck Sweatshirt',
          brand: 'Champion',
          size: 'M',
          cond: 'Sehr gut',
          price: '14 €',
          cat: 'sweatshirts',
        },
        {
          img: '/images/feed/feed-2.webp',
          title: 'Retro Zip-Fleece',
          brand: 'Patagonia',
          size: 'M',
          cond: 'Sehr gut',
          price: '31 €',
          cat: 'jackets',
        },
      ];

  var feedGrid = document.getElementById('feed-grid');
  var feedButtons = Array.prototype.slice.call(document.querySelectorAll('[data-feed-filter]'));
  var activeFeedFilter = 'all';
  var feedPointer = 3;
  var feedState = dealPool.slice(0, 3).map(function (item, idx) {
    return { item: item, seconds: idx === 0 ? 2 : idx === 1 ? 9 : 21, incoming: false };
  });

  function formatAge(seconds) {
    if (seconds <= 3) return isEn ? 'just now' : 'gerade eben';
    return isEn ? seconds + 's ago' : 'vor ' + seconds + ' Sek.';
  }

  function createHeartSvg() {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute(
      'd',
      'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z',
    );
    svg.appendChild(p);
    return svg;
  }

  function renderFeedGrid() {
    if (!feedGrid) return;
    var list =
      activeFeedFilter === 'all'
        ? feedState
        : dealPool
            .filter(function (entry) {
              return entry.cat === activeFeedFilter;
            })
            .slice(0, 3)
            .map(function (item, idx) {
              return { item: item, seconds: idx === 0 ? 3 : idx === 1 ? 11 : 24, incoming: false };
            });

    feedGrid.textContent = '';
    list.forEach(function (entry) {
      var card = document.createElement('article');
      card.className = 'deal-card' + (entry.incoming ? ' is-incoming' : '');
      card.dataset.cat = entry.item.cat;

      var media = document.createElement('div');
      media.className = 'deal-media';
      var img = document.createElement('img');
      img.src = entry.item.img;
      img.alt = entry.item.title;
      img.width = 360;
      img.height = 480;
      img.loading = 'lazy';
      var age = document.createElement('span');
      age.className = 'deal-age' + (entry.seconds > 15 ? ' is-neutral' : '');
      age.textContent = formatAge(entry.seconds);
      var heart = document.createElement('span');
      heart.className = 'deal-heart';
      heart.setAttribute('aria-hidden', 'true');
      heart.appendChild(createHeartSvg());
      media.append(img, age, heart);

      var body = document.createElement('div');
      body.className = 'deal-body';
      var head = document.createElement('div');
      head.className = 'deal-head';
      var title = document.createElement('h3');
      title.className = 'deal-title';
      title.textContent = entry.item.title;
      var price = document.createElement('span');
      price.className = 'deal-price';
      price.textContent = entry.item.price;
      head.append(title, price);

      var meta = document.createElement('div');
      meta.className = 'deal-meta';
      var cBrand = document.createElement('span');
      cBrand.className = 'deal-chip deal-chip--brand';
      cBrand.textContent = entry.item.brand;
      var cSize = document.createElement('span');
      cSize.className = 'deal-chip';
      cSize.textContent = entry.item.size;
      var cCond = document.createElement('span');
      cCond.className = 'deal-chip deal-chip--ok';
      cCond.textContent = entry.item.cond;
      meta.append(cBrand, cSize, cCond);

      body.append(head, meta);
      card.append(media, body);
      feedGrid.appendChild(card);
    });
  }

  feedButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      activeFeedFilter = button.dataset.feedFilter;
      feedButtons.forEach(function (candidate) {
        candidate.setAttribute('aria-pressed', String(candidate === button));
      });
      renderFeedGrid();
    });
  });

  if (feedGrid) {
    setInterval(function () {
      if (!isSceneActive('feed-bot') || activeFeedFilter !== 'all') return;
      var nextItem = dealPool[feedPointer % dealPool.length];
      feedPointer += 1;
      feedState = [
        { item: nextItem, seconds: 2, incoming: true },
        { item: feedState[0].item, seconds: feedState[0].seconds + 4, incoming: false },
        { item: feedState[1].item, seconds: feedState[1].seconds + 7, incoming: false },
      ];
      renderFeedGrid();
    }, 3200);
  }

  // KI-Fotostudio: direkt am Bild & Pfeil in der Mitte ziehen
  var baSlider = document.getElementById('ba-slider');
  var baBefore = document.getElementById('ba-before');
  var baDivider = document.getElementById('ba-divider');
  var baFrame = document.getElementById('ba-frame');

  function setSplit(percent) {
    var val = Math.max(5, Math.min(95, percent));
    if (baSlider) baSlider.value = String(Math.round(val));
    if (baBefore) baBefore.style.clipPath = 'inset(0 ' + (100 - val) + '% 0 0)';
    if (baDivider) baDivider.style.left = val + '%';
  }

  if (baSlider) {
    baSlider.addEventListener('input', function () {
      setSplit(Number(baSlider.value));
    });
  }

  if (baFrame) {
    var dragging = false;
    function moveFromEvent(event) {
      var rect = baFrame.getBoundingClientRect();
      if (!rect.width) return;
      var pct = ((event.clientX - rect.left) / rect.width) * 100;
      setSplit(pct);
    }
    baFrame.addEventListener('pointerdown', function (event) {
      dragging = true;
      baFrame.classList.add('is-dragging');
      if (baFrame.setPointerCapture) baFrame.setPointerCapture(event.pointerId);
      moveFromEvent(event);
    });
    baFrame.addEventListener('pointermove', function (event) {
      if (!dragging) return;
      moveFromEvent(event);
    });
    function stopDrag(event) {
      if (!dragging) return;
      dragging = false;
      baFrame.classList.remove('is-dragging');
      if (baFrame.releasePointerCapture && event.pointerId != null) {
        try {
          baFrame.releasePointerCapture(event.pointerId);
        } catch {
          // Pointer bereits freigegeben.
        }
      }
    }
    baFrame.addEventListener('pointerup', stopDrag);
    baFrame.addEventListener('pointercancel', stopDrag);
  }

  // Interaktiver Flipbase Vinted-Chat (Annehmen / Gegenangebot)
  var chatActionBtns = Array.prototype.slice.call(document.querySelectorAll('[data-chat-action]'));
  var chatStatus = document.getElementById('vchat-status');
  var chatBotTitle = document.getElementById('vchat-bot-title');
  var chatBotText = document.getElementById('vchat-bot-text');
  chatActionBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var action = btn.dataset.chatAction;
      chatActionBtns.forEach(function (candidate) {
        candidate.setAttribute('aria-pressed', String(candidate === btn));
      });
      if (action === 'accept') {
        if (chatBotTitle)
          chatBotTitle.textContent = isEn
            ? 'Offer accepted · €36.00'
            : 'Angebot angenommen · 36,00 €';
        if (chatBotText)
          chatBotText.textContent = isEn
            ? 'Confirmed automatically with your rule. Sale prepared in Flipbase.'
            : 'Automatisch nach deiner Regel bestätigt. Verkauf in Flipbase vorbereitet.';
        if (chatStatus) {
          chatStatus.hidden = false;
          chatStatus.textContent = isEn
            ? '✓ Offer accepted · €36.00'
            : '✓ Angebot angenommen · 36,00 €';
        }
      } else {
        if (chatBotTitle)
          chatBotTitle.textContent = isEn
            ? 'Counter-offer · €34.00 (−15%)'
            : 'Gegenangebot · 34,00 € (−15 %)';
        if (chatBotText)
          chatBotText.textContent = isEn
            ? 'Floor price €32.00 respected. Sent automatically as step 2.'
            : 'Untergrenze 32,00 € eingehalten. Automatisch als Stufe 2 gesendet.';
        if (chatStatus) {
          chatStatus.hidden = false;
          chatStatus.textContent = isEn
            ? 'Counter-offer sent · €34.00'
            : 'Gegenangebot gesendet · 34,00 €';
        }
      }
    });
  });

  // Automatisierung & Relisting Reiter
  var autoTabs = Array.prototype.slice.call(document.querySelectorAll('[data-auto-tab]'));
  var autoPanels = Array.prototype.slice.call(document.querySelectorAll('[data-auto-panel]'));
  autoTabs.forEach(function (tab, index) {
    tab.addEventListener('click', function () {
      var target = tab.dataset.autoTab;
      autoTabs.forEach(function (candidate) {
        var active = candidate === tab;
        candidate.setAttribute('aria-selected', String(active));
        candidate.tabIndex = active ? 0 : -1;
      });
      autoPanels.forEach(function (panel) {
        panel.hidden = panel.dataset.autoPanel !== target;
      });
    });
    tab.addEventListener('keydown', function (event) {
      var next = index;
      if (event.key === 'ArrowRight') next = (index + 1) % autoTabs.length;
      else if (event.key === 'ArrowLeft') next = (index + autoTabs.length - 1) % autoTabs.length;
      else return;
      event.preventDefault();
      autoTabs[next].click();
      autoTabs[next].focus();
    });
  });

  var autoCards = Array.prototype.slice.call(document.querySelectorAll('[data-auto-step]'));
  var autoPhase = autoCards.length - 1;
  function renderAutoPhase() {
    autoCards.forEach(function (card, idx) {
      var show = idx <= autoPhase;
      card.style.opacity = show ? '1' : '0.32';
      card.style.transform = show ? 'translateY(0)' : 'translateY(5px)';
    });
  }
  if (autoCards.length) {
    renderAutoPhase();
    setInterval(function () {
      if (!isSceneActive('automatisierung')) return;
      autoPhase = (autoPhase + 1) % autoCards.length;
      renderAutoPhase();
    }, 2200);
  }

  // ChatGPT & Claude MCP-Simulator mit Mini-Ergebniskarten
  var mcpData = isEn
    ? {
        margin: {
          q: 'What was my margin this month across all marketplaces?',
          tool: 'flipbase.read_records(sales, 2026-12) · 42 ms',
          a: 'Your margin this month is 61.0% across 118 sales.',
          type: 'margin',
        },
        stale: {
          q: 'Which items have been in stock for over 30 days?',
          tool: 'flipbase.read_records(inventory, age > 30d) · 31 ms',
          a: 'I found 2 slow-moving items. Want me to plan a Vinted relisting?',
          type: 'stale',
        },
        sale: {
          q: 'Record a Vinted sale: Vintage Sweatshirt for €39.',
          tool: 'flipbase.record_sale(sku: SW-0104, price: 39.00) · 68 ms',
          a: 'Recorded with your explicit write permission:',
          type: 'sale',
        },
      }
    : {
        margin: {
          q: 'Wie hoch war meine Marge diesen Monat über alle Marktplätze?',
          tool: 'flipbase.read_records(sales, 2026-12) · 42 ms',
          a: 'Diesen Monat liegt deine Marge bei 61,0 % aus 118 Verkäufen.',
          type: 'margin',
        },
        stale: {
          q: 'Welche Artikel liegen schon über 30 Tage im Bestand?',
          tool: 'flipbase.read_records(inventory, age > 30d) · 31 ms',
          a: 'Ich habe 2 Artikel gefunden. Soll ich dafür ein Vinted-Relisting planen?',
          type: 'stale',
        },
        sale: {
          q: 'Erfasse einen Vinted-Verkauf: Vintage Sweatshirt für 39 €.',
          tool: 'flipbase.record_sale(sku: SW-0104, price: 39.00) · 68 ms',
          a: 'Mit deiner Schreibfreigabe erfasst:',
          type: 'sale',
        },
      };

  function buildMcpVisual(type) {
    var box = document.createElement('div');
    if (type === 'margin') {
      var grid = document.createElement('div');
      grid.className = 'mcp-kpi-grid';
      var kpis = isEn
        ? [
            ['Margin', '61.0%'],
            ['Profit', '€2,940'],
            ['Sales', '118'],
          ]
        : [
            ['Marge', '61,0 %'],
            ['Gewinn', '2.940 €'],
            ['Verkäufe', '118'],
          ];
      kpis.forEach(function (pair) {
        var card = document.createElement('div');
        card.className = 'mcp-kpi';
        var label = document.createElement('span');
        label.textContent = pair[0];
        var val = document.createElement('strong');
        val.textContent = pair[1];
        card.append(label, val);
        grid.appendChild(card);
      });
      var barWrap = document.createElement('div');
      barWrap.className = 'mcp-bar-wrap';
      var barHead = document.createElement('div');
      barHead.className = 'mcp-bar-head';
      var bl = document.createElement('span');
      bl.textContent = isEn ? 'Top channel: Vinted' : 'Stärkster Kanal: Vinted';
      var br = document.createElement('strong');
      br.textContent = isEn ? '64.2%' : '64,2 %';
      barHead.append(bl, br);
      var track = document.createElement('div');
      track.className = 'mcp-bar-track';
      var fill = document.createElement('div');
      fill.className = 'mcp-bar-fill';
      fill.style.width = '64.2%';
      track.appendChild(fill);
      barWrap.append(barHead, track);
      box.style.display = 'grid';
      box.style.gap = '0.55rem';
      box.append(grid, barWrap);
      return box;
    }
    if (type === 'stale') {
      box.className = 'mcp-list';
      var rows = isEn
        ? [
            ['Nike Windbreaker · L', '37 days'],
            ['Levi’s 501 · 32/32', '32 days'],
          ]
        : [
            ['Nike Windbreaker · L', '37 Tage'],
            ['Levi’s 501 · 32/32', '32 Tage'],
          ];
      rows.forEach(function (pair) {
        var row = document.createElement('div');
        row.className = 'mcp-item-row';
        var name = document.createElement('strong');
        name.textContent = pair[0];
        var tag = document.createElement('span');
        tag.className = 'mcp-age-tag';
        tag.textContent = pair[1];
        row.append(name, tag);
        box.appendChild(row);
      });
      return box;
    }
    box.className = 'mcp-confirm-card';
    var left = document.createElement('span');
    left.textContent = isEn ? '✓ Vintage Sweatshirt · €39.00' : '✓ Vintage Sweatshirt · 39,00 €';
    var right = document.createElement('strong');
    right.className = 'tnum';
    right.textContent = isEn ? '+€25.00 (64.1%)' : '+25,00 € (64,1 %)';
    box.append(left, right);
    return box;
  }

  var mcpChat = document.getElementById('mcp-chat');
  var mcpButtons = Array.prototype.slice.call(document.querySelectorAll('[data-mcp-prompt]'));
  mcpButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      var entry = mcpData[button.dataset.mcpPrompt];
      if (!entry || !mcpChat) return;
      mcpButtons.forEach(function (candidate) {
        candidate.setAttribute('aria-pressed', String(candidate === button));
      });
      mcpChat.textContent = '';
      var q = document.createElement('div');
      q.className = 'mcp-user panel-in';
      q.textContent = entry.q;
      var tool = document.createElement('div');
      tool.className = 'mcp-tool panel-in';
      var ok = document.createElement('span');
      ok.className = 'mcp-tool-ok';
      ok.textContent = '✓';
      var tText = document.createElement('span');
      tText.textContent = entry.tool;
      tool.append(ok, tText);
      var reply = document.createElement('div');
      reply.className = 'mcp-reply panel-in';
      var text = document.createElement('span');
      text.textContent = entry.a;
      reply.append(text, buildMcpVisual(entry.type));
      mcpChat.append(q, tool, reply);
    });
  });

  // Beta-Cloud-Konten-Stepper
  var betaSeats = 1;
  var betaSeatsEl = document.getElementById('beta-seats');
  var betaPriceEl = document.getElementById('beta-price');
  var betaMinus = document.getElementById('beta-minus');
  var betaPlus = document.getElementById('beta-plus');
  var formatter = new Intl.NumberFormat(isEn ? 'en-IE' : 'de-DE', {
    style: 'currency',
    currency: 'EUR',
  });

  function updateBetaSeats() {
    if (betaSeatsEl) betaSeatsEl.textContent = String(betaSeats);
    if (betaPriceEl) betaPriceEl.textContent = formatter.format((betaSeats * 999) / 100);
    if (betaMinus) betaMinus.disabled = betaSeats <= 1;
    if (betaPlus) betaPlus.disabled = betaSeats >= 12;
  }

  if (betaMinus && betaPlus) {
    updateBetaSeats();
    betaMinus.addEventListener('click', function () {
      if (betaSeats > 1) {
        betaSeats -= 1;
        updateBetaSeats();
      }
    });
    betaPlus.addEventListener('click', function () {
      if (betaSeats < 12) {
        betaSeats += 1;
        updateBetaSeats();
      }
    });
  }

  // Feature-Detail-Modal in den Preiskarten (exakte Texte aus subscription-features.ts)
  var featureDetails = isEn
    ? {
        cloud: {
          kicker: 'Vinted cloud accounts',
          title: 'Connect Vinted accounts',
          body: 'Choose how many Vinted accounts you want to run in the cloud.',
          benefit: 'You do not need a cloud account for eBay or Kleinanzeigen.',
        },
        vinted: {
          kicker: 'Marketplace',
          title: 'Your Vinted account in Flipbase',
          body: 'Open your wardrobe, edit listings, and answer inbox messages. Each listing and thread stays clearly linked to its account.',
          benefit: 'Stay organized when managing multiple Vinted accounts.',
        },
        ebay: {
          kicker: 'Marketplace',
          title: 'Connect eBay orders with your inventory',
          body: 'Sync active listings and orders from your eBay account. Match an order to an existing sale or prepare it for recording.',
          benefit: 'Keep inventory and sales aligned without double entry.',
        },
        kleinanzeigen: {
          kicker: 'Marketplace',
          title: 'Transfer Vinted listings to Kleinanzeigen',
          body: 'Copy text and original photos from your own Vinted listing into a Kleinanzeigen draft. Requires the connected browser extension and a supported private target account.',
          benefit: 'Your photos and descriptions are ready when listing on a second channel.',
        },
        listings: {
          kicker: 'Listings',
          title: 'Create listings for your stock',
          body: 'Create a listing with title, price, description, and photos. Marketplace publishing rules apply.',
          benefit: 'Whether you create 20 or 200 listings a month, your plan price stays the same.',
        },
        relist: {
          kicker: 'Automation',
          title: 'Schedule Vinted relistings',
          body: 'Choose an existing listing and the target date for relisting. Photos, description, and price carry over and can be adjusted before publishing.',
          benefit: 'Prepare a full week of relistings in one go.',
        },
        automation: {
          kicker: 'Automation',
          title: 'Message buyers after they favorite an item',
          body: 'When someone favorites your Vinted item, Flipbase sends one of your message templates on your schedule.',
          benefit: 'Earlier favorites and existing chats are skipped.',
        },
        offers: {
          kicker: 'Automation',
          title: 'Send a discount offer after a favorite',
          body: 'Enable offers alongside your favorite messages. Flipbase sends a Vinted offer with your euro or percent discount.',
          benefit: 'For a €40 item, a 10% discount sends a €36 offer.',
        },
        inventory: {
          kicker: 'Operations',
          title: 'Manage purchases, inventory, and sales',
          body: 'Record purchase prices, locate items by SKU, and match every sale to its exact unit.',
          benefit: 'Always know what is in stock and what you earned per item.',
        },
        finance: {
          kicker: 'Accounting',
          title: 'Prepare figures for your tax advisor',
          body: 'Review sales for the selected month and export postings as a DATEV batch. Margin-taxed items (§ 25a UStG) have a dedicated journal.',
          benefit:
            'The preliminary income-surplus overview gives you a monthly check before handoff.',
        },
        photos: {
          kicker: 'AI photo studio',
          title: 'Turn product photos into model shots',
          body: 'Take a quick hanger photo and let Flipbase generate a studio model shot or swap the background.',
          benefit: 'You pick the photo for your listing. Your original stays intact.',
        },
        credits: {
          kicker: 'AI credits',
          title: 'Your monthly AI credit balance',
          body: 'A model photo costs 10 credits, a background change up to 20 credits. Unused subscription credits expire at the end of the billing period.',
          benefit: 'Separately purchased credits do not expire.',
        },
        team: {
          kicker: 'Team',
          title: 'Work together in one Flipbase account',
          body: 'Invite staff and admins by email. Everyone works with the same inventory using their own password.',
          benefit: 'Invite your tax advisor with read-only access for free on every plan.',
        },
        mcp: {
          kicker: 'AI app connection',
          title: 'Connect ChatGPT or Claude via MCP',
          body: 'Connect a compatible AI app via MCP to query inventory and sales, or record a sale once you grant write access.',
          benefit: 'You decide which data and accounts each AI app can access.',
        },
        feed: {
          kicker: 'Sourcing',
          title: 'Find new Vinted offers faster',
          body: 'Define your search filters and track newly published Vinted listings in your personal live feed.',
          benefit: 'Included in Beta, Pro, and Ultra (not in Standard).',
        },
      }
    : {
        cloud: {
          kicker: 'Vinted-Cloud-Konten',
          title: 'Vinted-Konten verbinden',
          body: 'Wähle, wie viele Vinted-Konten du in der Cloud nutzen möchtest.',
          benefit: 'Für eBay und Kleinanzeigen brauchst du kein Cloud-Konto.',
        },
        vinted: {
          kicker: 'Marktplatz',
          title: 'Dein Vinted-Konto in Flipbase',
          body: 'Öffne deinen Kleiderschrank, bearbeite Inserate und beantworte Nachrichten im Postfach. Über die Verbindung siehst du, zu welchem Konto ein Inserat oder Gespräch gehört.',
          benefit: 'Du behältst den Überblick, wenn du mehrere Vinted-Konten verwaltest.',
        },
        ebay: {
          kicker: 'Marktplatz',
          title: 'eBay-Bestellungen mit deinem Bestand verbinden',
          body: 'Verbinde dein eBay-Konto und gleiche Bestellungen und aktive Angebote ab. Eine Bestellung kannst du einem vorhandenen Verkauf zuordnen oder für die Erfassung vorbereiten.',
          benefit:
            'Verkauf und Lagerbestand lassen sich zusammenführen, ohne dieselbe Bestellung zweimal zu erfassen.',
        },
        kleinanzeigen: {
          kicker: 'Marktplatz',
          title: 'Vinted-Anzeigen für Kleinanzeigen übernehmen',
          body: 'Übernimm Text und Originalfotos eines eigenen Vinted-Inserats in einen Kleinanzeigen-Entwurf. Prüfe Zielkonto, Kategorie und Pflichtfelder vor der Veröffentlichung. Für diesen Weg brauchst du eine verbundene Erweiterung und ein unterstütztes privates Zielkonto.',
          benefit:
            'Deine Fotos und Beschreibung sind schon da, wenn du den Artikel auf einem zweiten Marktplatz anbietest.',
        },
        listings: {
          kicker: 'Inserate',
          title: 'Inserate für deinen Warenbestand erstellen',
          body: 'Lege ein Listing mit Titel, Preis, Beschreibung und Fotos an. Für die Veröffentlichung gelten die Vorgaben des jeweiligen Marktplatzes.',
          benefit:
            'Ob du im Monat 20 oder 200 Listings in Flipbase erstellst, dein Tarifpreis bleibt gleich.',
        },
        relist: {
          kicker: 'Automatisierung',
          title: 'Vinted-Listings zum Wunschtermin veröffentlichen',
          body: 'Wähle ein bestehendes Inserat und den Termin für das Relisting. Fotos, Beschreibung und Preis werden übernommen. Vor der Veröffentlichung kannst du sie anpassen.',
          benefit: 'Du kannst die Listings für die Woche in einem Durchgang vorbereiten.',
        },
        automation: {
          kicker: 'Automatisierung',
          title: 'Interessenten nach einer Favorisierung anschreiben',
          body: 'Speichert jemand deinen Vinted-Artikel als Favoriten, verschickt Flipbase eine deiner Textvorlagen. Du legst fest, wann die Nachricht ankommt.',
          benefit: 'Frühere Favorisierungen und bestehende Gespräche werden ausgelassen.',
        },
        offers: {
          kicker: 'Automatisierung',
          title: 'Nach einer Favorisierung einen Rabatt anbieten',
          body: 'Schalte das Preisangebot bei deinen Favoritennachrichten ein. Nach der Nachricht sendet Flipbase ein Vinted-Angebot mit deinem Nachlass in Euro oder Prozent.',
          benefit: 'Bei einem Artikel für 40 € ergibt ein Nachlass von 10 % ein Angebot über 36 €.',
        },
        inventory: {
          kicker: 'Warenwirtschaft',
          title: 'Einkauf, Lagerbestand und Verkauf verwalten',
          body: 'Erfasse den Einkaufspreis deiner Ware, finde Artikel über ihre SKU und ordne den Verkauf dem passenden Einzelstück zu.',
          benefit:
            'So siehst du, was noch auf Lager liegt und welchen Erlös du für einen Artikel erzielt hast.',
        },
        finance: {
          kicker: 'Buchhaltung',
          title: 'Zahlen für deine Steuerkanzlei vorbereiten',
          body: 'Prüfe deine Verkäufe im gewählten Monat und exportiere die Buchungen als DATEV-Buchungsstapel. Für differenzbesteuerte Ware kannst du ein separates Journal exportieren.',
          benefit:
            'Die vorläufige Einnahmenüberschussrechnung (EÜR) gibt dir eine Monatsübersicht zur weiteren Prüfung.',
        },
        photos: {
          kicker: 'KI-Fotostudio',
          title: 'Aus deinem Artikelfoto ein Modelbild erstellen',
          body: 'Fotografiere zum Beispiel eine Jacke auf dem Bügel. Die Bild-KI zeigt sie an einem Model. Du kannst auch den Hintergrund eines vorhandenen Fotos austauschen.',
          benefit: 'Du wählst das Bild für dein Inserat aus. Das Original bleibt erhalten.',
        },
        credits: {
          kicker: 'KI-Guthaben',
          title: 'Das monatliche KI-Guthaben deines Abos',
          body: 'Die monatlichen Credits gehören zu deinem Abo und verfallen am Ende des Abrechnungszeitraums. Separat gekaufte Credits bleiben erhalten. Ein Tragebild kostet 10 Credits, ein Hintergrundwechsel bis zu 20 Credits.',
          benefit:
            'Du kannst dein Guthaben dort einsetzen, wo es für deine Artikel am meisten bringt.',
        },
        team: {
          kicker: 'Team',
          title: 'Gemeinsam in einem Flipbase-Konto arbeiten',
          body: 'Lade Mitarbeiter und Administratoren per E-Mail in dein Konto ein. Alle arbeiten mit demselben Bestand; jede Person meldet sich mit eigenem Passwort an.',
          benefit:
            'Deine Steuerkanzlei lädst du in jedem Tarif zusätzlich kostenlos mit Lesezugriff ein.',
        },
        mcp: {
          kicker: 'KI-App-Anbindung',
          title: 'Bestand und Verkäufe aus deiner KI-App verwalten',
          body: 'Verbinde eine kompatible KI-App über MCP mit Flipbase. Frage etwa Bestandsdaten ab oder erfasse bei erteilter Schreibfreigabe einen Verkauf.',
          benefit: 'Du bestimmst, auf welche Daten und Konten deine KI-App zugreifen darf.',
        },
        feed: {
          kicker: 'Vinted-Live-Feed',
          title: 'Neue Vinted-Angebote für deinen Einkauf finden',
          body: 'Lege deinen Suchbereich fest und verfolge neu eingehende Angebote sofort im persönlichen Feed. So kannst du schneller reagieren als andere.',
          benefit: 'Während der Beta ab dem ersten Konto dabei. Regulär ab Pro enthalten.',
        },
      };

  var featureModal = document.getElementById('feature-modal');
  var featureClose = document.getElementById('feature-modal-close');
  var featureOk = document.getElementById('feature-modal-ok');
  var featureReturnFocus = null;

  function closeFeatureModal() {
    if (!featureModal || featureModal.hidden) return;
    featureModal.hidden = true;
    document.body.classList.remove('beta-dialog-open');
    if (featureReturnFocus) featureReturnFocus.focus();
  }

  function openFeatureModal(key, trigger) {
    var detail = featureDetails[key];
    if (!detail || !featureModal) return;
    featureReturnFocus = trigger;
    document.getElementById('feature-modal-kicker').textContent = detail.kicker;
    document.getElementById('feature-modal-title').textContent = detail.title;
    document.getElementById('feature-modal-body').textContent = detail.body;
    document.getElementById('feature-modal-benefit').textContent = detail.benefit;
    featureModal.hidden = false;
    document.body.classList.add('beta-dialog-open');
    if (featureClose) featureClose.focus();
  }

  document.querySelectorAll('[data-plan-info]').forEach(function (button) {
    button.addEventListener('click', function () {
      openFeatureModal(button.dataset.planInfo, button);
    });
  });

  if (featureClose) featureClose.addEventListener('click', closeFeatureModal);
  if (featureOk) featureOk.addEventListener('click', closeFeatureModal);
  if (featureModal) {
    featureModal.addEventListener('click', function (event) {
      if (event.target === featureModal) closeFeatureModal();
    });
  }
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && featureModal && !featureModal.hidden) {
      event.preventDefault();
      closeFeatureModal();
    }
  });
})();
