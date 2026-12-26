/* Läuft vor Angular, auch wenn ein Anwendungsskript nicht geladen werden kann. */
(() => {
  let preference = 'system';
  try {
    preference = localStorage.getItem('flipbase_theme') || 'system';
  } catch {
    // Die Systemwahl funktioniert auch bei gesperrtem Browser-Speicher.
  }
  const isDark =
    preference === 'dark' ||
    (preference !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', isDark);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', isDark ? '#14161b' : '#f6f7fa');

  const screen = document.getElementById('app-startup');
  const title = document.getElementById('app-startup-title');
  const status = document.getElementById('app-startup-status');
  const retry = document.getElementById('app-startup-retry');
  if (!screen || !title || !status || !retry) return;
  const prerendered = document.documentElement.hasAttribute('data-flipbase-prerender');
  if (prerendered) screen.hidden = true;
  if (openedAfterUpdate()) showUpdate();
  let routeReady = false;
  let updatesReady = false;
  let isUpdating = false;

  const warnTimer = window.setTimeout(() => {
    if (!retry.hidden) return;
    screen.hidden = false;
    status.textContent = 'Der Start dauert länger. Bitte prüfe deine Verbindung.';
  }, 10_000);
  const failTimer = window.setTimeout(fail, 30_000);

  function fail() {
    screen.hidden = false;
    window.clearTimeout(warnTimer);
    window.clearTimeout(failTimer);
    status.textContent = 'Flipbase konnte noch nicht gestartet werden. Bitte versuche es erneut.';
    retry.hidden = false;
    screen.classList.add('fb-startup-screen--failed');
  }

  function ready() {
    if (!routeReady || !updatesReady) return;
    if (prerendered) document.querySelector('app-root')?.removeAttribute('inert');
    window.clearTimeout(warnTimer);
    window.clearTimeout(failTimer);
    window.removeEventListener('flipbase:startup-ready', routeFinished);
    window.removeEventListener('flipbase:updates-ready', updatesFinished);
    window.removeEventListener('flipbase:startup-updating', updating);
    window.removeEventListener('flipbase:startup-failed', fail);
    window.removeEventListener('error', assetFailed, true);
    screen.remove();
  }

  function routeFinished(event) {
    routeReady = true;
    // Der letzte Stand der Übersicht ist gesperrt sichtbar. Beginnt danach ein Update, kommt der
    // Startbildschirm zurück, ohne dass Eingaben verloren gehen.
    if (event.detail?.locked && !isUpdating) screen.hidden = true;
    ready();
  }
  function updatesFinished() {
    updatesReady = true;
    ready();
  }
  // Gleicher Wortlaut wie im Aktualisierungsbildschirm der App, siehe pwa-update-notice.
  function showUpdate() {
    title.textContent = 'Flipbase wird aktualisiert …';
    status.textContent = 'Deine neue Version wird geöffnet.';
  }
  function updating() {
    isUpdating = true;
    screen.hidden = false;
    showUpdate();
  }

  // Die App merkt sich vor dem Neuladen, welche Version sie gerade öffnet.
  function openedAfterUpdate() {
    try {
      const build = document.documentElement.dataset.flipbaseBuild;
      return !!build && sessionStorage.getItem('flipbase_update_target') === build;
    } catch {
      return false;
    }
  }

  function assetFailed(event) {
    if (event.target instanceof HTMLScriptElement) fail();
  }

  retry.addEventListener('click', () => window.location.reload());
  window.addEventListener('flipbase:startup-ready', routeFinished);
  window.addEventListener('flipbase:updates-ready', updatesFinished);
  window.addEventListener('flipbase:startup-updating', updating);
  window.addEventListener('flipbase:startup-failed', fail);
  window.addEventListener('error', assetFailed, true);
})();
