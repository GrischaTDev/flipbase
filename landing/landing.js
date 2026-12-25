(function () {
  var THEME_KEY = 'flipbase_landing_theme';
  var MOTION_KEY = 'flipbase_landing_motion';
  var root = document.documentElement;
  var lang = root.lang === 'en' ? 'en' : 'de';
  var isEn = lang === 'en';
  var systemLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)');
  var prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  var themeToggle = document.getElementById('theme-toggle');
  var themeButtons = Array.prototype.slice.call(document.querySelectorAll('[data-theme-choice]'));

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
      // Die Auswahl bleibt für die laufende Sitzung wirksam.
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
    if (metaTheme) metaTheme.content = resolved === 'light' ? '#f5f5f7' : '#121316';
    themeButtons.forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.themeChoice === themePreference));
    });
    if (themeToggle) {
      themeToggle.checked = resolved === 'light';
    }
  }

  applyTheme(themePreference);

  themeButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      var choice = button.dataset.themeChoice;
      savePref(THEME_KEY, choice);
      applyTheme(choice);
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

  // Sprach-Links behalten einen vorhandenen Abschnittsanker.
  document.querySelectorAll('[data-lang-switch]').forEach(function (link) {
    link.addEventListener('click', function () {
      if (window.location.hash) {
        var base = link.getAttribute('href').split('#')[0];
        link.setAttribute('href', base + window.location.hash);
      }
    });
  });

  // Rechtsseiten enden hier — sie nutzen nur den Theme-Schalter.
  var siteHeader = document.querySelector('.site-header');
  if (!siteHeader) return;

  // Globaler Pause-Schalter für Animationen
  var savedMotion = readPref(MOTION_KEY);
  var motionPaused = savedMotion === 'paused' || Boolean(prefersReduced && prefersReduced.matches);
  var motionButtons = Array.prototype.slice.call(document.querySelectorAll('[data-motion-toggle]'));

  function applyMotion() {
    root.classList.toggle('motion-paused', motionPaused);
    motionButtons.forEach(function (button) {
      button.setAttribute('aria-pressed', String(motionPaused));
      var pauseIcon = button.querySelector('[data-motion-icon="pause"]');
      var playIcon = button.querySelector('[data-motion-icon="play"]');
      var label = button.querySelector('[data-motion-label]');
      if (pauseIcon) pauseIcon.hidden = motionPaused;
      if (playIcon) playIcon.hidden = !motionPaused;
      if (label) label.textContent = motionPaused ? (isEn ? 'Play' : 'Start') : 'Pause';
    });
  }

  applyMotion();
  motionButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      motionPaused = !motionPaused;
      savePref(MOTION_KEY, motionPaused ? 'paused' : 'running');
      applyMotion();
      if (!motionPaused && !wfManual) scheduleWf();
      else clearTimeout(wfTimer);
    });
  });

  if (prefersReduced && prefersReduced.addEventListener) {
    prefersReduced.addEventListener('change', function (event) {
      if (event.matches) {
        motionPaused = true;
        applyMotion();
        clearTimeout(wfTimer);
      }
    });
  }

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

  // Maus-Spotlight auf Bento-Karten
  document.querySelectorAll('.spotlight-card').forEach(function (card) {
    card.addEventListener('pointermove', function (event) {
      var rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', event.clientX - rect.left + 'px');
      card.style.setProperty('--my', event.clientY - rect.top + 'px');
    });
  });

  // Sichtbarkeit von animierten Szenen verfolgen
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
    ['workflow-scene', 'automation-scene', 'feed-scene'].forEach(function (id) {
      var node = document.getElementById(id);
      if (node) observer.observe(node);
    });
  }

  function isSceneActive(id) {
    if (motionPaused || document.hidden) return false;
    if (id in visibleMap) return visibleMap[id];
    return true;
  }

  // 5-Schritte-Kreislauf
  var wfButtons = Array.prototype.slice.call(document.querySelectorAll('[data-wf-step]'));
  var wfPanels = Array.prototype.slice.call(document.querySelectorAll('[data-wf-panel]'));
  var wfIndex = 0;
  var wfManual = false;
  var wfTimer = null;

  function scheduleWf() {
    clearTimeout(wfTimer);
    if (wfManual || motionPaused || wfButtons.length < 2) return;
    wfTimer = setTimeout(function () {
      if (isSceneActive('workflow-scene')) setWf((wfIndex + 1) % wfButtons.length, false);
      else scheduleWf();
    }, 6500);
  }

  function setWf(index, manual) {
    wfIndex = index;
    if (manual) wfManual = true;
    wfButtons.forEach(function (button, buttonIndex) {
      var active = buttonIndex === index;
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
      var fill = button.querySelector('.wf-progress-fill');
      if (fill) {
        fill.classList.remove('is-running');
        void fill.offsetWidth;
        if (active && !wfManual && !motionPaused) fill.classList.add('is-running');
      }
      if (wfPanels[buttonIndex]) wfPanels[buttonIndex].hidden = !active;
    });
    if (!manual) scheduleWf();
    else clearTimeout(wfTimer);
  }

  if (wfButtons.length) {
    wfButtons.forEach(function (button, index) {
      button.addEventListener('click', function () {
        setWf(index, true);
      });
      button.addEventListener('keydown', function (event) {
        var next = index;
        if (event.key === 'ArrowDown' || event.key === 'ArrowRight')
          next = (index + 1) % wfButtons.length;
        else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft')
          next = (index + wfButtons.length - 1) % wfButtons.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = wfButtons.length - 1;
        else return;
        event.preventDefault();
        setWf(next, true);
        wfButtons[next].focus();
      });
    });
    setWf(0, false);
  }

  // Vinted-Automatisierungs-Sequenz & Konten-Umschalter
  var autoCards = Array.prototype.slice.call(document.querySelectorAll('[data-auto-step]'));
  var autoPips = Array.prototype.slice.call(document.querySelectorAll('[data-auto-pip]'));
  var autoPhase = 3;

  function renderAutoPhase() {
    autoCards.forEach(function (card, index) {
      var visible = index <= autoPhase;
      card.style.opacity = visible ? '1' : '0.32';
      card.style.transform = visible ? 'translateY(0)' : 'translateY(6px)';
    });
    autoPips.forEach(function (pip, index) {
      pip.classList.toggle('is-active', index === autoPhase);
    });
  }

  if (autoCards.length) {
    renderAutoPhase();
    setInterval(function () {
      if (!isSceneActive('automation-scene')) return;
      autoPhase = (autoPhase + 1) % autoCards.length;
      renderAutoPhase();
    }, 2200);
  }

  var accButtons = Array.prototype.slice.call(document.querySelectorAll('[data-acc-switch]'));
  var accLabel = document.getElementById('auto-acc-label');
  accButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      var isVintage = button.dataset.accSwitch === 'vintage';
      if (accLabel) {
        accLabel.textContent = isVintage
          ? isEn
            ? '@vintage.fund · Vintage Sweatshirt (€40.00)'
            : '@vintage.fund · Vintage Sweatshirt (40,00 €)'
          : isEn
            ? '@streetwear.drop · Heavy Hoodie (€50.00)'
            : '@streetwear.drop · Heavy Hoodie (50,00 €)';
      }
      accButtons.forEach(function (candidate) {
        candidate.setAttribute('aria-pressed', String(candidate === button));
      });
    });
  });

  // KI-Fotostudio Vorher/Nachher-Regler & Format
  var baSlider = document.getElementById('ba-slider');
  var baBefore = document.getElementById('ba-before');
  var baDivider = document.getElementById('ba-divider');
  var baFrame = document.getElementById('ba-frame');
  if (baSlider && baBefore && baDivider) {
    baSlider.addEventListener('input', function () {
      var val = Number(baSlider.value);
      baBefore.style.clipPath = 'inset(0 ' + (100 - val) + '% 0 0)';
      baDivider.style.left = val + '%';
    });
  }
  var cropButtons = Array.prototype.slice.call(document.querySelectorAll('[data-crop-ratio]'));
  cropButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      if (baFrame) baFrame.style.aspectRatio = button.dataset.cropRatio;
      cropButtons.forEach(function (candidate) {
        candidate.setAttribute('aria-pressed', String(candidate === button));
      });
    });
  });

  // ChatGPT & Claude MCP-Simulator
  var mcpData = isEn
    ? {
        margin: {
          q: 'What was my margin in November across all marketplaces?',
          tool: 'flipbase.read_records(sales, 2026-11)',
          a: 'Your November margin is 61.0% (€2,940 profit across 118 sales). Vinted led with 64.2%.',
        },
        stale: {
          q: 'Which items have been in stock for over 30 days?',
          tool: 'flipbase.read_records(inventory, age > 30d)',
          a: 'I found 4 items — including a windbreaker (37 days) and straight jeans (32 days). Want me to plan a Vinted relisting?',
        },
        sale: {
          q: 'Record a Vinted sale: Vintage Sweatshirt for €39.',
          tool: 'flipbase.record_sale(sku: SW-0104, price: 39.00)',
          a: 'Recorded with your write permission: Vintage Sweatshirt · €39.00 · +€25.00 profit (64.1% margin).',
        },
      }
    : {
        margin: {
          q: 'Wie hoch war meine Marge im November über alle Plattformen?',
          tool: 'flipbase.read_records(sales, 2026-11)',
          a: 'Im November liegt deine Marge bei 61,0 % (2.940 € Gewinn aus 118 Verkäufen). Stärkster Kanal war Vinted mit 64,2 %.',
        },
        stale: {
          q: 'Welche Artikel liegen schon über 30 Tage im Bestand?',
          tool: 'flipbase.read_records(inventory, age > 30d)',
          a: 'Ich habe 4 Artikel gefunden — u. a. Windbreaker (37 Tage) und Straight Jeans (32 Tage). Soll ich für beide ein Vinted-Relisting planen?',
        },
        sale: {
          q: 'Erfasse einen Vinted-Verkauf: Vintage Sweatshirt für 39 €.',
          tool: 'flipbase.record_sale(sku: SW-0104, price: 39.00)',
          a: 'Mit deiner Schreibfreigabe erfasst: Vintage Sweatshirt · 39,00 € · +25,00 € Gewinn (64,1 % Marge).',
        },
      };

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
      tool.textContent = entry.tool;
      var reply = document.createElement('div');
      reply.className = 'mcp-reply panel-in';
      reply.textContent = entry.a;
      mcpChat.append(q, tool, reply);
    });
  });

  // Live-Feed-Filter & Fresh-Row-Aufleuchten
  var feedRows = Array.prototype.slice.call(document.querySelectorAll('#feed-list li'));
  var feedButtons = Array.prototype.slice.call(document.querySelectorAll('[data-feed-filter]'));
  feedButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      var filter = button.dataset.feedFilter;
      feedButtons.forEach(function (candidate) {
        candidate.setAttribute('aria-pressed', String(candidate === button));
      });
      feedRows.forEach(function (row) {
        row.hidden = filter !== 'all' && row.dataset.cat !== filter;
      });
    });
  });
  if (feedRows.length) {
    setInterval(function () {
      if (!isSceneActive('feed-scene')) return;
      var first = feedRows.find(function (row) {
        return !row.hidden;
      });
      if (!first) return;
      first.classList.remove('fb-fresh-row');
      void first.offsetWidth;
      first.classList.add('fb-fresh-row');
    }, 4200);
  }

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

  // Feature-Detail-Modal in den Preiskarten
  var featureDetails = isEn
    ? {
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
        feed: {
          kicker: 'Sourcing',
          title: 'Find new Vinted offers in the live feed',
          body: 'Define your search filters and follow newly incoming listings in one feed. Open promising finds directly on Vinted.',
          benefit: 'Included in Beta, Pro, and Ultra (not in Standard).',
        },
        automation: {
          kicker: 'Automation',
          title: 'Favorite messages and automatic offers',
          body: 'When someone favorites your Vinted item, Flipbase sends one of your message templates and optionally follows up with an offer in euro or percent.',
          benefit: 'Earlier favorites and existing chats are skipped.',
        },
        credits: {
          kicker: 'AI photo studio',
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
        finance: {
          kicker: 'Accounting',
          title: 'Prepare figures for your tax advisor',
          body: 'Review sales for the selected month and export postings as a DATEV batch. Margin-taxed items (§ 25a UStG) have a dedicated journal.',
          benefit:
            'The preliminary income-surplus overview gives you a monthly check before handoff.',
        },
      }
    : {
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
        feed: {
          kicker: 'Einkauf',
          title: 'Neue Vinted-Angebote für deinen Einkauf finden',
          body: 'Lege deinen Suchbereich fest und verfolge neu eingehende Angebote im Feed. Öffne interessante Treffer, um den Artikel genauer zu prüfen.',
          benefit: 'Während der Beta ab dem ersten Konto dabei. Regulär ab Pro enthalten.',
        },
        automation: {
          kicker: 'Automatisierung',
          title: 'Favoritennachrichten & automatische Preisangebote',
          body: 'Speichert jemand deinen Vinted-Artikel als Favoriten, verschickt Flipbase eine deiner Textvorlagen und optional ein Preisangebot mit deinem Nachlass in Euro oder Prozent.',
          benefit: 'Frühere Favorisierungen und bestehende Gespräche werden ausgelassen.',
        },
        credits: {
          kicker: 'KI-Fotostudio',
          title: 'Das monatliche KI-Guthaben deines Abos',
          body: 'Die monatlichen Credits gehören zu deinem Abo und verfallen am Ende des Abrechnungszeitraums. Ein Tragebild kostet 10 Credits, ein Hintergrundwechsel bis zu 20 Credits.',
          benefit: 'Separat gekaufte Credits bleiben erhalten.',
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
          body: 'Verbinde eine kompatible KI-App über MCP mit Flipbase. Frage Bestandsdaten ab oder erfasse bei erteilter Schreibfreigabe einen Verkauf.',
          benefit: 'Du bestimmst, auf welche Daten und Konten deine KI-App zugreifen darf.',
        },
        finance: {
          kicker: 'Buchhaltung',
          title: 'Zahlen für deine Steuerkanzlei vorbereiten',
          body: 'Prüfe deine Verkäufe im gewählten Monat und exportiere die Buchungen als DATEV-Buchungsstapel. Für differenzbesteuerte Ware kannst du ein separates Journal exportieren.',
          benefit:
            'Die vorläufige Einnahmenüberschussrechnung (EÜR) gibt dir eine Monatsübersicht zur weiteren Prüfung.',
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
