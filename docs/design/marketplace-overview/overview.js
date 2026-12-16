const byId = (id) => document.getElementById(id);
const platforms = { vinted: 'Vinted', ebay: 'eBay', kleinanzeigen: 'Kleinanzeigen' };
const products = {
  shoe: {
    title: 'Fußballschuhe für Kinder',
    detail: 'Größe 34 · Blau',
    price: 18,
    description: 'Blaue Fußballschuhe in Größe 34. Leicht getragen, die Stollen sind gut erhalten.',
    photos: ['shoe', 'shoe-top'],
  },
  hoodie: {
    title: 'Zip-Hoodie aus Baumwolle',
    detail: 'Größe M · Anthrazit',
    price: 24,
    description: 'Baumwollhoodie mit durchgehendem Reißverschluss. Größe M, guter Zustand.',
    photos: ['hoodie'],
  },
  bag: {
    title: 'Tagesrucksack',
    detail: '18 Liter · Salbeigrün',
    price: 16,
    description:
      'Leichter Rucksack mit Fronttasche und gepolsterten Trägern. Fassungsvermögen 18 Liter.',
    photos: ['bag'],
  },
};
const accounts = {
  vinted: [
    {
      name: 'Nordstudio',
      handle: 'nordstudio',
      initials: 'NS',
      connection: 'Cloud',
      items: ['shoe', 'hoodie'],
      details: {
        shoe: {
          brand: 'Kipsta',
          condition: 'Sehr gut',
          published: '02.12.2026',
          views: 126,
          favorites: 12,
        },
        hoodie: {
          brand: 'Weekday',
          condition: 'Gut',
          published: '06.12.2026',
          views: 38,
          favorites: 0,
        },
      },
    },
    {
      name: 'Fundstück',
      handle: 'fundstueck',
      initials: 'FS',
      connection: 'Lokal',
      items: ['bag'],
      details: { bag: { brand: 'Quechua', condition: 'Gut', published: '04.12.2026', views: 24 } },
    },
    {
      name: 'Archiv Nord',
      handle: 'archiv.nord',
      initials: 'AN',
      connection: 'Cloud',
      blocked: true,
      items: ['bag'],
    },
    {
      name: 'Studio Zwei',
      handle: 'studio.zwei',
      initials: 'SZ',
      connection: 'Lokal',
      blocked: true,
      items: ['shoe'],
    },
  ],
  ebay: [
    {
      name: 'Nordstudio Shop',
      handle: 'nordstudio.shop',
      initials: 'NS',
      connection: 'eBay',
      details: {
        bag: { listingType: 'Festpreis', quantity: 2, watchers: 4, views: 86 },
        hoodie: { listingType: 'Auktion', quantity: 1, watchers: 0, views: null },
      },
      items: ['bag', 'hoodie'],
    },
  ],
  kleinanzeigen: [
    {
      name: 'Nordstudio Lokal',
      handle: 'nordstudio.lokal',
      initials: 'NL',
      connection: 'Lokal',
      items: ['bag', 'hoodie'],
    },
  ],
};
const categories = {
  vinted: ['Kinder · Sportschuhe', 'Kleidung · Hoodies', 'Accessoires · Rucksäcke'],
  ebay: ['Kinderschuhe · Fußballschuhe', 'Bekleidung · Kapuzenpullover', 'Taschen · Rucksäcke'],
  kleinanzeigen: [
    'Kinder · Outdoor- und Wanderschuhe',
    'Kleidung · Pullover',
    'Freizeit · Rucksäcke',
  ],
};
let platform = 'vinted';
let gallery = location.hash === '#galerie';
let expanded = 0;
const option = (value, label) => new Option(label, value);
const price = (amount) =>
  new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(amount);
const itemCount = (n) => n + ' ' + (n === 1 ? 'Inserat' : 'Inserate');
const photo = (key) => '<span class="photo ' + key + '" aria-hidden="true"></span>';
const badge = (account) =>
  account.blocked
    ? '<span class="badge blocked">Gesperrt</span>'
    : '<span class="badge">Verbunden</span>';
const transferLabel = 'Auch woanders anbieten';
const icon = (id) =>
  '<svg class="listing-icon" aria-hidden="true"><use href="#' + id + '-icon"></use></svg>';
function metric(id, value, label, period = '') {
  if (value == null) return '';
  const description = value + ' ' + label + (period ? ' (' + period + ')' : '');
  return `<span class="metric" role="group" aria-label="${description}" title="${description}">${icon(id)}<span aria-hidden="true">${value}${period ? '<span class="metric-period"> · ' + period + '</span>' : ''}</span></span>`;
}
const platformColumns = {
  vinted: ['Marke / Zustand', 'Eingestellt', 'Aufrufe', 'Favoriten'],
  ebay: ['Angebotsart', 'Verfügbar', 'Aufrufe (30 Tage)', 'Beobachter'],
  kleinanzeigen: ['Artikeldetails'],
};
function listingTable(rows) {
  const headers = [
    'Artikel',
    ...platformColumns[platform],
    'Preis',
    '<span class="sr-only">Aktion</span>',
  ];
  return `<table class="listing-list" aria-label="Inserate auf ${platforms[platform]}"><thead><tr>${headers.map((label) => '<th scope="col">' + label + '</th>').join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}
function itemView(key, accountIndex) {
  const item = products[key];
  const account = accounts[platform][accountIndex];
  const info = account.details?.[key] ?? {};
  const attributes =
    platform === 'vinted'
      ? [info.brand, item.detail, info.condition]
      : [item.detail, info.listingType];
  if (info.quantity != null) attributes.push(info.quantity + ' verfügbar');
  const facts = attributes.filter(Boolean).join(' · ');
  const published = info.published
    ? '<span class="meta">Eingestellt am ' + info.published + '</span>'
    : '';
  const counts =
    platform === 'ebay'
      ? metric('views', info.views, 'Aufrufe', '30 Tage') +
        metric('watchers', info.watchers, 'Beobachter')
      : metric('views', info.views, 'Aufrufe') + metric('favorites', info.favorites, 'Favoriten');
  const metrics = counts ? '<div class="metrics">' + counts + '</div>' : '';
  const owner = expanded === 'all' ? '<span class="meta">' + account.name + '</span>' : '';
  const details = `<h3>${item.title}</h3><div class="listing-details"><span class="meta">${facts}</span>${published}${owner}</div>`;
  const action = `<button class="transfer-action" data-item="${key}" data-owner="${accountIndex}" aria-label="${item.title} – ${transferLabel}" aria-haspopup="dialog" title="${transferLabel}">${icon('send')}</button>`;
  const amount = '<span class="price">' + price(item.price) + '</span>';
  if (gallery)
    return `<article class="gallery-card">${photo(key)}<div class="card-body">${details}${metrics}<div class="card-bottom">${amount}${action}</div></div></article>`;
  const identity = `<div class="listing-name">${photo(key)}<div><h3>${item.title}</h3>${platform !== 'kleinanzeigen' ? '<span class="meta">' + item.detail + '</span>' : ''}${owner}</div></div>`;
  let values;
  if (platform === 'vinted') {
    values = [
      [info.brand, info.condition && '<span class="meta">' + info.condition + '</span>']
        .filter(Boolean)
        .join(''),
      info.published,
      metric('views', info.views, 'Aufrufe'),
      metric('favorites', info.favorites, 'Favoriten'),
    ];
  } else if (platform === 'ebay') {
    values = [
      info.listingType,
      info.quantity,
      metric('views', info.views, 'Aufrufe', '30 Tage'),
      metric('watchers', info.watchers, 'Beobachter'),
    ];
  } else {
    values = [item.detail];
  }
  const cells = values
    .map((value, index) => {
      const label = platformColumns[platform][index];
      return `<td class="field field-${index}" data-label="${label}">${value ?? ''}</td>`;
    })
    .join('');
  return `<tr class="listing-row"><td class="article-cell">${identity}</td>${cells}<td class="price-cell">${amount}</td><td class="action-cell">${action}</td></tr>`;
}
function accountView(account, index) {
  const open = expanded === index;
  return (
    '<section class="account-section"><button class="account-line" data-expand="' +
    index +
    '" aria-expanded="' +
    open +
    '"><span class="avatar">' +
    account.initials +
    '</span><span class="identity"><span><strong>' +
    account.name +
    '</strong><span class="handle">@' +
    account.handle +
    ' · ' +
    account.connection +
    '</span></span></span><span class="row-end">' +
    badge(account) +
    '<span class="meta">' +
    itemCount(account.items.length) +
    '</span><i class="chevron" aria-hidden="true"></i></span></button>' +
    (open ? '<div class="inside" data-listings></div>' : '') +
    '</section>'
  );
}
function render() {
  const group = accounts[platform];
  byId('platforms').innerHTML = Object.entries(platforms)
    .map(
      ([id, name]) =>
        '<button class="platform-tab" role="tab" id="tab-' +
        id +
        '" data-platform="' +
        id +
        '" aria-controls="workspace" aria-selected="' +
        (id === platform) +
        '" tabindex="' +
        (id === platform ? 0 : -1) +
        '"><img alt="" src="../../../public/images/platforms/' +
        id +
        '.svg">' +
        name +
        '</button>',
    )
    .join('');
  const panel = byId('workspace');
  panel.setAttribute('aria-labelledby', 'tab-' + platform);
  const showAll = expanded === 'all';
  const allButton =
    group.filter((account) => !account.blocked).length > 1
      ? '<button class="secondary" data-all aria-pressed="' +
        showAll +
        '">Alle aktiven Inserate</button>'
      : '';
  panel.innerHTML =
    '<div class="section-title"><h2>Konten <span class="count">' +
    group.length +
    '</span></h2>' +
    allButton +
    '</div><div class="panel">' +
    group.map(accountView).join('') +
    '</div>' +
    (showAll ? '<div class="all-listings" data-listings></div>' : '');
  const listings = panel.querySelector('[data-listings]');
  if (!listings) return;
  listings.append(byId('listing-toolbar').content.cloneNode(true));
  for (const button of listings.querySelectorAll('[data-view]')) {
    button.setAttribute(
      'aria-pressed',
      String(button.dataset.view === (gallery ? 'grid' : 'list')),
    );
  }
  const visibleItems = group.flatMap((account, index) =>
    (showAll ? !account.blocked : expanded === index)
      ? account.items.map((key) => itemView(key, index))
      : [],
  );
  listings.insertAdjacentHTML(
    'beforeend',
    gallery
      ? '<div class="gallery">' + visibleItems.join('') + '</div>'
      : listingTable(visibleItems),
  );
}
function setPlatform(id) {
  platform = id;
  expanded = 0;
  render();
  byId('tab-' + id).focus();
}
byId('platforms').addEventListener('click', (event) => {
  const tab = event.target.closest('[data-platform]');
  if (tab) setPlatform(tab.dataset.platform);
});
byId('platforms').addEventListener('keydown', (event) => {
  const keys = Object.keys(platforms);
  const positions = {
    ArrowRight: (keys.indexOf(platform) + 1) % keys.length,
    ArrowLeft: (keys.indexOf(platform) + keys.length - 1) % keys.length,
    Home: 0,
    End: keys.length - 1,
  };
  if (event.key in positions) {
    event.preventDefault();
    setPlatform(keys[positions[event.key]]);
  }
});
window.addEventListener('hashchange', () => {
  gallery = location.hash === '#galerie';
  render();
});
byId('workspace').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-expand')) {
    const index = Number(button.dataset.expand);
    expanded = expanded === index ? -1 : index;
    render();
    document.querySelector('[data-expand="' + index + '"]').focus();
  } else if (button.hasAttribute('data-all')) {
    expanded = expanded === 'all' ? 0 : 'all';
    render();
    document.querySelector('[data-all]').focus();
  } else if (button.dataset.view) {
    gallery = button.dataset.view === 'grid';
    history.replaceState(null, '', gallery ? '#galerie' : '#liste');
    render();
    document.querySelector('[data-view="' + button.dataset.view + '"]').focus();
  } else if (button.dataset.item) {
    openEditor(button.dataset.item, Number(button.dataset.owner));
  }
});
const form = byId('listing-form');
const target = byId('target');
const targetAccount = byId('account');
const category = byId('category');
target.replaceChildren(...Object.entries(platforms).map(([id, label]) => option(id, label)));
let sourceAccount = null;
function refreshDestination() {
  const id = target.value;
  targetAccount.replaceChildren(
    option('', 'Konto wählen'),
    ...accounts[id]
      .filter((account) => !account.blocked && account !== sourceAccount)
      .map((account) => option(account.handle, account.name)),
  );
  if (targetAccount.options.length === 1)
    targetAccount.replaceChildren(option('', 'Kein anderes Zielkonto verfügbar'));
  category.replaceChildren(
    option('', 'Kategorie wählen'),
    ...categories[id].map((name) => option(name, name)),
  );
  const priceType = byId('price-type');
  priceType.replaceChildren(
    ...(id === 'kleinanzeigen' ? ['Festpreis', 'Verhandlungsbasis'] : ['Festpreis']).map((name) =>
      option(name, name),
    ),
  );
}
function validate() {
  byId('result').textContent = '';
  byId('review').disabled =
    !form.checkValidity() || !byId('title').value.trim() || !byId('description').value.trim();
}
function openEditor(key, owner) {
  form.reset();
  const item = products[key];
  sourceAccount = item ? accounts[platform][owner] : null;
  byId('editor-heading').textContent = item ? transferLabel : 'Inserat erstellen';
  target.value = item ? (platform === 'kleinanzeigen' ? 'vinted' : 'kleinanzeigen') : platform;
  refreshDestination();
  byId('source').innerHTML = item
    ? '<div class="source-info">' +
      item.photos.map(photo).join('') +
      '<div><strong>' +
      item.title +
      '</strong><span class="meta">' +
      platforms[platform] +
      ' · ' +
      accounts[platform][owner].name +
      '</span><span class="meta">' +
      (item.photos.length === 1 ? '1 Originalbild' : item.photos.length + ' Originalbilder') +
      '</span></div></div>'
    : '';
  byId('title').value = item?.title ?? '';
  byId('description').value = item?.description ?? '';
  byId('price').value = item?.price ?? '';
  validate();
  byId('editor').showModal();
  target.focus();
}
target.onchange = () => {
  refreshDestination();
  validate();
};
form.addEventListener('input', validate);
form.addEventListener('submit', (event) => {
  event.preventDefault();
  const messages = {
    kleinanzeigen:
      'Vorschau geprüft. Auf diesem Beispielgerät muss die Flipbase-Erweiterung zuerst installiert oder aktualisiert werden.',
    ebay: 'Vorschau geprüft. Die Veröffentlichung auf eBay ist noch offen.',
    vinted: 'Vorschau geprüft. Das Inserat wurde im Entwurf durchgespielt.',
  };
  byId('result').textContent = messages[target.value];
});
byId('close').onclick = () => byId('editor').close();
byId('create').onclick = () => openEditor();
render();
