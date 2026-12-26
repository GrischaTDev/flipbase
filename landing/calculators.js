(function () {
  var EURO = new Intl.NumberFormat('de-DE', {
    style: 'currency',
    currency: 'EUR',
  });
  var PCT = new Intl.NumberFormat('de-DE', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

  function money(value) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  function roundPercent(value) {
    return Math.round((value + Number.EPSILON) * 10) / 10;
  }

  function nonNegative(value) {
    return Number.isFinite(value) ? Math.max(0, value) : 0;
  }

  function parseNumberInput(element) {
    if (!element) return 0;
    var raw = String(element.value || '')
      .trim()
      .replace(',', '.');
    var parsed = Number.parseFloat(raw);
    return nonNegative(parsed);
  }

  function formatEuro(value) {
    return EURO.format(money(value));
  }

  function formatPct(value) {
    return PCT.format(roundPercent(value)) + ' %';
  }

  function formatSignedEuro(value) {
    var rounded = money(value);
    if (rounded > 0) return '+' + formatEuro(rounded);
    return formatEuro(rounded);
  }

  function percentLabel(rate) {
    return (
      (rate * 100).toLocaleString('de-DE', {
        maximumFractionDigits: 2,
      }) + ' %'
    );
  }

  function emitCalculatorUsed(type) {
    document.dispatchEvent(
      new CustomEvent('flipbase:calculator-used', {
        detail: { calculator_type: type },
      }),
    );
  }

  function setText(root, selector, text) {
    var node = root.querySelector(selector);
    if (node) node.textContent = text;
  }

  function setTone(node, value) {
    if (!node) return;
    node.classList.remove('is-positive', 'is-negative');
    if (value > 0) node.classList.add('is-positive');
    else if (value < 0) node.classList.add('is-negative');
  }

  // ---------------------------------------------------------------------------
  // Gemeinsame eBay.de-Gebührenlogik (1:1 zu src/app/features/ebay-fee-calculator/ebay-fees.ts)
  // ---------------------------------------------------------------------------
  var EBAY_CATEGORY_RULES = {
    'electronics-devices': { mode: 'flat', rate: 0.07, recommerceRate: 0.05 },
    'electronics-accessories': { mode: 'flat', rate: 0.12, recommerceRate: 0.05 },
    'auto-parts': { mode: 'tiered', rate: 0.12, rateAbove: 0.03, threshold: 990 },
    'auto-entertainment': {
      mode: 'tiered',
      rate: 0.065,
      rateAbove: 0.03,
      threshold: 990,
      shopThreshold: 300,
    },
    'wheels-tires': { mode: 'tiered', rate: 0.065, rateAbove: 0.03, threshold: 990 },
    'moto-clothing': { mode: 'tiered', rate: 0.11, rateAbove: 0.03, threshold: 990 },
    'business-office': { mode: 'flat', rate: 0.14, recommerceRate: 0.05 },
    garden: { mode: 'flat', rate: 0.13, recommerceRate: 0.05 },
    diy: { mode: 'flat', rate: 0.13, recommerceRate: 0.05 },
    'clothing-accessories': { mode: 'tiered', rate: 0.12, rateAbove: 0.03, threshold: 990 },
    sneakers: { mode: 'sneakers', under100Rate: 0.12, rate: 0.07, rateAbove: 0.03, threshold: 990 },
    'watches-jewelry': {
      mode: 'tiered',
      rate: 0.16,
      rateAbove: 0.03,
      threshold: 990,
      shopThreshold: 500,
    },
    'watch-parts': {
      mode: 'tiered',
      rate: 0.14,
      rateAbove: 0.03,
      threshold: 990,
      shopThreshold: 400,
    },
    watches: {
      mode: 'tiered',
      rate: 0.11,
      rateAbove: 0.03,
      threshold: 990,
      shopThreshold: 400,
    },
    coins: { mode: 'tiered', rate: 0.065, rateAbove: 0.03, threshold: 990 },
    media: { mode: 'tiered', rate: 0.12, rateAbove: 0.03, threshold: 990 },
    'musical-instruments': { mode: 'flat', rate: 0.11, recommerceRate: 0.05 },
    nfts: { mode: 'flat', rate: 0.05 },
    'standard-recommerce': { mode: 'flat', rate: 0.14, recommerceRate: 0.05 },
    'model-trading': { mode: 'tiered', rate: 0.11, rateAbove: 0.03, threshold: 990 },
    collectibles: { mode: 'tiered', rate: 0.12, rateAbove: 0.03, threshold: 990 },
  };

  var RECOMMERCE_CONDITIONS = {
    'new-other': true,
    refurbished: true,
    'seller-refurbished': true,
    used: true,
    'used-excellent': true,
    'used-good': true,
    'used-acceptable': true,
  };

  var BUSINESS_INTERNATIONAL_RATE = {
    germany: 0,
    'eurozone-sweden': 0,
    'europe-us-canada': 0.016,
    uk: 0.012,
    'rest-world': 0.033,
  };

  function tieredFee(amount, threshold, rate, rateAbove) {
    var lower = Math.min(amount, threshold);
    var upper = Math.max(0, amount - threshold);
    return money(lower * rate + upper * rateAbove);
  }

  function calcEbayVariableFee(rule, transactionAmount, input) {
    if (rule.mode === 'flat') {
      var rate =
        rule.recommerceRate !== undefined && RECOMMERCE_CONDITIONS[input.condition]
          ? rule.recommerceRate
          : rule.rate;
      return money(transactionAmount * rate);
    }
    if (rule.mode === 'sneakers') {
      if (input.salePrice < 100) return money(transactionAmount * rule.under100Rate);
      return tieredFee(transactionAmount, rule.threshold, rule.rate, rule.rateAbove);
    }
    if (rule.recommerceRate !== undefined && RECOMMERCE_CONDITIONS[input.condition]) {
      return money(transactionAmount * rule.recommerceRate);
    }
    var threshold =
      input.shopType !== 'none' && rule.shopThreshold !== undefined
        ? rule.shopThreshold
        : rule.threshold;
    return tieredFee(transactionAmount, threshold, rule.rate, rule.rateAbove);
  }

  function describeEbayRule(rule, input) {
    if (rule.mode === 'flat') {
      if (rule.recommerceRate !== undefined && RECOMMERCE_CONDITIONS[input.condition]) {
        return percentLabel(rule.recommerceRate) + ' Re-Commerce-Verkaufsprovision';
      }
      return percentLabel(rule.rate) + ' Verkaufsprovision';
    }
    if (rule.mode === 'sneakers') {
      if (input.salePrice < 100) {
        return percentLabel(rule.under100Rate) + ' für Sneaker unter 100 €';
      }
      return percentLabel(rule.rate) + ' bis 990 €, darüber ' + percentLabel(rule.rateAbove);
    }
    if (rule.recommerceRate !== undefined && RECOMMERCE_CONDITIONS[input.condition]) {
      return percentLabel(rule.recommerceRate) + ' Re-Commerce-Verkaufsprovision';
    }
    var threshold =
      input.shopType !== 'none' && rule.shopThreshold !== undefined
        ? rule.shopThreshold
        : rule.threshold;
    return (
      percentLabel(rule.rate) +
      ' bis ' +
      threshold.toLocaleString('de-DE') +
      ' €, darüber ' +
      percentLabel(rule.rateAbove)
    );
  }

  function calcBusinessListingFee(input) {
    if (!input.listingOutsideFreeQuota) return 0;
    if (input.listingFormat === 'auction') return 0.5;
    if (input.shopType === 'basic') return 0.1;
    if (input.shopType === 'top') return 0.05;
    if (input.shopType === 'premium' || input.shopType === 'platinum') return 0;
    return 0.35;
  }

  function computeEbayFees(input) {
    var transactionAmount = money(input.salePrice + input.buyerShipping);
    var ownCosts = money(input.purchaseCost + input.actualShippingCost + input.packagingCost);

    if (input.sellerType === 'private') {
      var privListingFee = input.listingOutsideFreeQuota ? 0.5 : 0;
      var privIntFee =
        input.destination === 'germany' || input.useEbayInternationalShipping
          ? 0
          : money(transactionAmount * 0.05);
      var privPromotedFee = money(transactionAmount * (input.promotedRatePercent / 100));
      var privTotal = money(privListingFee + privIntFee + privPromotedFee);
      var privPayout = money(transactionAmount - privTotal);
      var privProfit = money(privPayout - ownCosts);
      return {
        transactionAmount: transactionAmount,
        variableFee: 0,
        orderFee: 0,
        platinumDiscount: 0,
        finalValueFee: 0,
        listingFee: privListingFee,
        internationalFee: privIntFee,
        promotedFee: privPromotedFee,
        feeVat: 0,
        ebayFeesTotal: privTotal,
        payoutAfterEbay: privPayout,
        ownCosts: ownCosts,
        profit: privProfit,
        marginPercent:
          transactionAmount > 0 ? roundPercent((privProfit / transactionAmount) * 100) : 0,
        roiPercent: ownCosts > 0 ? roundPercent((privProfit / ownCosts) * 100) : 0,
        effectiveEbayFeePercent:
          transactionAmount > 0 ? roundPercent((privTotal / transactionAmount) * 100) : 0,
        ruleLabel:
          input.destination === 'germany'
            ? 'Privatverkauf innerhalb Deutschlands: keine Verkaufsprovision'
            : input.useEbayInternationalShipping
              ? 'Privatverkauf über eBay.de ins Ausland mit qualifiziertem eBay-Versand: keine internationale Gebühr'
              : 'Privatverkauf über eBay.de ins Ausland: 5 % internationale Gebühr',
      };
    }

    var rule = EBAY_CATEGORY_RULES[input.category] || EBAY_CATEGORY_RULES['clothing-accessories'];
    var variableFee = calcEbayVariableFee(rule, transactionAmount, input);
    var orderFee = transactionAmount > 10 ? 0.45 : 0.35;
    var discountBase = money(variableFee + orderFee);
    var platinumDiscount = input.shopType === 'platinum' ? money(discountBase * 0.1) : 0;
    var finalValueFee = money(discountBase - platinumDiscount);
    var listingFee = calcBusinessListingFee(input);
    var internationalFee = input.useEbayInternationalShipping
      ? 0
      : money(transactionAmount * (BUSINESS_INTERNATIONAL_RATE[input.destination] || 0));
    var promotedFee = money(transactionAmount * (input.promotedRatePercent / 100));
    var feesBeforeVat = money(finalValueFee + listingFee + internationalFee + promotedFee);
    var feeVat = input.includeBusinessFeeVat ? money(feesBeforeVat * 0.19) : 0;
    var ebayFeesTotal = money(feesBeforeVat + feeVat);
    var payoutAfterEbay = money(transactionAmount - ebayFeesTotal);
    var profit = money(payoutAfterEbay - ownCosts);

    return {
      transactionAmount: transactionAmount,
      variableFee: variableFee,
      orderFee: orderFee,
      platinumDiscount: platinumDiscount,
      finalValueFee: finalValueFee,
      listingFee: listingFee,
      internationalFee: internationalFee,
      promotedFee: promotedFee,
      feeVat: feeVat,
      ebayFeesTotal: ebayFeesTotal,
      payoutAfterEbay: payoutAfterEbay,
      ownCosts: ownCosts,
      profit: profit,
      marginPercent: transactionAmount > 0 ? roundPercent((profit / transactionAmount) * 100) : 0,
      roiPercent: ownCosts > 0 ? roundPercent((profit / ownCosts) * 100) : 0,
      effectiveEbayFeePercent:
        transactionAmount > 0 ? roundPercent((ebayFeesTotal / transactionAmount) * 100) : 0,
      ruleLabel: describeEbayRule(rule, input),
    };
  }

  // ---------------------------------------------------------------------------
  // 1. Plattform-Gebühren- & Gewinnvergleich (Vinted vs. eBay vs. Kleinanzeigen)
  // ---------------------------------------------------------------------------
  var TAX_META = {
    diff_25a: {
      clause:
        'Gebrauchtgegenstände / Sonderregelung gem. § 25a UStG (Differenzbesteuerung). Kein gesonderter Ausweis der Umsatzsteuer.',
    },
    kleinunternehmer_19: {
      clause: 'Gemäß § 19 UStG wird keine Umsatzsteuer berechnet (Kleinunternehmerstatus).',
    },
    regular_19: {
      clause: 'Enthält 19 % gesetzliche Umsatzsteuer.',
    },
  };

  function calcSaleVat(mode, grossRevenue, purchasePrice) {
    if (mode === 'diff_25a') {
      var margin = Math.max(0, money(grossRevenue - purchasePrice));
      var base = money(margin / 1.19);
      return { base: base, vat: money(margin - base) };
    }
    if (mode === 'regular_19') {
      var regBase = money(grossRevenue / 1.19);
      return { base: regBase, vat: money(grossRevenue - regBase) };
    }
    return { base: 0, vat: 0 };
  }

  function initPlatformCompareCalculator(root) {
    var saleInput = root.querySelector('#cmp-sale-price');
    var purchaseInput = root.querySelector('#cmp-purchase-price');
    var extraInput = root.querySelector('#cmp-extra-cost');
    var categorySelect = root.querySelector('#cmp-ebay-category');
    var conditionSelect = root.querySelector('#cmp-condition');
    var ebayVatCheck = root.querySelector('#cmp-ebay-vat');
    var ebayVatWrap = root.querySelector('#cmp-ebay-vat-wrap');
    var sellerButtons = Array.prototype.slice.call(root.querySelectorAll('[data-cmp-ebay-seller]'));
    var taxButtons = Array.prototype.slice.call(root.querySelectorAll('[data-tax-mode]'));
    var clauseNode = root.querySelector('[data-out="clause"]');
    var ebaySellerType = 'business';
    var activeTaxMode = 'diff_25a';
    var usedEmitted = false;

    function computeForTax(mode, values) {
      var salePrice = values.salePrice;
      var purchasePrice = values.purchasePrice;
      var extraCost = values.extraCost;
      var vatResult = calcSaleVat(mode, salePrice, purchasePrice);

      var vintedFee = 0;
      var vintedBuyerProtection = salePrice > 0 ? money(0.7 + salePrice * 0.05) : 0;
      var vintedBuyerTotal = money(salePrice + vintedBuyerProtection);
      var vintedProfit = money(salePrice - purchasePrice - extraCost - vintedFee - vatResult.vat);
      var vintedMargin = salePrice > 0 ? roundPercent((vintedProfit / salePrice) * 100) : 0;

      var ebayResult = computeEbayFees({
        sellerType: values.ebaySellerType,
        shopType: 'none',
        category: values.category,
        condition: values.condition,
        salePrice: salePrice,
        buyerShipping: 0,
        purchaseCost: purchasePrice,
        actualShippingCost: 0,
        packagingCost: extraCost,
        promotedRatePercent: 0,
        destination: 'germany',
        useEbayInternationalShipping: false,
        includeBusinessFeeVat: values.includeEbayVat,
        listingOutsideFreeQuota: false,
        listingFormat: 'fixed-price',
      });
      var ebayFee = ebayResult.ebayFeesTotal;
      var ebayProfit = money(salePrice - purchasePrice - extraCost - ebayFee - vatResult.vat);
      var ebayMargin = salePrice > 0 ? roundPercent((ebayProfit / salePrice) * 100) : 0;

      var kaFee = 0;
      var kaProfit = money(salePrice - purchasePrice - extraCost - kaFee - vatResult.vat);
      var kaMargin = salePrice > 0 ? roundPercent((kaProfit / salePrice) * 100) : 0;

      return {
        vat: vatResult.vat,
        taxBase: vatResult.base,
        vinted: {
          fee: vintedFee,
          buyerProtection: vintedBuyerProtection,
          buyerTotal: vintedBuyerTotal,
          profit: vintedProfit,
          margin: vintedMargin,
        },
        ebay: {
          fee: ebayFee,
          ruleLabel: ebayResult.ruleLabel,
          profit: ebayProfit,
          margin: ebayMargin,
        },
        kleinanzeigen: {
          fee: kaFee,
          profit: kaProfit,
          margin: kaMargin,
        },
      };
    }

    function updatePlatformCard(key, profit, margin) {
      var card = root.querySelector('[data-platform-card="' + key + '"]');
      var profitNode = root.querySelector('[data-out="' + key + '-profit"]');
      setText(root, '[data-out="' + key + '-profit"]', formatSignedEuro(profit));
      setTone(profitNode, profit);
      setText(root, '[data-out="' + key + '-margin"]', formatPct(margin));
      return card;
    }

    function update() {
      var values = {
        salePrice: parseNumberInput(saleInput),
        purchasePrice: parseNumberInput(purchaseInput),
        extraCost: parseNumberInput(extraInput),
        ebaySellerType: ebaySellerType,
        category: categorySelect ? categorySelect.value : 'clothing-accessories',
        condition: conditionSelect ? conditionSelect.value : 'used',
        includeEbayVat: Boolean(ebayVatCheck && ebayVatCheck.checked),
      };

      sellerButtons.forEach(function (button) {
        button.setAttribute(
          'aria-pressed',
          String(button.dataset.cmpEbaySeller === ebaySellerType),
        );
      });
      taxButtons.forEach(function (button) {
        button.setAttribute('aria-pressed', String(button.dataset.taxMode === activeTaxMode));
      });
      if (ebayVatWrap) ebayVatWrap.hidden = ebaySellerType !== 'business';

      var current = computeForTax(activeTaxMode, values);

      var vintedCard = updatePlatformCard('vinted', current.vinted.profit, current.vinted.margin);
      setText(root, '[data-out="vinted-fee"]', formatEuro(current.vinted.fee));
      setText(root, '[data-out="vinted-vat"]', formatEuro(current.vat));
      setText(root, '[data-out="vinted-buyer-price"]', formatEuro(current.vinted.buyerTotal));
      setText(
        root,
        '[data-out="vinted-protection"]',
        formatEuro(current.vinted.buyerProtection) + ' Käuferschutz',
      );

      var ebayCard = updatePlatformCard('ebay', current.ebay.profit, current.ebay.margin);
      setText(root, '[data-out="ebay-fee"]', formatEuro(current.ebay.fee));
      setText(root, '[data-out="ebay-vat"]', formatEuro(current.vat));
      setText(root, '[data-out="ebay-rule"]', current.ebay.ruleLabel);

      var kaCard = updatePlatformCard(
        'kleinanzeigen',
        current.kleinanzeigen.profit,
        current.kleinanzeigen.margin,
      );
      setText(root, '[data-out="kleinanzeigen-fee"]', formatEuro(current.kleinanzeigen.fee));
      setText(root, '[data-out="kleinanzeigen-vat"]', formatEuro(current.vat));

      var bestProfit = Math.max(
        current.vinted.profit,
        current.ebay.profit,
        current.kleinanzeigen.profit,
      );
      [
        ['vinted', vintedCard, current.vinted.profit],
        ['ebay', ebayCard, current.ebay.profit],
        ['kleinanzeigen', kaCard, current.kleinanzeigen.profit],
      ].forEach(function (entry) {
        var isBest = entry[2] === bestProfit && values.salePrice > 0;
        if (entry[1]) entry[1].classList.toggle('is-best', isBest);
        var badge = root.querySelector('[data-best-badge="' + entry[0] + '"]');
        if (badge) badge.hidden = !isBest;
      });

      if (clauseNode) clauseNode.textContent = TAX_META[activeTaxMode].clause;

      ['diff_25a', 'kleinunternehmer_19', 'regular_19'].forEach(function (mode) {
        var rowResult = computeForTax(mode, values);
        var row = root.querySelector('[data-compare-row="' + mode + '"]');
        if (row) row.classList.toggle('is-active', mode === activeTaxMode);
        setText(root, '[data-cmp-vat="' + mode + '"]', formatEuro(rowResult.vat));
        setText(
          root,
          '[data-cmp-vinted="' + mode + '"]',
          formatSignedEuro(rowResult.vinted.profit),
        );
        setText(root, '[data-cmp-ebay="' + mode + '"]', formatSignedEuro(rowResult.ebay.profit));
      });
    }

    function markUsed() {
      if (usedEmitted) return;
      usedEmitted = true;
      emitCalculatorUsed('platform_compare');
    }

    sellerButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        ebaySellerType = button.dataset.cmpEbaySeller === 'private' ? 'private' : 'business';
        update();
        markUsed();
      });
    });

    taxButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        activeTaxMode = button.dataset.taxMode || 'diff_25a';
        update();
        markUsed();
      });
    });

    [saleInput, purchaseInput, extraInput, categorySelect, conditionSelect, ebayVatCheck].forEach(
      function (control) {
        if (!control) return;
        control.addEventListener('input', function () {
          update();
          markUsed();
        });
        control.addEventListener('change', function () {
          update();
          markUsed();
        });
      },
    );

    update();
  }

  // ---------------------------------------------------------------------------
  // 2. eBay.de Gebührenrechner
  // ---------------------------------------------------------------------------
  function initEbayCalculator(root) {
    var sellerButtons = Array.prototype.slice.call(root.querySelectorAll('[data-ebay-seller]'));
    var categorySelect = root.querySelector('#ebay-category');
    var conditionSelect = root.querySelector('#ebay-condition');
    var shopSelect = root.querySelector('#ebay-shop');
    var destinationSelect = root.querySelector('#ebay-destination');
    var formatSelect = root.querySelector('#ebay-format');
    var formatWrap = root.querySelector('#ebay-format-wrap');
    var saleInput = root.querySelector('#ebay-sale-price');
    var buyerShippingInput = root.querySelector('#ebay-buyer-shipping');
    var purchaseInput = root.querySelector('#ebay-purchase-cost');
    var actualShippingInput = root.querySelector('#ebay-actual-shipping');
    var packagingInput = root.querySelector('#ebay-packaging-cost');
    var promotedInput = root.querySelector('#ebay-promoted-rate');
    var vatCheck = root.querySelector('#ebay-include-vat');
    var quotaCheck = root.querySelector('#ebay-outside-quota');
    var intShipCheck = root.querySelector('#ebay-international-shipping');
    var intShipWrap = root.querySelector('#ebay-international-shipping-wrap');
    var intShipLabel = root.querySelector('[data-ebay-int-ship-label]');
    var vatWrap = root.querySelector('#ebay-vat-wrap');
    var businessOnlyNodes = Array.prototype.slice.call(
      root.querySelectorAll('[data-business-only]'),
    );
    var sneakerHint = root.querySelector('#ebay-sneaker-hint');
    var platinumRow = root.querySelector('#ebay-platinum-row');
    var profitNode = root.querySelector('[data-out="profit"]');
    var sellerType = 'business';
    var usedEmitted = false;

    function update() {
      var input = {
        sellerType: sellerType,
        shopType: shopSelect ? shopSelect.value : 'none',
        category: categorySelect ? categorySelect.value : 'clothing-accessories',
        condition: conditionSelect ? conditionSelect.value : 'used',
        salePrice: parseNumberInput(saleInput),
        buyerShipping: parseNumberInput(buyerShippingInput),
        purchaseCost: parseNumberInput(purchaseInput),
        actualShippingCost: parseNumberInput(actualShippingInput),
        packagingCost: parseNumberInput(packagingInput),
        promotedRatePercent: parseNumberInput(promotedInput),
        destination: destinationSelect ? destinationSelect.value : 'germany',
        useEbayInternationalShipping: Boolean(intShipCheck && intShipCheck.checked),
        includeBusinessFeeVat: Boolean(vatCheck && vatCheck.checked),
        listingOutsideFreeQuota: Boolean(quotaCheck && quotaCheck.checked),
        listingFormat: formatSelect ? formatSelect.value : 'fixed-price',
      };

      sellerButtons.forEach(function (button) {
        button.setAttribute('aria-pressed', String(button.dataset.ebaySeller === sellerType));
      });

      var isBusiness = sellerType === 'business';
      businessOnlyNodes.forEach(function (node) {
        node.hidden = !isBusiness;
      });
      if (vatWrap) vatWrap.hidden = !isBusiness;
      if (formatWrap) formatWrap.hidden = !(isBusiness && input.listingOutsideFreeQuota);
      if (intShipWrap) intShipWrap.hidden = input.destination === 'germany';
      if (intShipLabel) {
        intShipLabel.textContent = isBusiness
          ? 'eBay International Shipping genutzt (keine internationale Gebühr)'
          : 'Qualifizierter Versand über eBay genutzt (0 % statt 5 % Auslandsgebühr)';
      }
      if (sneakerHint) {
        sneakerHint.hidden = !(
          isBusiness &&
          input.category === 'clothing-accessories' &&
          input.salePrice >= 100
        );
      }

      var result = computeEbayFees(input);
      setText(root, '[data-out="profit"]', formatSignedEuro(result.profit));
      setTone(profitNode, result.profit);
      setText(root, '[data-out="fees-total"]', formatEuro(result.ebayFeesTotal));
      setText(
        root,
        '[data-out="fees-pct"]',
        formatPct(result.effectiveEbayFeePercent) + ' vom Transaktionsbetrag',
      );
      setText(root, '[data-out="payout"]', formatEuro(result.payoutAfterEbay));
      setText(
        root,
        '[data-out="margin-roi"]',
        formatPct(result.marginPercent) + ' / ' + formatPct(result.roiPercent),
      );
      setText(root, '[data-out="rule-label"]', result.ruleLabel);
      setText(root, '[data-out="transaction-amount"]', formatEuro(result.transactionAmount));
      setText(root, '[data-out="variable-fee"]', formatEuro(result.variableFee));
      setText(root, '[data-out="order-fee"]', formatEuro(result.orderFee));
      if (platinumRow) platinumRow.hidden = result.platinumDiscount <= 0;
      setText(root, '[data-out="platinum-discount"]', '−' + formatEuro(result.platinumDiscount));
      setText(root, '[data-out="listing-fee"]', formatEuro(result.listingFee));
      setText(root, '[data-out="international-fee"]', formatEuro(result.internationalFee));
      setText(root, '[data-out="promoted-fee"]', formatEuro(result.promotedFee));
      setText(root, '[data-out="fee-vat"]', formatEuro(result.feeVat));
      setText(root, '[data-out="own-costs"]', formatEuro(result.ownCosts));
      setText(root, '[data-out="profit-detail"]', formatSignedEuro(result.profit));
    }

    function markUsed() {
      if (usedEmitted) return;
      usedEmitted = true;
      emitCalculatorUsed('ebay_fees');
    }

    sellerButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        sellerType = button.dataset.ebaySeller === 'private' ? 'private' : 'business';
        update();
        markUsed();
      });
    });

    [
      categorySelect,
      conditionSelect,
      shopSelect,
      destinationSelect,
      formatSelect,
      saleInput,
      buyerShippingInput,
      purchaseInput,
      actualShippingInput,
      packagingInput,
      promotedInput,
      vatCheck,
      quotaCheck,
      intShipCheck,
    ].forEach(function (control) {
      if (!control) return;
      control.addEventListener('input', function () {
        update();
        markUsed();
      });
      control.addEventListener('change', function () {
        update();
        markUsed();
      });
    });

    update();
  }

  document.querySelectorAll('[data-platform-compare]').forEach(initPlatformCompareCalculator);
  document.querySelectorAll('[data-ebay-calculator]').forEach(initEbayCalculator);
})();
