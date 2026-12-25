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
    if (metaTheme) metaTheme.content = resolved === 'light' ? '#f5f5f7' : '#111214';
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

  // Rechtsseiten benötigen nur den Theme-Schalter.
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

  // Vinted-Feed-Bot Filter & dezentes Aufleuchten neuer Treffer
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
      if (!isSceneActive('feed-bot')) return;
      var first = feedRows.find(function (row) {
        return !row.hidden;
      });
      if (!first) return;
      first.classList.remove('fb-fresh-row');
      void first.offsetWidth;
      first.classList.add('fb-fresh-row');
    }, 4200);
  }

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

  // Automatisierung & Relisting Reiter + Sequenz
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

  // ChatGPT & Claude MCP-Simulator
  var mcpData = isEn
    ? {
        margin: {
          q: 'What was my margin this month across all marketplaces?',
          tool: 'flipbase.read_records(sales, 2026-11)',
          a: 'Your margin this month is 61.0% (€2,940 profit across 118 sales). Vinted led with 64.2%.',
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
          q: 'Wie hoch war meine Marge diesen Monat über alle Marktplätze?',
          tool: 'flipbase.read_records(sales, 2026-11)',
          a: 'Diesen Monat liegt deine Marge bei 61,0 % (2.940 € Gewinn aus 118 Verkäufen). Stärkster Kanal war Vinted mit 64,2 %.',
        },
        stale: {
          q: 'Welche Artikel liegen schon über 30 Tage im Bestand?',
          tool: 'flipbase.read_records(inventory, age > 30d)',
          a: 'Ich habe 4 Artikel gefunden — u. a. Windbreaker (37 Tage) und Straight Jeans (32 Tage). Soll ich dafür ein Vinted-Relisting planen?',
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

  // Interaktiver Cursor-Licht-Effekt auf der großen Footer-Wortmarke
  var wordmark = document.getElementById('footer-wordmark');
  if (wordmark) {
    wordmark.addEventListener('pointermove', function (event) {
      var rect = wordmark.getBoundingClientRect();
      wordmark.style.setProperty('--fx', event.clientX - rect.left + 'px');
      wordmark.style.setProperty('--fy', event.clientY - rect.top + 'px');
      wordmark.classList.add('is-lit');
    });
    wordmark.addEventListener('pointerleave', function () {
      wordmark.classList.remove('is-lit');
    });
  }
})();
