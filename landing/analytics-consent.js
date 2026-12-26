(function () {
  var measurementId = 'G-8ZMSVBRJPK';
  var consentVersion = '2026-12-12';
  var storageKey = 'flipbase_analytics_consent';
  var choiceLifetimeMs = 180 * 24 * 60 * 60 * 1000;
  var banner = document.getElementById('analytics-consent');
  if (!banner) return;
  var acceptButton = document.getElementById('analytics-accept');
  var rejectButton = document.getElementById('analytics-reject');
  var closeButton = document.getElementById('analytics-close');
  var analyticsEnabled = false;
  var journeyTrackingStarted = false;

  // Ohne gültigen Web-Datenstream gibt es weder Tracking noch eine Scheinwahl.
  if (!/^G-[A-Z0-9]+$/.test(measurementId)) return;
  // Lokale Vorschauen und die angemeldete App dürfen keine Live-Daten erzeugen.
  if (location.hostname !== 'flipbase.de' && location.hostname !== 'www.flipbase.de') return;

  function analyticsPageLocation() {
    var url = new URL(location.origin + location.pathname);
    var query = new URLSearchParams(location.search);
    var source = query.getAll('utm_source');
    var medium = query.getAll('utm_medium');
    var safeValue = /^[a-z0-9][a-z0-9_-]{0,79}$/i;

    // Nur vollständige Kampagnenangaben mit unkritischen Werten übernehmen.
    if (source.length !== 1 || medium.length !== 1) return url.href;
    if (!safeValue.test(source[0]) || !safeValue.test(medium[0])) return url.href;
    url.searchParams.set('utm_source', source[0]);
    url.searchParams.set('utm_medium', medium[0]);
    ['utm_campaign', 'utm_id'].forEach(function (name) {
      var values = query.getAll(name);
      if (values.length === 1 && safeValue.test(values[0])) url.searchParams.set(name, values[0]);
    });
    return url.href;
  }

  function analyticsPageReferrer() {
    if (!document.referrer) return '';
    try {
      var referrer = new URL(document.referrer);
      var hostname = referrer.hostname.toLowerCase();
      if (referrer.protocol !== 'https:' && referrer.protocol !== 'http:') return '';
      if (hostname === 'flipbase.de' || hostname.endsWith('.flipbase.de')) return '';
      if (hostname === 'localhost' || hostname.endsWith('.local')) return '';
      if (/^[\d.]+$/.test(hostname) || hostname.includes(':')) return '';
      // Pfad, Suchparameter und Fragment der vorherigen Website bleiben privat.
      return referrer.origin + '/';
    } catch {
      return '';
    }
  }

  function readChoice() {
    try {
      var stored = JSON.parse(localStorage.getItem(storageKey));
      var now = Date.now();
      if (stored && stored.expires > now) {
        if (stored.value === 'rejected') return 'rejected';
        if (
          stored.value === 'accepted' &&
          stored.version === consentVersion &&
          Number.isFinite(stored.chosenAt) &&
          stored.chosenAt <= now &&
          stored.expires === stored.chosenAt + choiceLifetimeMs
        )
          return 'accepted';
      }
      localStorage.removeItem(storageKey);
      return null;
    } catch {
      return null;
    }
  }

  function saveChoice(value) {
    try {
      var chosenAt = Date.now();
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          version: consentVersion,
          value: value,
          chosenAt: chosenAt,
          expires: chosenAt + choiceLifetimeMs,
        }),
      );
    } catch {
      // Eine gesperrte Speicherung verhindert die Entscheidung für diese Seite nicht.
    }
  }

  function removeAnalyticsCookies() {
    document.cookie.split(';').forEach(function (part) {
      var name = part.trim().split('=')[0];
      if (name !== '_ga' && !name.startsWith('_ga_')) return;
      ['', '; Domain=flipbase.de', '; Domain=.flipbase.de'].forEach(function (domain) {
        document.cookie = name + '=; Path=/' + domain + '; Max-Age=0; Secure; SameSite=Lax';
      });
    });
  }

  function loadAnalytics() {
    if (document.getElementById('google-analytics-script')) return;

    window['ga-disable-' + measurementId] = false;
    window.dataLayer = window.dataLayer || [];
    analyticsEnabled = true;
    gtag('consent', 'default', {
      analytics_storage: 'denied',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
    });
    gtag('consent', 'update', { analytics_storage: 'granted' });
    gtag('js', new Date());
    gtag('config', measurementId, {
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      cookie_domain: 'none',
      cookie_expires: 13 * 30 * 24 * 60 * 60,
      cookie_update: false,
      page_location: analyticsPageLocation(),
      page_referrer: analyticsPageReferrer(),
    });

    startJourneyTracking();

    var script = document.createElement('script');
    script.id = 'google-analytics-script';
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + measurementId;
    document.head.append(script);
  }

  function gtag() {
    window.dataLayer.push(arguments);
  }

  function trackEvent(name, extraParams) {
    if (!analyticsEnabled || window['ga-disable-' + measurementId]) return;
    var payload = {
      send_to: measurementId,
      page_location: analyticsPageLocation(),
      page_referrer: analyticsPageReferrer(),
      page_title: document.title,
    };
    if (extraParams && typeof extraParams === 'object') {
      Object.keys(extraParams).forEach(function (key) {
        if (extraParams[key] !== undefined && extraParams[key] !== null) {
          payload[key] = extraParams[key];
        }
      });
    }
    gtag('event', name, payload);
  }

  function resolveCtaLocation(element) {
    if (element.closest('.hero, .topic-hero')) return 'hero';
    if (element.closest('header')) return 'header';
    if (element.closest('#pricing')) return 'pricing';
    if (element.closest('.topic-cta-box')) return 'topic_cta';
    if (element.closest('footer')) return 'footer';
    return 'body';
  }

  function startJourneyTracking() {
    if (journeyTrackingStarted) return;
    journeyTrackingStarted = true;
    if (!('IntersectionObserver' in window)) return;

    var sectionEvents = {
      vergleich: 'comparison_view',
      comparison: 'comparison_view',
      'feed-bot': 'feed_bot_view',
      'ki-studio': 'ki_studio_view',
      automatisierung: 'automation_view',
      pricing: 'pricing_view',
      roadmap: 'roadmap_view',
      faq: 'faq_view',
      'beta-anmeldung': 'beta_form_view',
    };
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          var eventName = sectionEvents[entry.target.id];
          if (!eventName) return;
          trackEvent(eventName);
          observer.unobserve(entry.target);
        });
      },
      { rootMargin: '0px 0px -35% 0px' },
    );
    Object.keys(sectionEvents).forEach(function (id) {
      var section = document.getElementById(id);
      if (section) observer.observe(section);
    });
  }

  var betaCtas = new Set();
  document
    .querySelectorAll(
      '.hero-beta-cta, a[href="#beta-anmeldung"], a[href="/#beta-anmeldung"], a[href="/en/#beta-anmeldung"]',
    )
    .forEach(function (element) {
      if (betaCtas.has(element)) return;
      betaCtas.add(element);
      element.addEventListener('click', function () {
        trackEvent('beta_cta_click', { cta_location: resolveCtaLocation(element) });
      });
    });

  document
    .querySelectorAll('a[href="https://app.flipbase.de"], a[href="https://app.flipbase.de/plans"]')
    .forEach(function (link) {
      link.addEventListener('click', function () {
        var href = link.getAttribute('href') || '';
        trackEvent('app_link_click', {
          link_target: href.includes('/plans') ? 'plans' : 'app',
        });
      });
    });

  document
    .querySelectorAll(
      'a[href="/vinted-feed/"], a[href="/vinted-automatisierung/"], a[href="/ki-fotostudio/"], a[href="/reselling-software/"], a[href="/reselling-buchhaltung/"], a[href="/preise/"], a[href="/gebuehren-vergleich/"], a[href="/ebay-gebuehrenrechner/"], a[href="/ratgeber/"], a[href^="/ratgeber/"]',
    )
    .forEach(function (link) {
      link.addEventListener('click', function () {
        var slug = (link.getAttribute('href') || '').replace(/^\/|\/$/g, '');
        if (!slug) return;
        trackEvent('topic_page_click', { topic_slug: slug });
      });
    });

  document.addEventListener('flipbase:calculator-used', function (event) {
    var calcType = event && event.detail && event.detail.calculator_type;
    if (calcType !== 'platform_compare' && calcType !== 'ebay_fees') return;
    trackEvent('calculator_used', { calculator_type: calcType });
  });

  document.addEventListener('flipbase:beta-application-created', function () {
    trackEvent('generate_lead');
  });

  function updateCurrentChoice() {
    var choice = readChoice();
    document.getElementById('analytics-current-accepted').hidden = choice !== 'accepted';
    document.getElementById('analytics-current-rejected').hidden = choice !== 'rejected';
  }

  function openConsent(fromSettings) {
    updateCurrentChoice();
    banner.hidden = false;
    if (fromSettings) {
      banner.scrollTop = 0;
      banner.focus({ preventScroll: true });
    }
  }

  function closeConsent() {
    var returnFocus = banner.contains(document.activeElement);
    banner.hidden = true;
    document.getElementById('analytics-details').open = false;
    if (location.hash === '#analyse-einstellungen') {
      history.replaceState(null, '', location.pathname + location.search);
    }
    var mainHeading = document.querySelector('main h1');
    if (returnFocus && mainHeading) mainHeading.focus({ preventScroll: true });
  }

  function stopAnalytics() {
    analyticsEnabled = false;
    window['ga-disable-' + measurementId] = true;
    removeAnalyticsCookies();
  }
  function choose(value) {
    var wasActive = analyticsEnabled;
    saveChoice(value);
    closeConsent();
    if (value === 'accepted') {
      loadAnalytics();
      return;
    }
    stopAnalytics();
    if (wasActive && readChoice() === 'rejected') window.location.reload();
  }

  function restoreConsent() {
    var choice = readChoice();
    var withdrawn = analyticsEnabled && choice !== 'accepted';
    if (withdrawn) stopAnalytics();

    if (location.hash === '#analyse-einstellungen') openConsent(true);
    else if (!choice) openConsent(false);
    else {
      if (!banner.hidden) closeConsent();
      if (choice === 'accepted') loadAnalytics();
    }
    if (withdrawn) window.location.reload();
  }

  restoreConsent();
  // Beim Zurücknavigieren kann der Browser die ursprüngliche Seite samt Skripten fortsetzen.
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) restoreConsent();
  });

  window.addEventListener('storage', function (event) {
    if (event.key !== storageKey && event.key !== null) return;
    if (!banner.hidden) updateCurrentChoice();
    if (readChoice() !== 'accepted' && analyticsEnabled) {
      stopAnalytics();
      window.location.reload();
    }
  });
  window.addEventListener('hashchange', function () {
    if (location.hash === '#analyse-einstellungen') openConsent(true);
  });

  acceptButton.addEventListener('click', function () {
    choose('accepted');
  });
  rejectButton.addEventListener('click', function () {
    choose('rejected');
  });

  function dismissConsent() {
    if (readChoice() === null) choose('rejected');
    else {
      closeConsent();
      if (readChoice() === 'accepted') loadAnalytics();
    }
  }
  closeButton.addEventListener('click', dismissConsent);
  banner.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      dismissConsent();
    }
  });
})();
