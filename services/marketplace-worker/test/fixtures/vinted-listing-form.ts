import type { Page } from 'playwright';
export async function createVintedListingFormFixture(
  page: Pick<Page, 'route' | 'goto'>,
  options: {
    cached?: boolean;
    unknown?: boolean;
    disabledSize?: boolean;
    hiddenPackage?: boolean;
    publishing?: boolean;
    localPreview?: boolean;
    directUpload?: boolean;
    savedPrice?: string;
    savedMain?: boolean;
    active?: boolean;
    noSaveNavigation?: boolean;
    saveRedirect?: 'profile' | 'foreign_profile' | 'other_item';
    saveResponse?: unknown;
    formReceipt?: 'fresh' | 'stale' | 'missing_session' | 'ambiguous';
    changeSavedPhoto?: boolean;
    saveStatus?: number;
    saveContentType?: string;
    lostSaveResponse?: boolean;
    /** Adresse, an die die Maske speichert; Dienst und Pfad haben bei Vinted schon gewechselt. */
    saveAddress?: string;
    uploadedPhotoFolders?: readonly string[];
    brandSearch?: 'matching' | 'wrong_label' | 'custom_only';
    brandSearchStartsEmpty?: boolean;
    brandSearchPortal?: boolean;
    colorGrid?: boolean;
    scarfCategories?: 'split' | 'shared';
    categoryLoadingDelayMs?: number;
    brandLoadingDelayMs?: number;
    brandChoicesDelayMs?: number;
    nativePackage?: boolean;
    modernControls?: boolean;
    measuredSweater?: boolean;
  } = {},
) {
  let writes = 0,
    account = '123',
    savedBody: string | null = null,
    uploads = 0,
    saves = 0;
  let formGeneration = 0;
  // Vinteds Skript lenkt die Formularaufrufe auf diesen Dienst um.
  const saveAddress = new URL(
    options.saveAddress ?? 'https://core.vinted.de/api/v2/item_upload/items',
    'https://www.vinted.de',
  ).href;
  const controlTestIds = {
    category: 'catalog-select-dropdown-input',
    brand: 'brand-select-dropdown-input',
    size: 'category-size-single-grid-input',
    condition: 'category-condition-single-list-input',
    color: 'color-select-dropdown-input',
    material: 'category-material-multi-list-input',
    ...(options.scarfCategories === 'shared'
      ? { accessory_department: 'category-accessory_department-single-list-input' }
      : {}),
  } as const;
  const controlLabels = {
    category: 'Kategorie',
    brand: 'Marke',
    size: 'Größe',
    condition: 'Zustand',
    color: 'Farbe',
    material: 'Material',
    accessory_department: 'Zielgruppe',
  } as const;
  const brandQueries: string[] = [];
  const uploadedFileNames: string[] = [];
  const listingTitle = options.measuredSweater
    ? 'Nike Wollpullover'
    : options.scarfCategories
      ? 'Schal'
      : 'Jacke';
  await page.route('**/*', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v2/users/current')
      return route.fulfill({ json: { user: { id: account, login: 'fixture' } } });
    if (new URL(route.request().url()).hostname === 'images1.vinted.net')
      return route.fulfill({
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAADklEQVQIW2NkgAJGGAMAAC0AA7HLAIQAAAAASUVORK5CYII=',
          'base64',
        ),
      });
    if (path === '/fixture/brand-search') {
      brandQueries.push(new URL(route.request().url()).searchParams.get('query') ?? '');
      return route.fulfill({ json: { ok: true } });
    }
    if (savedBody && path === '/items/456/edit')
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: savedBody });
    if (route.request().method() !== 'GET') writes++;
    if (path === '/images/public/api/v2/images') {
      uploads++;
      return route.fulfill({
        headers: { 'Access-Control-Allow-Origin': 'https://www.vinted.de' },
        json: {
          id: options.uploadedPhotoFolders![uploads - 1],
          user_id: account,
          signature: 'test',
          created_at: new Date().toISOString(),
        },
      });
    }
    if (path === '/fixture/photo' || path === '/api/v2/photos') {
      uploads++;
      uploadedFileNames.push(new URL(route.request().url()).searchParams.get('name') ?? '');
      return route.fulfill({
        json: {
          id: uploads,
          url: `https://images1.vinted.net/tc/${options.uploadedPhotoFolders?.[uploads - 1] ?? 'fixtureAsset' + (uploads === 1 ? '' : uploads)}/f800/1788288106.webp`,
        },
      });
    }
    if (route.request().url() === saveAddress && route.request().method() === 'POST') {
      saves++;
      savedBody = route.request().postData()!;
      if (options.changeSavedPhoto)
        savedBody = savedBody.replaceAll(
          '/' + options.uploadedPhotoFolders![0] + '/',
          '/' + 'x'.repeat(33) + '/',
        );
      if (options.savedMain)
        savedBody = savedBody
          .replace('<div id="content">', '<main>')
          .replace('</div><script>', '</main><script>');
      if (options.savedPrice)
        savedBody = savedBody.replace('value="12,00"', 'value="' + options.savedPrice + '"');
      if (options.lostSaveResponse) return route.abort();
      const url =
        options.saveRedirect === 'profile'
          ? '/member/123'
          : options.saveRedirect === 'foreign_profile'
            ? '/member/124'
            : options.saveRedirect === 'other_item'
              ? '/items/457-fixture'
              : '/items/456-fixture';
      return route.fulfill({
        status: options.saveStatus ?? 200,
        headers: { 'Access-Control-Allow-Origin': 'https://www.vinted.de' },
        contentType: options.saveContentType ?? 'application/json',
        json:
          options.saveResponse === undefined ? { item: { id: 456 }, url } : options.saveResponse,
      });
    }
    if (route.request().method() === 'GET' && path.startsWith('/api/v2/'))
      return route.fulfill({ status: 404, json: {} });
    if (path === '/member/123')
      return route.fulfill({
        contentType: 'text/html',
        body: `<div id="content"><a href="/settings/profile">Profil bearbeiten</a><button data-testid="closet-seller-filters-active" aria-pressed="true">Aktiv</button><button data-testid="closet-seller-filters-sold" aria-pressed="false">Verkauft</button>${options.active === false ? '' : `<a data-testid="product-item-id-456--overlay-link" href="/items/456" title="${listingTitle}">${listingTitle}</a>`}</div>`,
      });
    if (path === '/items/456-fixture')
      return route.fulfill({ contentType: 'text/html', body: `<h1>${listingTitle}</h1>` });
    const prefix = `fixture-form-${++formGeneration}`;
    const controlIds = Object.fromEntries(
      Object.keys(controlTestIds).map((field) => [
        field,
        options.modernControls ? `${prefix}-${field}` : field,
      ]),
    );
    const selectionControls = Object.entries(controlTestIds)
      .filter(([field]) => !options.scarfCategories || field !== 'size')
      .map(([field, testId]) =>
        options.modernControls
          ? `<label for="${controlIds[field]}">${controlLabels[field as keyof typeof controlLabels]}</label><button type="button" id="${controlIds[field]}" data-testid="${testId}"></button><input name="${field}" value="">`
          : `<input readonly id="${field}" name="${field}">`,
      )
      .join('');
    const contentControls = options.modernControls
      ? `<label for="${prefix}-title">Titel</label><input name="title" id="${prefix}-title" value="${options.cached ? 'Eigene Arbeit' : ''}"><label for="${prefix}-description">Beschreibung</label><textarea name="description" id="${prefix}-description"></textarea><label for="${prefix}-price">Preis</label><input name="price" id="${prefix}-price">`
      : `<input name="title" id="title" value="${options.cached ? 'Eigene Arbeit' : ''}"><textarea name="description" id="description"></textarea><input name="price" id="price">`;
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<div id="content">
      <input name="photos" data-testid="add-photos-input" type="file" multiple accept="image/jpeg,image/gif,image/png,image/webp">
      ${options.publishing ? '<div data-testid="media-upload-grid"></div><input type="checkbox" id="ai_photo"><input type="checkbox" id="bump">' : ''}
      ${contentControls}
      ${selectionControls}
      ${options.measuredSweater ? '<input id="measurement_width" name="measurement_width" type="number"><input name="measurement_length" type="text">' : ''}
      ${options.unknown ? '<input id="warranty_code" name="warranty_code">' : ''}
      <div hidden id="category-options">${
        options.scarfCategories === 'shared'
          ? `<button type="button" id="catalog-5496" data-parent="root">Modeaccessoires</button>
             <button type="button" id="catalog-1904" data-parent="root">Damen</button>
             <button type="button" id="catalog-4" data-parent="catalog-1904" hidden>Kleidung</button>
             <div role="radio" id="catalog-5555" data-parent="catalog-5496" hidden aria-checked="false">Tücher &amp; Schals</div>`
          : options.scarfCategories === 'split'
            ? [
                ['1904', 'Damen', '1187', '89'],
                ['5', 'Herren', '82', '87'],
              ]
                .map(
                  ([root, department, accessories, scarf]) =>
                    `<button type="button" id="catalog-${root}" data-parent="root">${department}</button>
           <button type="button" id="catalog-${accessories}" data-parent="catalog-${root}" hidden>Accessoires</button>
           <div role="radio" id="catalog-${scarf}" data-parent="catalog-${accessories}" hidden aria-checked="false"><div class="web_ui__Cell__title">Tücher &amp; Schals</div></div>`,
                )
                .join('')
            : `<button type="button" id="catalog-5">Herren</button>${options.categoryLoadingDelayMs ? '<div id="category-previous-leaves"><div role="radio" id="catalog-999" aria-checked="false">Vorherige Kategorie</div></div>' : ''}<div hidden id="category-leaves"><div role="radio" id="catalog-${options.measuredSweater ? 1813 : 1223}" aria-checked="false"><div class="web_ui__Cell__title">${options.measuredSweater ? 'Pullover mit Rundhalsausschnitt' : 'Bomberjacken'}</div></div></div>`
      }</div>
      ${options.scarfCategories === 'shared' ? '<div hidden id="accessory_department-options"><div role="radio" id="accessory_department-576" aria-checked="false">Damen</div><div role="radio" id="accessory_department-575" aria-checked="false">Herren</div></div>' : ''}
      <div hidden id="brand-options"><div id="brand-popular">${options.measuredSweater ? '<div role="radio" id="brand-53" aria-label="Nike" aria-checked="false">Nike</div>' : ''}<div role="radio" id="empty-brand" aria-label="Keine Marke" aria-checked="false">Keine Marke</div></div>
      ${options.brandSearch ? `<input id="brand-search-input" data-testid="brand-search--input" placeholder="Marke suchen"><div id="brand-results" hidden><div role="radio" id="brand-317425" aria-label="Jako-o" aria-checked="false">Jako-o</div>${options.brandSearch === 'custom_only' ? '' : `<div role="radio" id="brand-254956" aria-label="${options.brandSearch === 'wrong_label' ? 'Falsche Marke' : 'Jako'}" aria-checked="false">Jako</div>`}<div role="radio" id="custom-select-brand-radio" aria-checked="false">Jako als Markenname nutzen</div></div>` : ''}</div>
      <div hidden id="size-options">${options.measuredSweater ? '<div role="checkbox" data-testid="size-group-14-grid-option-207" aria-label="S" aria-checked="false">S</div>' : ''}<div role="checkbox" data-testid="size-group-14-grid-option-208" aria-label="M" aria-checked="false" aria-disabled="${options.disabledSize ? 'true' : 'false'}">M</div><div role="checkbox" data-testid="size-group-14-grid-option-209" aria-label="L" aria-checked="false">L</div></div>
      <div hidden id="condition-options"><div role="radio" id="condition-2" aria-checked="false"><div data-testid="condition-2--title">Sehr gut</div></div></div>
      <div hidden id="color-options">${options.measuredSweater ? '<div role="checkbox" id="color-4" aria-checked="false"><div data-testid="color-4--title">Beige</div></div>' : ''}${options.colorGrid ? '<div role="checkbox" data-testid="filter-grid-option-3" aria-label="Grau" aria-checked="false"><div data-testid="color-3"><span>Grau</span></div></div>' : '<div role="checkbox" id="color-3" aria-checked="false"><div data-testid="color-3--title">Grau</div></div>'}</div>
      <div hidden id="material-options">${options.measuredSweater ? '<div role="checkbox" id="material-46" aria-checked="false"><div data-testid="material-46--title">Wolle</div></div>' : ''}<div role="checkbox" id="material-149" aria-checked="false"><div data-testid="material-149--title">Acryl</div></div></div>
      ${[2, 3]
        .map((id) =>
          options.nativePackage
            ? `<div id="package-size-${id}" role="presentation" data-testid="${id}-package-size--cell"><div data-testid="${id}-package-size--cell--title" class="web_ui__Cell__title">${id === 2 ? '<div data-package-recommendation>Empfohlen</div>' : ''}<div></div><span>${id === 2 ? 'Mittel' : 'Groß'}</span></div><p>Für Artikel in einem Karton</p><a data-package-information>Infos zu Größen und Entschädigungen</a><label for="package_type_selector_${id}"><input type="radio" name="package" id="package_type_selector_${id}" aria-labelledby="package-size-${id}"${id === 3 ? ' checked' : ''}><span></span></label></div>`
            : `<button type="button" id="package-size-${id}">${id === 2 ? 'Mittel' : 'Groß'}</button><label><input style="opacity:${options.hiddenPackage ? '0' : '1'}" type="radio" id="package_type_selector_${id}" aria-labelledby="package-size-${id}"${id === 3 ? ' checked' : ''}></label>`,
        )
        .join('')}
      <button type="button" data-testid="upload-form-save-button">Hochladen</button>
      </div><script>
      // Beim erneuten Laden kann das gespeicherte Portal erst hinter diesem Script stehen.
      document.addEventListener('DOMContentLoaded',()=>{
      const controlIds=${JSON.stringify(controlIds)};
      const fields=Object.keys(controlIds).filter(field=>document.getElementById(controlIds[field]));
      const modernControls=${!!options.modernControls};
      const control=field=>document.getElementById(controlIds[field]);
      const controlLabel=field=>modernControls?control(field).textContent:control(field).value;
      if(${!!options.brandSearchPortal}) document.body.append(document.querySelector('#brand-options'));
      let hasRequestedBrandChoices=false;
      const hide=()=>fields.forEach(field=>document.querySelector('#'+field+'-options').hidden=true);
      const showScarfLevel=parent=>document.querySelectorAll('#category-options [data-parent]').forEach(node=>node.hidden=node.dataset.parent!==parent);
      const openCategory=()=>{
        if(${!!options.scarfCategories}) showScarfLevel('root');
        else {document.querySelector('#catalog-5').hidden=false;document.querySelector('#category-leaves').hidden=true;}
      };
      fields.forEach(field=>{
        control(field).onclick=()=>{hide();document.querySelector('#'+field+'-options').hidden=false;if(field==='category') openCategory();if(field==='brand'&&${!!options.brandSearch}){document.querySelector('#brand-search-input').value='';document.querySelector('#brand-popular').hidden=${!!options.brandSearchStartsEmpty}||controlLabel('brand')==='Jako';document.querySelector('#brand-results').hidden=controlLabel('brand')!=='Jako';}if(field==='brand'&&${!!options.brandChoicesDelayMs}&&!hasRequestedBrandChoices){hasRequestedBrandChoices=true;document.querySelector('#brand-options').hidden=true;setTimeout(()=>document.querySelector('#brand-options').hidden=false,${options.brandChoicesDelayMs ?? 0});}};
        document.querySelectorAll('#'+field+'-options [role=radio],#'+field+'-options [role=checkbox]').forEach(node=>node.onclick=()=>{
          if(node.getAttribute('aria-disabled')==='true') return;
          const apply=()=>{
            const checked=node.getAttribute('aria-checked')==='true';
            const multiple=['color','material'].includes(field);
            if(modernControls&&!multiple) document.querySelectorAll('#'+field+'-options [role=radio],#'+field+'-options [role=checkbox]').forEach(other=>other.setAttribute('aria-checked','false'));
            node.setAttribute('aria-checked',modernControls&&!multiple?'true':String(!checked));
            if(modernControls){
              const selected=[...document.querySelectorAll('#'+field+'-options [aria-checked=true]')];
              control(field).textContent=selected.map(option=>option.getAttribute('aria-label')||option.textContent).join(', ');
              document.querySelector('input[name="'+field+'"]').value=selected.map(option=>(/([0-9]+)$/.exec(option.id||option.dataset.testid)||[])[1]||'').filter(Boolean).join(',');
            }else control(field).value=node.getAttribute('aria-label')||node.textContent;
            if(field==='category'&&${!!options.brandLoadingDelayMs}){control('brand').disabled=true;setTimeout(()=>control('brand').disabled=false,${options.brandLoadingDelayMs ?? 0});}
            if(!multiple) hide();
          };
          if(field==='category'&&${!!options.categoryLoadingDelayMs}) setTimeout(apply,${options.categoryLoadingDelayMs ?? 0});else if(field==='brand'&&${!!options.brandSearch}) setTimeout(apply,60);else apply();
        });
      });
      if(${!!options.brandSearch}) document.querySelector('#brand-search-input').oninput=async event=>{
        document.querySelector('#brand-popular').hidden=true;document.querySelector('#brand-results').hidden=true;
        await fetch('/fixture/brand-search?query='+encodeURIComponent(event.target.value));
        setTimeout(()=>document.querySelector('#brand-results').hidden=false,60);
      };
      if(${!!options.scarfCategories}) document.querySelectorAll('#category-options button').forEach(button=>button.onclick=()=>showScarfLevel(button.id));
      else document.querySelector('#catalog-5').onclick=()=>{const showCategory=()=>{document.querySelector('#catalog-5').hidden=true;document.querySelector('#category-leaves').hidden=false;const previous=document.querySelector('#category-previous-leaves');if(previous)previous.hidden=true;};if(${!!options.categoryLoadingDelayMs}){const previous=document.querySelector('#category-previous-leaves');previous.hidden=false;setTimeout(showCategory,${options.categoryLoadingDelayMs ?? 0});}else showCategory();};
      document.onkeydown=event=>{if(event.key==='Escape') hide();};
      if(!${!!options.nativePackage}) [2,3].forEach(id=>document.querySelector('#package-size-'+id).onclick=()=>{[2,3].forEach(other=>document.querySelector('#package_type_selector_'+other).checked=other===id);});
      if(${!!options.nativePackage}) document.querySelector('[name="price"]').oninput=()=>document.querySelectorAll('[data-package-recommendation],[data-package-information]').forEach(element=>element.remove());
      const receiptMode=${JSON.stringify(options.formReceipt ?? null)};
      if(receiptMode==='stale' && location.pathname==='/items/new'){
        localStorage.setItem('uploaded_item_id','456');
        localStorage.setItem('upload_session_id','12345678-0000-4000-8000-000000000001');
      }
      document.querySelector('[data-testid="upload-form-save-button"]').onclick=async()=>{
        const clone=document.documentElement.cloneNode(true);
        clone.querySelectorAll('img[data-upload]').forEach(image=>image.src=image.dataset.upload);
        document.querySelectorAll('input,textarea').forEach((source,index)=>{
          const target=clone.querySelectorAll('input,textarea')[index];
          if(source.tagName==='INPUT') {target.setAttribute('value',source.value);if(source.checked)target.setAttribute('checked','');else target.removeAttribute('checked');}
          else target.textContent=source.value;
        });
        const response=await fetch(${JSON.stringify(saveAddress)},{method:'POST',body:clone.outerHTML});
        if(${options.publishing === true && !options.noSaveNavigation}){
          const body=await response.json();
          if(receiptMode && receiptMode!=='stale'){
            if(receiptMode==='ambiguous') localStorage.setItem('uploaded_item_id','457');
            localStorage.setItem('uploaded_item_id',String(body.item.id));
            if(receiptMode!=='missing_session') localStorage.setItem('upload_session_id',crypto.randomUUID());
          }
          location.href=body.url;
        }
      };
      if(${options.publishing === true}) document.querySelector('input[name="photos"]').onchange=async event=>{
        const grid=document.querySelector('[data-testid="media-upload-grid"]');
        const wrapper=document.createElement('div');wrapper.dataset.testid='image-wrapper-'+grid.querySelectorAll('[data-testid^="image-wrapper-"]').length;
        const image=document.createElement('img');image.src=URL.createObjectURL(event.target.files[0]);wrapper.append(image);
        grid.append(wrapper);
        if (${!!options.directUpload}) {
          await image.decode();
          const canvas=document.createElement('canvas');
          // Andere Auflösung und Qualität als in Flipbase, die Reihenfolge bleibt gleich.
          const width=image.naturalWidth*1280/image.naturalHeight;
          canvas.width=width;
          canvas.height=1280;
          canvas.getContext('2d').drawImage(image,0,0,width,1280);
          const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.8));
          const form = new FormData();
          form.append('photo_type','item');
          form.append('stream',blob,'converted.jpg');
          const result=await (await fetch('https://api.vinted.de/images/public/api/v2/images',{method:'POST',body:form})).json();
          image.dataset.upload='https://images1.vinted.net/tc/'+result.id+'/f800/1788288106.webp';
          image.src=URL.createObjectURL(blob);
          return;
        }
        if (${!!options.localPreview}) {
          const form = new FormData();
          form.append('photo[file]',event.target.files[0]);
          image.dataset.upload=(await(await fetch('/api/v2/photos',{method:'POST',body:form})).json()).url;
          return;
        }
        image.src=(await(await fetch('/fixture/photo?name='+encodeURIComponent(event.target.files[0].name),{method:'POST',body:event.target.files[0]})).json()).url;
      };
      });
      </script>`,
    });
  });
  await page.goto('https://www.vinted.de/items/new');
  return {
    writes: () => writes,
    uploads: () => uploads,
    saves: () => saves,
    brandQueries: () => [...brandQueries],
    uploadedFileNames: () => [...uploadedFileNames],
    setSavedBody: (body: string) => {
      savedBody = body;
    },
    changeAccount: () => {
      account = '124';
    },
    authorize: async () => undefined,
  };
}
