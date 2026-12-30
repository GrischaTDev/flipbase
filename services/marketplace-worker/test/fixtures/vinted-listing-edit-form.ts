import type { Page } from 'playwright';

interface EditFormState {
  categoryId?: number;
  shoulderWidth?: string;
  title: string;
  description: string;
  price: string;
  brand: number | null;
  size: number | null;
  condition: number | null;
  colors: number[];
  materials: number[];
  packageSize: number | null;
  photos: string[];
}

/** Fotoadressen der Testmaske; die erste ist das Titelbild. */
export const editFormPhotoUrls = [
  'https://images1.vinted.net/tc/fixtureA/f800/1788288106.webp',
  'https://images1.vinted.net/tc/fixtureB/f800/1788288107.webp',
  'https://images1.vinted.net/tc/fixtureC/f800/1788288108.webp',
] as const;

const choices = {
  brand: [
    [254956, 'Jako'],
    [317425, 'Jako-o'],
    [1, 'Gesperrte Marke'],
  ],
  size: [
    [607, '38'],
    [608, '39'],
  ],
  condition: [
    [2, 'Sehr gut'],
    [3, 'Gut'],
  ],
  color: [
    [1, 'Blau'],
    [2, 'Gelb'],
    [3, 'Rot'],
  ],
  material: [
    [149, 'Acryl'],
    [150, 'Wolle'],
  ],
} as const;
/** Marken, die Vinted erst über die Suche anzeigt. */
const searchableBrands = [[4242, 'Levi’s']] as const;
/** Zweite Größengruppe; wie bei Damenjeans erst nach Umschalten sichtbar. */
const euSizes = [
  [1944, 'EU 38'],
  [1945, 'EU 40'],
] as const;

/** Synthetische Bearbeitungsmaske mit eigenem Speicherstand; keine Anfrage verlässt den Test. */
export async function createVintedListingEditFormFixture(
  page: Pick<Page, 'route'> & Partial<Pick<Page, 'context'>>,
  options: {
    categoryChange?: boolean;
    /** Kategorie 2739 ist erst über den Katalogzweig #catalog-1193 erreichbar (ohne Suchfeld). */
    categoryChangeTree?: boolean;
    /** Blendet nach Kategoriewechsel Paketgrößen kurz aus und leert Marke/Größe/Zustand wie bei Vinteds Nachladen. */
    categoryReloadDelayMs?: number;
    foreign?: boolean;
    missingAiPhoto?: boolean;
    missingBump?: boolean;
    bumpChecked?: boolean;
    unknownCheckbox?: boolean;
    ignoreSave?: boolean;
    /** Bestehender Preis wird beim Fokussieren in Vinteds Eingabeformat gebracht. */
    formatPriceOnFocus?: boolean;
    saveResponseDelayMs?: number;
    noSaveNavigation?: boolean;
    state?: Partial<EditFormState>;
    /** So viele Ablagen eines gezogenen Fotos bleiben ohne Wirkung. */
    ignoredPhotoDrops?: number;
    /**
     * Was Vinteds Abfrage des Inserats liefert: den vollen gespeicherten Stand (Standard), nur
     * Kennung und Kategorie, oder Fotos unter Adressen, die nicht zum Raster passen.
     */
    itemApi?: 'full' | 'reference' | 'foreign-photo-urls';
    /** Die Inseratabfrage kann dieselben Fotos in einer anderen CDN-Variante liefern. */
    itemPhotoUrls?: ReadonlyMap<string, string>;
    /** Lokale Blob-Vorschauen mit separatem Vinted-Upload. null bedeutet HTTP 200 ohne Bildbeleg. */
    directPhotoFolders?: readonly (string | null)[];
    /** Vinted liefert den gespeicherten Titel normalisiert zurück, zum Beispiel ohne doppelte Leerzeichen. */
    itemApiTitle?: string;
    modernControls?: boolean;
    /** Die Markenliste bietet eine Suche; gesuchte Marken erscheinen erst nach der Eingabe. */
    brandSearch?: boolean;
    /** Größen in zwei Gruppen mit Umschaltknöpfen wie am 06.11.2026 beobachtet. */
    sizeGroups?: boolean;
    /**
     * Die Maske speichert wie Vinted über PUT an die Inseratschnittstelle. `saved` antwortet mit
     * dem gespeicherten Inserat, `photos-only` mit dessen Fotos, `acknowledged` ohne Artikeldaten
     * und `rejected` mit einem Fehlerstatus.
     */
    saveApi?: 'saved' | 'photos-only' | 'acknowledged' | 'rejected';
    /** Vinteds lesende Abfrage zeigt weiter den Stand vor dem Speichern (verzögerter Lesestand). */
    staleItemReads?: boolean;
  } = {},
) {
  let saves = 0,
    uploads = 0,
    writes = 0,
    listOpens = 0,
    itemReads = 0,
    pendingSave = false,
    readsDuringSave = 0;
  let formGeneration = 0;
  const controlTestIds = {
    category: 'catalog-select-dropdown-input',
    brand: 'brand-select-dropdown-input',
    size: 'category-size-single-grid-input',
    condition: 'category-condition-single-list-input',
    color: 'color-select-dropdown-input',
    material: 'category-material-multi-list-input',
  } as const;
  const controlLabels = {
    category: 'Kategorie',
    brand: 'Marke',
    size: 'Größe',
    condition: 'Zustand',
    color: 'Farbe',
    material: 'Material',
  } as const;
  let state: EditFormState = {
    title: 'Meine Schuhe',
    description: 'Sehr gut erhalten.',
    price: '20,50 €',
    brand: 254956,
    size: 607,
    condition: 2,
    colors: [1, 2],
    materials: [149],
    packageSize: 2,
    photos: [editFormPhotoUrls[0]],
    ...options.state,
  };
  const initialState = state;
  const photoIds = new Map(
    [...new Set([...editFormPhotoUrls, ...initialState.photos])].map((url, index) => [
      url,
      5000 + index,
    ]),
  );
  /** Wie bei Vinted erhält ein neu hochgeladenes Foto beim Speichern eine neue Kennung. */
  const photoId = (url: string) => {
    if (!photoIds.has(url)) photoIds.set(url, 5000 + photoIds.size);
    return photoIds.get(url);
  };
  const option = (
    field: keyof typeof choices,
    role: 'radio' | 'checkbox',
    selected: readonly (number | null)[],
  ) =>
    choices[field]
      .map(([id, label]) => {
        const identifier =
          field === 'size'
            ? `data-testid="size-group-31-grid-option-${id}"`
            : `id="${field}-${id}"`;
        return `<div role="${role}" ${identifier} aria-label="${label}" aria-checked="${selected.includes(id)}"${field === 'brand' && id === 1 ? ' aria-disabled="true"' : ''}>${label}</div>`;
      })
      .join('');
  const label = (field: keyof typeof choices, selected: readonly (number | null)[]) =>
    choices[field]
      .filter(([id]) => selected.includes(id))
      .map(([, text]) => text)
      .join(', ');
  /** Aufbau wie am 12.10.2026 an Vinteds Schnittstelle gemessen (nur Feldnamen und Typen). */
  const itemBody = (source: EditFormState) => {
    const price = /^([0-9]+)(?:[,.]([0-9]{1,2}))?/.exec(source.price.split('€').join('').trim());
    const brand = [...choices.brand, ...searchableBrands].find(([id]) => id === source.brand);
    return {
      code: 0,
      item: {
        id: 98765,
        catalog_id: source.categoryId ?? 2738,
        title: options.itemApiTitle ?? source.title,
        description: source.description,
        price: {
          amount: price ? price[1] + '.' + (price[2] ?? '0') : '0',
          currency_code: 'EUR',
        },
        brand_id: source.brand,
        brand_dto: brand ? { id: brand[0], title: brand[1] } : null,
        color1_id: source.colors[0] ?? null,
        color2_id: source.colors[1] ?? null,
        package_size_id: source.packageSize,
        item_attributes: [
          { code: 'size', ids: source.size === null ? [] : [source.size] },
          { code: 'condition', ids: source.condition === null ? [] : [source.condition] },
          { code: 'material', ids: source.materials },
        ],
        photos: source.photos.map((photoUrl, index) => {
          const address =
            options.itemApi === 'foreign-photo-urls'
              ? 'https://images1.vinted.net/other/' + index + '.webp'
              : (options.itemPhotoUrls?.get(photoUrl) ?? photoUrl);
          return {
            id: photoId(photoUrl),
            url: address.includes('?') ? address : address + '?s=fixture',
            full_size_url: address,
            thumbnails: [{ type: 'thumb310', url: address }],
            is_main: index === 0,
          };
        }),
      },
    };
  };
  await (page.context?.() ?? page).route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v2/users/current')
      return route.fulfill({
        json: { user: { id: options.foreign ? '456' : '123', login: 'fixture' } },
      });
    if (url.pathname === '/images/public/api/v2/images' && route.request().method() === 'POST') {
      const id = options.directPhotoFolders?.[uploads];
      uploads++;
      return route.fulfill({
        headers: { 'Access-Control-Allow-Origin': 'https://www.vinted.de' },
        json: id ? { id, user_id: 123, signature: 'fixture' } : {},
      });
    }
    // Wie bei Vinted: Die Bearbeitungsmaske erhält das Inserat mit seiner Kategorie hierüber.
    if (url.pathname === '/api/v2/item_upload/items/98765' && route.request().method() === 'PUT') {
      saves++;
      writes++;
      pendingSave = true;
      if (options.saveResponseDelayMs)
        await new Promise((resolve) => setTimeout(resolve, options.saveResponseDelayMs));
      pendingSave = false;
      if (options.saveApi === 'rejected')
        return route.fulfill({ status: 422, json: { code: 99, message: 'invalid' } });
      if (!options.ignoreSave) state = JSON.parse(route.request().postData()!) as EditFormState;
      if (options.saveApi === 'acknowledged') return route.fulfill({ status: 204 });
      const saved = itemBody(state);
      return route.fulfill({
        json:
          options.saveApi === 'photos-only'
            ? { code: 0, item: { id: saved.item.id, photos: saved.item.photos } }
            : saved,
      });
    }
    if (url.pathname === '/api/v2/item_upload/items/98765') {
      itemReads++;
      if (options.itemApi === 'reference')
        return route.fulfill({
          json: { item: { id: 98765, catalog_id: state.categoryId ?? 2738 }, code: 0 },
        });
      return route.fulfill({ json: itemBody(options.staleItemReads ? initialState : state) });
    }
    if (url.pathname === '/fixture/list-open') {
      listOpens++;
      return route.fulfill({ json: { ok: true } });
    }
    if (url.hostname.endsWith('.vinted.net'))
      return route.fulfill({
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAADklEQVQIW2NkgAJGGAMAAC0AA7HLAIQAAAAASUVORK5CYII=',
          'base64',
        ),
      });
    if (route.request().method() !== 'GET') writes++;
    if (url.pathname === '/fixture/save') {
      saves++;
      pendingSave = true;
      if (options.saveResponseDelayMs)
        await new Promise((resolve) => setTimeout(resolve, options.saveResponseDelayMs));
      pendingSave = false;
      if (!options.ignoreSave) state = JSON.parse(route.request().postData()!) as EditFormState;
      return route.fulfill({ json: { ok: true } });
    }
    if (url.pathname !== '/items/98765/edit')
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>Inserat</h1>' });
    if (pendingSave) readsDuringSave++;
    const prefix = `fixture-edit-form-${++formGeneration}`;
    const controlIds = Object.fromEntries(
      Object.keys(controlTestIds).map((field) => [
        field,
        options.modernControls ? `${prefix}-${field}` : field,
      ]),
    );
    const selectedIds = {
      category: [state.categoryId ?? 2738],
      brand: [state.brand],
      size: [state.size],
      condition: [state.condition],
      color: state.colors,
      material: state.materials,
    };
    const selectionControls = Object.entries(controlTestIds)
      .map(([field, testId]) => {
        const selected = selectedIds[field as keyof typeof selectedIds];
        const text =
          field === 'category'
            ? state.categoryId === 2739
              ? 'Wanderschuhe'
              : 'Fußballschuhe'
            : label(field as keyof typeof choices, selected);
        return options.modernControls
          ? `<label for="${controlIds[field]}">${controlLabels[field as keyof typeof controlLabels]}</label><button type="button" id="${controlIds[field]}" data-testid="${testId}">${text}</button><input name="${field}" value="${selected.filter((value) => value !== null).join(',')}">`
          : `<input id="${field}" readonly value="${text}">`;
      })
      .join('');
    const contentControls = options.modernControls
      ? `<label for="${prefix}-title">Titel</label><input name="title" id="${prefix}-title" value="${state.title}"><label for="${prefix}-description">Beschreibung</label><textarea name="description" id="${prefix}-description">${state.description}</textarea><label for="${prefix}-price">Preis</label><input name="price" id="${prefix}-price" value="${state.price}">`
      : `<input name="title" value="${state.title}"><textarea name="description">${state.description}</textarea><input name="price" value="${state.price}">`;
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<main id="content">
      <input name="photos" type="file" accept="image/jpeg,image/png">
      ${contentControls}
      ${state.shoulderWidth === undefined ? '' : `<input type="number" id="shoulder_width" value="${state.shoulderWidth}">`}
      ${options.missingAiPhoto ? '' : '<input id="ai_photo" type="checkbox">'}${options.missingBump ? '' : `<input id="bump" type="checkbox"${options.bumpChecked ? ' checked' : ''}>`}${options.unknownCheckbox ? '<input id="boost" type="checkbox">' : ''}
      ${selectionControls}
      <div id="category-options" hidden>${options.categoryChange ? `<input id="catalog-search-input"><div role="radio" id="catalog-search-2739-result" aria-label="Wanderschuhe" aria-checked="${state.categoryId === 2739}">Wanderschuhe</div>` : ''}<div role="radio" id="catalog-suggestion-2738" aria-checked="false"><span class="web_ui__Cell__title">Fußballschuhe</span></div><div role="button" id="catalog-1193">Kinder</div>${options.categoryChangeTree ? `<div id="category-tree-leaves" hidden><div role="radio" id="catalog-2739" aria-label="Wanderschuhe" aria-checked="${state.categoryId === 2739}">Wanderschuhe</div></div>` : ''}</div>
      <div id="brand-options" hidden>${options.brandSearch ? '<input id="brand-search-input" data-testid="brand-search--input">' : ''}${option('brand', 'radio', [state.brand])}</div>
      <div id="size-options" hidden>${
        options.sizeGroups
          ? (() => {
              const euActive = euSizes.some(([id]) => id === state.size);
              const eu = euSizes
                .map(
                  ([id, text]) =>
                    `<div role="checkbox" data-testid="size-group-82-grid-option-${id}" aria-label="${text}" aria-checked="${state.size === id}">${text}</div>`,
                )
                .join('');
              return `<button type="button" class="web_ui__Chip__chip" data-group="31"${euActive ? '' : ' aria-pressed="true"'}>Schuhe</button><button type="button" class="web_ui__Chip__chip" data-group="82"${euActive ? ' aria-pressed="true"' : ''}>EU</button><div data-size-group="31"${euActive ? ' hidden' : ''}>${option('size', 'checkbox', [state.size])}</div><div data-size-group="82"${euActive ? '' : ' hidden'}>${eu}</div>`;
            })()
          : option('size', 'checkbox', [state.size])
      }</div>
      <div id="condition-options" hidden>${option('condition', 'radio', [state.condition])}</div>
      <div id="color-options" hidden>${option('color', 'checkbox', state.colors)}</div>
      <div id="material-options" hidden><div role="checkbox" id="material-suggestion-298" aria-checked="false">Wildleder</div>${option('material', 'checkbox', state.materials)}</div>
      ${[2, 3].map((id) => `<button type="button" id="package-size-${id}">${id === 2 ? 'Mittel' : 'Groß'}</button><label><input type="radio" id="package_type_selector_${id}" aria-labelledby="package-size-${id}"${state.packageSize === id ? ' checked' : ''}></label>`).join('')}
      <div data-testid="media-upload-grid" style="display:flex;gap:8px;user-select:none"></div>
      <button type="button" id="save">Speichern</button>
      </main><script>
      let photos=${JSON.stringify(state.photos)};
      const grid=document.querySelector('[data-testid=media-upload-grid]');
      let dragged=null,start=null,active=false,hold=null,ignoredDrops=${options.ignoredPhotoDrops ?? 0};
      const renderPhotos=()=>{
        grid.innerHTML=photos.map((url,index)=>'<div class="photo-box" style="position:relative;width:80px;height:80px"><div role="button" tabindex="0" aria-roledescription="sortable" data-index="'+index+'" style="width:80px;height:80px;cursor:grab"><div data-testid="image-wrapper-'+index+'"><img draggable="false" style="width:80px;height:80px;pointer-events:none" src="'+url+'"></div></div><button type="button" style="position:absolute;top:0;right:0" data-testid="media-select-grid-delete-button-'+index+'" aria-label="Ausgewähltes Foto entfernen">x</button></div>').join('');
        grid.querySelectorAll('[data-testid^=media-select-grid-delete-button-]').forEach((button,index)=>button.onclick=()=>{photos=photos.filter((_,position)=>position!==index);renderPhotos();});
        grid.querySelectorAll('[aria-roledescription=sortable]').forEach(node=>node.onpointerdown=event=>{dragged=Number(node.dataset.index);start=[event.clientX,event.clientY];active=false;clearTimeout(hold);hold=setTimeout(()=>{active=true;},250);});
      };
      // Bewusst strenger als gemessen: Welche Bedingung der Ziehrahmen der echten Maske stellt, ist
      // nicht bekannt. Hier zählt ein Zug nur nach kurzem Halten ohne Bewegung und mit erkennbarem Weg.
      document.onpointermove=event=>{
        if(dragged===null||active) return;
        if(Math.hypot(event.clientX-start[0],event.clientY-start[1])>5){clearTimeout(hold);dragged=null;}
      };
      document.onpointerup=event=>{
        clearTimeout(hold);
        if(dragged===null) return;
        const from=dragged,held=active,moved=Math.hypot(event.clientX-start[0],event.clientY-start[1]);
        dragged=null;active=false;
        const target=document.elementFromPoint(event.clientX,event.clientY)?.closest('.photo-box');
        if(!held||!target||moved<8) return;
        if(ignoredDrops-->0) return;
        const to=[...grid.children].indexOf(target);
        if(to<0||to===from) return;
        const [photo]=photos.splice(from,1);photos.splice(to,0,photo);renderPhotos();
      };
      renderPhotos();
      // Hochgeladene Dateien erscheinen nach kurzer Verarbeitung mit neuer Adresse am Ende.
      window.fixtureUploads=[];
      const uploadedPhotos = new Map();
      document.querySelector('[name=photos]').onchange=async event=>{
        for(const file of event.target.files){
          const number=window.fixtureUploads.push({name:file.name,type:file.type,size:file.size});
          if (${!!options.directPhotoFolders}) {
            const preview=URL.createObjectURL(file);
            photos.push(preview);
            renderPhotos();
            const body=new FormData();
            body.append('photo_type','item');
            body.append('stream',file,'edited.jpg');
            const receipt=await (await fetch('https://api.vinted.de/images/public/api/v2/images',{method:'POST',body})).json();
            if(receipt.id) uploadedPhotos.set(preview,'https://images1.vinted.net/tc/'+receipt.id+'/f800/'+(1788289000+number)+'.webp?s='+'a'.repeat(40));
            continue;
          }
          setTimeout(()=>{photos.push('https://images1.vinted.net/tc/upload'+number+'/f800/'+(1788289000+number)+'.webp');renderPhotos();},200);
        }
        event.target.value='';
      };
      // Am 25.10.2026 an der echten Bearbeitungsmaske beobachtet: Beim Fokussieren erscheint der
      // bisherige Preis mit Dezimalpunkt, beim Verlassen wieder mit Komma und Eurozeichen.
      // Die nächste Frame-Darstellung bildet das beobachtete Zurücksetzen bei direktem fill nach.
      const priceInput=document.querySelector('[name=price]');
      if (${Boolean(options.formatPriceOnFocus)}) priceInput.onfocus=()=>{
        const previous=priceInput.value.split('€').join('').trim().replace(',','.');
        // Der beobachtete Fokuswechsel rendert den bisherigen Preis nach Beginn der Eingabe erneut.
        requestAnimationFrame(()=>{priceInput.value=previous;});
      };
      priceInput.onblur=()=>{
        const match=/^([0-9]+)(?:[,.]([0-9]{1,2}))?$/.exec(priceInput.value.split('€').join('').trim());
        if(match) priceInput.value=match[1]+','+(match[2]||'').padEnd(2,'0')+' €';
      };
      const names=['category','brand','size','condition','color','material'];
      const controlIds=${JSON.stringify(controlIds)};
      const modernControls=${!!options.modernControls};
      const control=name=>document.getElementById(controlIds[name]);
      const multiple=['color','material'];
      const hide=()=>names.forEach(name=>document.querySelector('#'+name+'-options').hidden=true);
      const options=name=>[...document.querySelectorAll('#'+name+'-options [role]')];
      const selected=name=>options(name).filter(node=>node.getAttribute('aria-checked')==='true');
      const identifier=node=>Number(/([0-9]+)(?:-result)?$/.exec(node.id||node.dataset.testid)[1]);
      const reflect=name=>{
        const selectedOptions=selected(name);
        if(modernControls){
          control(name).textContent=selectedOptions.map(entry=>entry.getAttribute('aria-label')||entry.textContent).join(', ');
          document.querySelector('input[name="'+name+'"]').value=selectedOptions.map(identifier).join(',');
        }else control(name).value=selectedOptions.map(entry=>entry.getAttribute('aria-label')).join(', ');
      };
      names.forEach(name=>{
        control(name).onclick=()=>{
          fetch('/fixture/list-open');hide();document.querySelector('#'+name+'-options').hidden=false;
          if(name==='category'&&${!!options.categoryChangeTree}){
            document.getElementById('catalog-1193').hidden=false;
            document.getElementById('category-tree-leaves').hidden=true;
          }
        };
        if(name==='category'){
          if(${!!options.categoryChangeTree}){
            document.getElementById('catalog-1193').onclick=()=>{
              document.getElementById('catalog-1193').hidden=true;
              document.getElementById('category-tree-leaves').hidden=false;
            };
          }
          if(modernControls) options(name).filter(node=>node.getAttribute('role')==='radio').forEach(node=>node.onclick=()=>{
            options(name).forEach(other=>other.setAttribute('aria-checked','false'));
            node.setAttribute('aria-checked','true');
            const width=document.getElementById('shoulder_width');
            if(width) width.value='';
            if(${Number(options.categoryReloadDelayMs ?? 0)}>0){
              for(const cleared of ['brand','size','condition']){
                options(cleared).forEach(other=>other.setAttribute('aria-checked','false'));
                reflect(cleared);
              }
              const pkgNodes=[...document.querySelectorAll('[id^="package-size-"],label:has(input[id^="package_type_selector_"])')];
              pkgNodes.forEach(el=>el.hidden=true);
              setTimeout(()=>pkgNodes.forEach(el=>el.hidden=false),${Number(options.categoryReloadDelayMs ?? 0)});
            }
            reflect(name);hide();
          });
          return;
        }
        options(name).forEach(node=>node.onclick=()=>{
          if(node.getAttribute('aria-disabled')==='true') return;
          const checked=node.getAttribute('aria-checked')==='true';
          if(!multiple.includes(name)) options(name).forEach(other=>other.setAttribute('aria-checked','false'));
          node.setAttribute('aria-checked',multiple.includes(name)?String(!checked):'true');
          reflect(name);
          if(!multiple.includes(name)) hide();
        });
      });
      const brandSearch=document.querySelector('#brand-search-input');
      if(brandSearch) brandSearch.oninput=()=>{
        for(const [id,label] of ${JSON.stringify(searchableBrands)}){
          if(!label.toLowerCase().includes(brandSearch.value.trim().toLowerCase())||document.getElementById('brand-'+id)) continue;
          const node=document.createElement('div');
          node.id='brand-'+id;node.setAttribute('role','radio');node.setAttribute('aria-label',label);node.setAttribute('aria-checked',String(id===${JSON.stringify(state.brand)}));node.textContent=label;
          node.onclick=()=>{options('brand').forEach(other=>other.setAttribute('aria-checked','false'));node.setAttribute('aria-checked','true');reflect('brand');hide();};
          document.querySelector('#brand-options').append(node);
        }
      };
      document.querySelectorAll('#size-options .web_ui__Chip__chip').forEach(chip=>chip.onclick=()=>{
        document.querySelectorAll('#size-options .web_ui__Chip__chip').forEach(other=>other.toggleAttribute('aria-pressed',other===chip));
        if(chip.hasAttribute('aria-pressed')) chip.setAttribute('aria-pressed','true');
        document.querySelectorAll('#size-options [data-size-group]').forEach(group=>group.hidden=group.dataset.sizeGroup!==chip.dataset.group);
      });
      document.onkeydown=event=>{if(event.key==='Escape')hide();};
      [2,3].forEach(id=>document.querySelector('#package-size-'+id).onclick=()=>[2,3].forEach(other=>document.querySelector('#package_type_selector_'+other).checked=other===id));
      document.querySelector('#save').onclick=async()=>{
        const one=name=>selected(name).map(identifier)[0]??null;
        await fetch(${options.saveApi ? "'/api/v2/item_upload/items/98765'" : "'/fixture/save'"},{method:${options.saveApi ? "'PUT',headers:{'Content-Type':'application/json'}" : "'POST'"},body:JSON.stringify({
          ${options.categoryChange || options.categoryChangeTree ? "categoryId:one('category')," : ''}
          ${state.shoulderWidth === undefined ? '' : "shoulderWidth:document.getElementById('shoulder_width').value,"}
          title:document.querySelector('[name=title]').value,description:document.querySelector('[name=description]').value,price:document.querySelector('[name=price]').value,
          brand:one('brand'),size:one('size'),condition:one('condition'),colors:selected('color').map(identifier),materials:selected('material').map(identifier),
          packageSize:[2,3].find(id=>document.querySelector('#package_type_selector_'+id).checked)??null,photos:photos.map(url=>uploadedPhotos.get(url)??url)})});
        ${options.noSaveNavigation ? '' : "location.href='/items/98765';"}
      };
      </script>`,
    });
  });
  return {
    saves: () => saves,
    uploads: () => uploads,
    readsDuringSave: () => readsDuringSave,
    writes: () => writes,
    state: () => state,
    formLoads: () => formGeneration,
    /** Wie oft eine Auswahlliste der Maske geöffnet wurde. */
    listOpens: () => listOpens,
    /** Wie oft Vinteds Abfrage des Inserats aufgerufen wurde. */
    itemReads: () => itemReads,
  };
}
