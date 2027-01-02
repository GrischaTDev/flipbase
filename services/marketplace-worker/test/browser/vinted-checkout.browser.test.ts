import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firefox } from 'playwright';
import { vintedBrowserActions } from '../../src/vinted-browser-actions.ts';
import { isolatedBrowserActions } from '../../src/isolated-browser-actions.ts';
import { BrowserSessionCommands } from '../../src/browser-session-commands.ts';
import { checkoutResponse, purchaseId } from '../../test-support/vinted-checkout-response.ts';

const listing = {
  id: 88,
  seller_id: 4,
  catalog_id: 2,
  title: 'Jacke',
  photos: [],
  plugins: [],
  price: { amount: '55.00', currency_code: 'EUR' },
};
const itemPage = `<script>self.__next_f.push(${JSON.stringify([1, '0:' + JSON.stringify(listing) + '\n'])})</script>
<button data-testid="item-buy-button" onclick="location.href='/checkout?purchase_id=fixture&amp;order_type=transaction'">Kaufen</button>`;
const checkoutPage = `
<main>
<h2>Jacke</h2>
<section id="shipping_address"><button>Testanschrift, Ändern</button></section>
<section id="shipping_pickup_options">
<label><input type="checkbox" id="pickup" onchange="home.checked=false;change()">Versand an Abholstelle Ab 2,99 €</label>
<label><input type="checkbox" id="home" checked onchange="pickup.checked=false;change()">Lieferung nach Hause Ab 4,65 €</label>
</section>
<section id="shipping_pickup_details"><button id="carrier" onclick="pick()">DHL 5,19 € Hauslieferung, Ändern</button>
 <label hidden id="alternative"><input type="checkbox" onchange="setCarrier('DPD 5,19 € Hauslieferung')">DPD 5,19 € Hauslieferung</label>
</section>
<div id="map" hidden><ul><li><button onclick="chosen=true">DHL 5,19 € Testweg 1 Abholstelle</button></li></ul>
<button onclick="if(chosen){map.hidden=true;setCarrier('DHL 5,19 € Testweg 1 Abholstelle')}">Bestätigen</button></div>
<section><h2 id="payment-method-heading">Zahlung</h2>
<button id="payment" onclick="methods.hidden=false;this.hidden=true">PayPal , Ändern</button>
<div id="methods" hidden><label><input type="radio" onchange="payment.textContent='Klarna';payment.hidden=false;methods.hidden=true">Klarna</label></div>
</section></main>
<aside>
<span>Artikel</span><span>55,00 €</span><span>Vinted-Gebühr</span><button>Informationen zur Vinted-Gebühr</button><span style="opacity:0">Hilfe zur Gebühr</span><span>3,45 €</span>
<p>Versand</p><p>5,19 €</p><p>Zwischensumme</p><p>63,64 €</p>
<p>Aus deinem Geldbeutel</p><p>-24,00 €</p><p>Gesamtpreis</p><p>39,64 €</p>
<button onclick="location.href='/result'">Zahlen</button>
</aside>
<script>
let chosen=false;
function setCarrier(text){carrier.textContent=text;carrier.hidden=false;alternative.hidden=true}
function change(){setCarrier(pickup.checked?'Abholstelle auswählen':'DHL 5,19 € Hauslieferung')}
function pick(){if(pickup.checked){map.hidden=false}else{carrier.hidden=true;alternative.hidden=false}}
</script>`;

const checkoutSummary = `
<aside>
  <div data-testid="checkout-order-summary-v2">
    <h2>Preisübersicht</h2>
    <span>Artikel</span><span data-testid="checkout-order-summary-v2-price-item-price">55,00&nbsp;€</span>
    <span>Vinted-Gebühr</span><button aria-label="Informationen zur Vinted-Gebühr"></button>
    <div role="tooltip" aria-hidden="true" style="position:fixed;opacity:0"><span>Information zur Gebühr</span></div>
    <span data-testid="checkout-order-summary-v2-price-buyer-protection-fee-price">3,45&nbsp;€</span>
    <span>Versand</span><span data-testid="checkout-order-summary-v2-price-shipping-price">5,19&nbsp;€</span>
    <span>Zwischensumme</span><span data-testid="checkout-order-summary-v2-subtotal-price">63,64&nbsp;€</span>
    <span>Aus deinem Geldbeutel</span><span data-testid="checkout-order-summary-v2-price-order-summary-wallet-deduction">-63,64&nbsp;€</span>
  </div>
  <h3>Gesamtpreis</h3><h3 data-testid="single-checkout-order-summary-total-to-pay-price">0,00&nbsp;€</h3>
  <button data-testid="single-checkout-order-summary-purchase-button" onclick="location.href='/result'">Zahlen</button>
</aside>`;

test('sendet genau einmal über „bieten“ im Verhandlungsdialog und bestätigt den Preis im Käuferchat', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const conversation = '00000000-0000-4000-8000-000000000033';
    const eur = (amount: string) => ({ amount, currency_code: 'EUR' });
    const article = { ...listing, price: eur('5.00') };
    const markup = `<meta name="csrf-token" content="fixture"><script>self.__next_f.push(${JSON.stringify([1, '0:' + JSON.stringify(article) + '\n'])})</script>
      <div data-testid="item-page-summary-plugin"><button>Kaufen</button>
        <button id="openOffer">Verhandeln</button><span>ab 2,99 €</span></div>
      <dialog id="negotiation">
        <span>Artikelpreis: 5,00&nbsp;€</span><input id="offer" type="number" step=".01">
        <button id="submitOffer" disabled>bieten</button>
      </dialog>
      <script>
        fetch('https://core.vinted.de/api/v2/offers/request_options',{method:'POST',
          body:JSON.stringify({item_ids:[88],seller_id:4,price:${JSON.stringify(article.price)}})});
        openOffer.onclick=async()=>{
          await fetch('https://api.vinted.de/messaging/main/inquiries',{method:'POST',
            body:JSON.stringify({item_ids:['88'],receiver_id:'4'})});
          negotiation.showModal();
        };
        offer.oninput=()=>{
          submitOffer.textContent = new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(offer.valueAsNumber)+' bieten';
          setTimeout(()=>submitOffer.disabled=false,250);
        };
        submitOffer.onclick=async()=>{
          await fetch('/fixture/offer',{method:'POST',body:offer.value});
          negotiation.close();
        };
      </script>`;
    const amounts: number[] = [];
    await page.route('**/*', async (route) => {
      const path = new URL(route.request().url()).pathname;
      const json = (body: object) =>
        route.fulfill({
          json: body,
          headers: {
            'access-control-allow-origin': 'https://www.vinted.de',
            'access-control-allow-credentials': 'true',
          },
        });
      if (path === '/api/v2/users/current') return json({ user: { id: 123, login: 'fixture' } });
      if (path === '/items/88')
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: markup });
      if (path.endsWith('/request_options'))
        return json({
          request_options: {
            min_price: eur('3'),
            max_price: eur('5'),
            max_offer_count: 25,
            remaining_offer_count: 12,
          },
        });
      if (path === '/pricing/public/api/v1/order/services') {
        if (route.request().method() === 'OPTIONS')
          return route.fulfill({
            status: 204,
            headers: {
              'access-control-allow-origin': 'https://www.vinted.de',
              'access-control-allow-credentials': 'true',
              'access-control-allow-headers':
                'content-type,x-csrf-token,locale,platform,x-next-app',
              'access-control-allow-methods': 'POST',
            },
          });
        assert.equal(route.request().headers()['x-csrf-token'], 'fixture');
        assert.deepEqual(route.request().postDataJSON(), {
          services: ['buyer_protection'],
          item_ids: [88],
          order_value: eur('5.00'),
          offer_value: eur('4.50'),
        });
        return json({ total_price: eur('5.43') });
      }
      if (path.endsWith('/inquiries'))
        return json({ conversation_id: conversation, transaction_id: 73 });
      if (path === '/fixture/offer') {
        amounts.push(Number(route.request().postData()));
        return json({});
      }
      if (path.endsWith('/conversations/' + conversation))
        return json({
          id: conversation,
          core_id_deprecated: 55,
          conversation_type: 'inquiry',
          allow_reply: true,
          opposite_users: [{ type: 'member', data: { id: 4 } }],
          data: {
            transaction_id: 73,
            current_user_side: 'buyer',
            items: [{ inventory_item_id: 88 }],
          },
          messages: amounts.map((amount) => ({
            conversation_id: conversation,
            data: {
              id: 91,
              entity_type: 'offer_request_message',
              entity: {
                user_id: 123,
                offer_request_id: 91,
                transaction_id: 73,
                original_price: article.price,
                price: eur(String(amount)),
              },
            },
          })),
        });
      return route.fulfill({ contentType: 'text/html', body: '<main>Test</main>' });
    });
    await page.goto('https://www.vinted.de/');
    const query = { kind: 'pricing', itemId: '88', offerCents: 450 } as const;
    assert.deepEqual(await vintedBrowserActions(browser).readBuyer!('123', query), {
      ...query,
      originalPriceCents: 500,
      totalCents: 543,
      currency: 'EUR',
    });
    assert.deepEqual(amounts, []);
    const result = await vintedBrowserActions(browser).sendBuyer!(
      '123',
      {
        kind: 'offer',
        itemId: '88',
        sellerId: '4',
        originalPriceCents: 500,
        priceCents: 450,
        currency: 'EUR',
        conversationId: null,
      },
      async () => undefined,
    );
    assert.equal(result.outcome, 'sent', JSON.stringify(result));
    assert.deepEqual(amounts, [4.5]);
  } finally {
    await browser.close();
  }
});

test('wartet auf die aktive Kaufaktion und erkennt eine vollständig aus dem Geldbeutel bezahlbare Bestellung', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const article = { ...listing, plugins: [{ type: 'make_offer', data: { item_id: 88 } }] };
    const markup = `<script>self.__next_f.push(${JSON.stringify([1, '0:' + JSON.stringify(article) + '\n'])})</script>
      <button data-testid="item-buy-button" id="buy">Kaufen</button>
      <script>
      setTimeout(() => {
        buy.onclick=()=>location.href='/checkout?purchase_id=fixture&order_type=transaction';
        fetch('https://core.vinted.de/api/v2/offers/request_options',{method:'POST',body:JSON.stringify({item_ids:[88]})});
      },650);
      </script>`;
    let wallet = checkoutPage
      .replace(
        /<button id="payment".*?<\/button>/,
        '<span>Vinted-Geldbeutel</span><button>Informationen zur Zahlungsmethode</button>',
      )
      .replace(/<aside>[\s\S]*?<\/aside>/, checkoutSummary)
      .replace(
        /<section id="shipping_pickup_options">[\s\S]*?<\/section>/,
        `
        <div id="shipping_pickup_options" role="presentation">
          <div role="checkbox" aria-checked="false">Versand an Abholstelle Ab 2,99 €</div>
          <div role="checkbox" aria-checked="true">Lieferung nach Hause Ab 4,65 €</div>
        </div>`,
      )
      .replace('<aside>', '<aside hidden id="summary">')
      .replace(
        '</aside>',
        `</aside><script>
        setTimeout(() => {
          history.replaceState(null, '', location.href + '&order_id=11');
          summary.hidden=false;
        }, 450);
      </script>`,
      );
    let payments = 0;
    await page.route('**/*', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/result') payments++;
      if (path === '/api/v2/users/current')
        return route.fulfill({ json: { user: { id: 123, login: 'fixture' } } });
      if (path.endsWith('/request_options'))
        return route.fulfill({
          json: {},
          headers: { 'access-control-allow-origin': 'https://www.vinted.de' },
        });
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: path === '/items/88' ? markup : path === '/checkout' ? wallet : '<main>Test</main>',
      });
    });
    await page.goto('https://www.vinted.de/');
    const actions = vintedBrowserActions(browser);
    const review = await actions.checkout!(
      '123',
      { kind: 'open', sellerId: '4', priceCents: 5500, itemId: '88' },
      async () => undefined,
    );
    assert.equal(review.canPay, true);
    assert.equal(review.delivery, 'home');
    assert.equal(review.itemCents, 5500);
    assert.equal(review.feeCents, 345);
    assert.equal(review.shippingCents, 519);
    assert.equal(review.balanceCents, 6364);
    assert.equal(review.totalCents, 0);
    assert.equal(review.payment, null);
    assert.equal(payments, 0);
    await page.getByTestId('checkout-order-summary-v2-price-shipping-price').evaluate((node) => {
      node.textContent = '6,19 €';
    });
    await assert.rejects(
      actions.checkout!('123', { kind: 'pay', quote: review.quote }, async () => undefined),
    );
    assert.equal(payments, 0);
    wallet = wallet.replace(
      "location.href + '&order_id=11'",
      "location.href.replace('fixture', 'other')",
    );
    await page.goto('https://www.vinted.de/');
    await assert.rejects(
      vintedBrowserActions(browser).checkout!(
        '123',
        { kind: 'open', sellerId: '4', priceCents: 5500, itemId: '88' },
        async () => undefined,
      ),
      { code: 'checkout_navigation' },
    );
    assert.equal(payments, 0);
  } finally {
    await browser.close();
  }
});

test('wechselt mit vollständigem Guthaben von Hauslieferung zu „Wähle eine Abholstelle“ und prüft erst nach der Wahl die Summe', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const wallet = checkoutPage
      .replace(/<aside>[\s\S]*?<\/aside>/, checkoutSummary)
      .replace('Abholstelle auswählen', 'Wähle eine Abholstelle')
      .replace('PayPal , Ändern', 'Informationen zur Zahlungsmethode');
    let opens = 0;
    await page.route('**/*', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/v2/users/current')
        return route.fulfill({ json: { user: { id: 123, login: 'fixture' } } });
      if (path !== '/checkout') return route.abort();
      opens++;
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: wallet });
    });
    const checkout = vintedBrowserActions(browser).checkout!;
    const authorize = async () => undefined;
    const start = await checkout(
      '123',
      { kind: 'open', sellerId: '4', priceCents: 5500, itemId: '88' },
      authorize,
      { transactionId: '22', purchaseId: 'example_1234567890123' },
    );
    assert.equal(start.delivery, 'home');
    assert.equal(start.totalCents, 0);
    const pickup = await checkout('123', { kind: 'delivery', delivery: 'pickup' }, authorize);
    assert.equal(pickup.delivery, 'pickup');
    assert.equal(pickup.shipping, null);
    assert.equal(pickup.canPay, false);
    const stations = await checkout('123', { kind: 'shipping' }, authorize);
    const result = await checkout(
      '123',
      { kind: 'choose', choice: stations.choices[0]! },
      authorize,
    );
    assert.equal(result.shipping, stations.choices[0]);
    assert.equal(result.totalCents, 0);
    assert.equal(result.balanceCents, 6364);
    assert.equal(result.payment, null);
    assert.equal(opens, 1);
  } finally {
    await browser.close();
  }
});

test('wartet auf Dienst, Preis und Zahlungsart und akzeptiert dieselbe Abholstelle erneut', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const delayed = checkoutPage
      .replace("setCarrier('DPD 5,19 € Hauslieferung')", 'selectCarrier()')
      .replace('DPD 5,19 € Hauslieferung', 'DPD 6,19 € Hauslieferung')
      .replace(
        "payment.textContent='Klarna';payment.hidden=false;methods.hidden=true",
        'selectPayment()',
      )
      .replace(
        'function change()',
        `
        function selectCarrier() {
          setTimeout(() => setCarrier('DPD 6,19 € Hauslieferung'), 650);
          setTimeout(() => {
            const prices = document.querySelectorAll('aside p');
            prices[1].textContent='6,19 €';
            prices[3].textContent='64,64 €';
            prices[7].textContent='40,64 €';
          }, 1250);
        }
        function selectPayment() {
          payment.textContent='Bankkarte Kredit- oder Debitkarte verwenden';
          payment.hidden=false;
          setTimeout(() => {payment.textContent='Klarna';methods.hidden=true}, 850);
        }
        function change()`,
      )
      .replaceAll('5,19 € Testweg', '6,19 € Testweg');
    let payments = 0;
    await page.route('**/*', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/v2/users/current')
        return route.fulfill({ json: { user: { id: 123, login: 'fixture' } } });
      if (path === '/result') payments++;
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body:
          path === '/checkout' ? delayed : path === '/items/88' ? itemPage : '<main>Test</main>',
      });
    });
    const checkout = vintedBrowserActions(browser).checkout!;
    const authorize = async () => undefined;
    const choose = (choice: string) => checkout('123', { kind: 'choose', choice }, authorize);
    await checkout(
      '123',
      { kind: 'open', sellerId: '4', priceCents: 5500, itemId: '88' },
      authorize,
    );
    const carriers = await checkout('123', { kind: 'shipping' }, authorize);
    const home = await choose(carriers.choices[0]!);
    assert.equal(home.shipping, 'DPD 6,19 € Hauslieferung');
    assert.equal(home.shippingCents, 619);
    assert.equal(home.totalCents, 4064);
    await checkout('123', { kind: 'payment' }, authorize);
    const paidBy = await choose('Klarna');
    assert.equal(paidBy.payment, 'Klarna');
    assert.equal(paidBy.canPay, true);
    await checkout('123', { kind: 'delivery', delivery: 'pickup' }, authorize);
    const stations = await checkout('123', { kind: 'shipping' }, authorize);
    const first = await choose(stations.choices[0]!);
    await checkout('123', { kind: 'shipping' }, authorize);
    const again = await choose(stations.choices[0]!);
    assert.equal(again.shipping, first.shipping);
    assert.notEqual(again.quote, first.quote);
    assert.equal(again.canPay, true);
    assert.equal(payments, 0);
  } finally {
    await browser.close();
  }
});

test('liest bei stehen gebliebener Zahlungsart nur dieselbe Kasse nach und verwirft eine falsche Auswahl', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    let opens = 0,
      summaries = 0,
      payments = 0;
    const stale = checkoutPage.replace(
      "payment.textContent='Klarna'",
      "payment.textContent='Bankkarte Kredit- oder Debitkarte verwenden'",
    );
    await page.route('**/*', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/v2/users/current')
        return route.fulfill({ json: { user: { id: 123, login: 'fixture' } } });
      if (path === '/items/88') opens++;
      if (path === '/result') payments++;
      if (path === '/checkout') summaries++;
      const content = summaries === 2 ? stale.replace('PayPal , Ändern', 'Klarna , Ändern') : stale;
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: path === '/items/88' ? itemPage : content,
      });
    });
    const checkout = vintedBrowserActions(browser).checkout!;
    const authorize = async () => undefined;
    await checkout(
      '123',
      { kind: 'open', sellerId: '4', priceCents: 5500, itemId: '88' },
      authorize,
    );
    await checkout('123', { kind: 'payment' }, authorize);
    const choice = { kind: 'choose', choice: 'Klarna' } as const;
    const confirmed = await checkout('123', choice, authorize);
    assert.equal(confirmed.payment, 'Klarna');
    assert.equal(confirmed.canPay, true);
    await checkout('123', { kind: 'payment' }, authorize);
    await assert.rejects(checkout('123', choice, authorize));
    await assert.rejects(checkout('123', { kind: 'pay', quote: confirmed.quote }, authorize));
    assert.deepEqual({ opens, summaries, payments }, { opens: 1, summaries: 3, payments: 0 });
  } finally {
    await browser.close();
  }
});

test('übernimmt denselben Entwurf für Abholstelle und Zahlungsart ohne erneuten Kaufklick', async () => {
  const browser = await firefox.launch();
  try {
    for (const mode of ['direct', 'partial', 'preview', 'redirected']) {
      const blocked = mode !== 'direct';
      const preview = mode === 'preview' || mode === 'redirected';
      const context = await browser.newContext();
      const requests: string[] = [];
      let showCheckout!: () => void;
      const ready = new Promise<void>((resolve) => {
        showCheckout = resolve;
      });
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.pathname === '/api/v2/users/current')
          return route.fulfill({ json: { user: { id: 123, login: 'fixture' } } });
        requests.push(request.method() + ' ' + url.pathname + url.search);
        if (url.pathname === '/items/88')
          return route.fulfill({
            contentType: 'text/html',
            body: '<meta name="csrf-token" content="fixture">' + itemPage,
          });
        if (url.pathname === '/api/v2/purchases/checkout/build') {
          assert.deepEqual(request.postDataJSON(), {
            purchase_items: [{ id: '22', type: 'transaction' }],
          });
          return route.fulfill({
            headers: {
              'access-control-allow-origin': 'https://www.vinted.de',
              'access-control-allow-credentials': 'true',
            },
            json: preview
              ? checkoutResponse()
              : {
                  code: 0,
                  checkout: {
                    id: purchaseId,
                    components: { order_summary_v2: { order_items: [{ id: 88 }] } },
                  },
                },
          });
        }
        if (url.pathname === '/checkout') {
          if (preview) await ready;
          if (mode === 'redirected' && url.searchParams.get('order_id') === '22') {
            url.searchParams.set('order_id', '23');
            return route.fulfill({ status: 302, headers: { location: url.href } });
          }
          return route.fulfill({
            contentType: 'text/html; charset=utf-8',
            body: checkoutPage
              .replace('id="pickup"', 'id="pickup" checked')
              .replace('id="home" checked', 'id="home"')
              .replace('DHL 5,19 € Hauslieferung, Ändern', 'Wähle eine Abholstelle')
              .replace(
                '<div id="methods" hidden>',
                '<div id="methods" role="radiogroup" aria-label="Andere Zahlungsmethoden" hidden><label><input type="radio" name="type" checked>PayPal</label>',
              )
              .replace(
                'type="radio" onchange="payment.textContent=',
                'type="radio" name="type" data-inactive="payment.textContent=',
              ),
          });
        }
        return route.abort();
      });
      await context.newPage();
      const commands = new BrowserSessionCommands(vintedBrowserActions(browser));
      const actions = isolatedBrowserActions({ request: (input) => commands.request(input) });
      const authorize = async () => undefined;
      const initial = await actions.checkout!(
        '123',
        { kind: 'open', sellerId: '4', priceCents: 5500, itemId: '88' },
        authorize,
        { transactionId: '22', purchaseId: blocked ? null : purchaseId },
      );
      assert.equal(initial.canPay, false);
      assert.equal(initial.delivery, 'pickup');
      if (preview) {
        assert.equal(initial.totalCents, 3964);
        assert.equal(initial.shipping, null);
        await assert.rejects(
          actions.checkout!('123', { kind: 'pay', quote: initial.quote }, authorize),
        );
        showCheckout();
        if (mode === 'redirected') {
          await assert.rejects(actions.checkout!('123', { kind: 'shipping' }, authorize));
          assert.equal(requests.filter((request) => request.startsWith('POST')).length, 1);
          await context.close();
          continue;
        }
      }
      const stations = await actions.checkout!('123', { kind: 'shipping' }, authorize);
      const point = await actions.checkout!(
        '123',
        { kind: 'choose', choice: stations.choices[0]! },
        authorize,
      );
      assert.equal(point.shipping, 'DHL 5,19 € Testweg 1 Abholstelle');
      const payment = await actions.checkout!('123', { kind: 'payment' }, authorize);
      assert.deepEqual(payment.choices, ['PayPal', 'Klarna']);
      const changed = await actions.checkout!(
        '123',
        { kind: 'choose', choice: 'Klarna' },
        authorize,
      );
      assert.equal(changed.payment, 'Klarna');
      assert.equal(changed.totalCents, 3964);
      assert.notEqual(changed.quote, initial.quote);
      const again = await actions.checkout!('123', { kind: 'payment' }, authorize);
      assert.deepEqual(again.choices, payment.choices);
      assert.deepEqual(requests, [
        ...(blocked ? ['GET /items/88', 'POST /api/v2/purchases/checkout/build'] : []),
        'GET /checkout?purchase_id=' + purchaseId + '&order_id=22&order_type=transaction',
      ]);
      await context.close();
    }
  } finally {
    await browser.close();
  }
});

test('isolierte Kasse bindet Versandwahl, Zahlungsart und einmalige Freigabe an die aktuelle Summe', async () => {
  const browser = await firefox.launch();
  try {
    const context = await browser.newContext();
    let attempts = 0;
    const uuid = '00000000-0000-4000-8000-000000000022';
    const conversation = '00000000-0000-4000-8000-000000000033';
    const euro = (amount: string) => ({ amount, currency_code: 'EUR' });
    await context.route('**/*', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/v2/users/current')
        return route.fulfill({ json: { user: { id: 123, login: 'fixture' } } });
      if (path === '/result') attempts++;
      if (path.includes('escrow-orders')) {
        if (attempts === 1) return route.fulfill({ status: 503, json: {} });
        if (path.endsWith('/escrow-orders/2'))
          return route.fulfill({
            json: {
              escrow_order: {
                id: 2,
                uuid,
                conversation_id: conversation,
                buyer_id: 123,
                current_user_side: 'buyer',
                seller_id: 4,
                transaction_id: 22,
                debit_processed_at: new Date().toISOString(),
                is_suspended: false,
                items: [{ item_id: 88, title: 'Jacke', price: euro('55.00') }],
                payment_data: {
                  items_price: euro('55.00'),
                  service_fee_price: euro('3.45'),
                  shipment_price: euro('5.19'),
                  total_price: euro('63.64'),
                },
              },
            },
          });
        return route.fulfill({
          json: {
            my_orders: [
              {
                escrow_order_id: 2,
                escrow_order_uuid: uuid,
                conversation_id: conversation,
                transaction_id: 22,
                title: 'Jacke',
                price: euro('55.00'),
                status: 'Bezahlt',
              },
            ],
            pagination: { current_page: 1, total_pages: 1 },
          },
        });
      }
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body:
          path === '/items/88'
            ? itemPage
            : path === '/checkout'
              ? checkoutPage
              : '<main>Test</main>',
      });
    });
    const page = await context.newPage();
    await page.goto('https://www.vinted.de/');
    const commands = new BrowserSessionCommands(vintedBrowserActions(browser));
    const actions = isolatedBrowserActions({ request: (input) => commands.request(input) });
    const authorize = async () => undefined;
    const open = { kind: 'open', sellerId: '4', priceCents: 5500, itemId: '88' } as const;
    const first = await actions.checkout!('123', open, authorize);
    assert.equal(first.canPay, true);
    assert.equal(first.totalCents, 3964);
    assert.equal(first.balanceCents, 2400);
    const home = await actions.checkout!('123', { kind: 'shipping' }, authorize);
    assert.deepEqual(home.choices, ['DPD 5,19 € Hauslieferung']);
    const changed = await actions.checkout!(
      '123',
      { kind: 'choose', choice: home.choices[0]! },
      authorize,
    );
    assert.equal(changed.shipping, 'DPD 5,19 € Hauslieferung');
    const pickup = await actions.checkout!(
      '123',
      { kind: 'delivery', delivery: 'pickup' },
      authorize,
    );
    assert.equal(pickup.canPay, false);
    const stations = await actions.checkout!('123', { kind: 'shipping' }, authorize);
    assert.equal(stations.choices.length, 1);
    const point = await actions.checkout!(
      '123',
      { kind: 'choose', choice: stations.choices[0]! },
      authorize,
    );
    assert.equal(point.shipping, stations.choices[0]);
    const payment = await actions.checkout!('123', { kind: 'payment' }, authorize);
    assert.deepEqual(payment.choices, ['Klarna']);
    const last = await actions.checkout!('123', { kind: 'choose', choice: 'Klarna' }, authorize);
    assert.equal(last.payment, 'Klarna');
    assert.equal(last.canPay, true);
    await assert.rejects(actions.checkout!('123', { kind: 'pay', quote: first.quote }, authorize));
    await assert.rejects(actions.checkout!('124', { kind: 'pay', quote: last.quote }, authorize));
    assert.equal(attempts, 0);
    const receipt = await actions.checkout!('123', { kind: 'pay', quote: last.quote }, authorize);
    assert.equal(receipt.phase, 'unknown');
    await assert.rejects(actions.checkout!('123', { kind: 'pay', quote: last.quote }, authorize));
    assert.equal(attempts, 1);
    await page.goto('https://www.vinted.de/');
    const next = vintedBrowserActions(browser);
    const quote = await next.checkout!('123', open, authorize);
    await page.locator('#payment').evaluate((node) => (node.textContent = 'andere Karte'));
    await assert.rejects(next.checkout!('123', { kind: 'pay', quote: quote.quote }, authorize));
    assert.equal(attempts, 1);
    await page.goto('https://www.vinted.de/');
    const verified = vintedBrowserActions(browser);
    const approved = await verified.checkout!('123', open, authorize);
    const paid = await verified.checkout!('123', { kind: 'pay', quote: approved.quote }, authorize);
    assert.equal(paid.phase, 'submitted');
    assert.equal(attempts, 2);
  } finally {
    await browser.close();
  }
});
