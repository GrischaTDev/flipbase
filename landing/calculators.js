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
  // 1. Reselling-Margen- & § 25a-Rechner
  // ---------------------------------------------------------------------------
  var TAX_META = {
    diff_25a: {
      label: 'Differenzbesteuerung (§ 25a UStG)',
      clause:
        'Gebrauchtgegenstände / Sonderregelung gem. § 25a UStG (Differenzbesteuerung). Kein gesonderter Ausweis der Umsatzsteuer.',
    },
    kleinunternehmer_19: {
      label: 'Kleinunternehmer (§ 19 UStG)',
      clause: 'Gemäß § 19 UStG wird keine Umsatzsteuer berechnet (Kleinunternehmerstatus).',
    },
    regular_19: {
      label: 'Regelbesteuerung (19 % USt)',
      clause: 'Enthält 19 % gesetzliche Umsatzsteuer.',
    },
  };

  function calcPlatformFee(platform, grossRevenue, customPct) {
    if (platform === 'ebay_mode') {
      if (grossRevenue <= 0) return 0;
      var variable = money(grossRevenue * 0.12);
      var orderFee = grossRevenue > 10 ? 0.45 : 0.35;
      return money((variable + orderFee) * 1.19);
    }
    if (platform === 'custom') {
      return money(grossRevenue * (nonNegative(customPct) / 100));
    }
    return 0;
  }

  function computeMarginForMode(mode, values) {
    var grossRevenue = money(values.salePrice + values.shippingRevenue);
    var platformFee = calcPlatformFee(values.platform, grossRevenue, values.customFeePct);
    var operatingCosts = money(platformFee + values.shippingCost + values.otherCost);
    var totalCosts = money(values.purchasePrice + operatingCosts);
    var taxMargin = 0;
    var taxBase = 0;
    var vat = 0;

    if (mode === 'diff_25a') {
      taxMargin = Math.max(0, money(grossRevenue - values.purchasePrice));
      taxBase = money(taxMargin / 1.19);
      vat = money(taxMargin - taxBase);
    } else if (mode === 'regular_19') {
      taxBase = money(grossRevenue / 1.19);
      vat = money(grossRevenue - taxBase);
    }

    var netProfit = money(grossRevenue - totalCosts - vat);
    var marginPct = grossRevenue > 0 ? roundPercent((netProfit / grossRevenue) * 100) : 0;
    var roiPct = totalCosts > 0 ? roundPercent((netProfit / totalCosts) * 100) : 0;

    return {
      grossRevenue: grossRevenue,
      platformFee: platformFee,
      operatingCosts: operatingCosts,
      totalCosts: totalCosts,
      taxMargin: taxMargin,
      taxBase: taxBase,
      vat: vat,
      netProfit: netProfit,
      marginPct: marginPct,
      roiPct: roiPct,
    };
  }

  function initMarginCalculator(root) {
    var modeButtons = Array.prototype.slice.call(root.querySelectorAll('[data-tax-mode]'));
    var saleInput = root.querySelector('#margin-sale-price');
    var purchaseInput = root.querySelector('#margin-purchase-price');
    var platformSelect = root.querySelector('#margin-platform');
    var customFeeWrap = root.querySelector('#margin-custom-fee-wrap');
    var customFeeInput = root.querySelector('#margin-custom-fee-pct');
    var shippingRevInput = root.querySelector('#margin-shipping-revenue');
    var shippingCostInput = root.querySelector('#margin-shipping-cost');
    var otherCostInput = root.querySelector('#margin-other-cost');
    var profitNode = root.querySelector('[data-out="profit"]');
    var clauseNode = root.querySelector('[data-out="clause"]');
    var activeMode = 'diff_25a';
    var usedEmitted = false;

    function update() {
      var values = {
        salePrice: parseNumberInput(saleInput),
        purchasePrice: parseNumberInput(purchaseInput),
        platform: platformSelect ? platformSelect.value : 'vinted',
        customFeePct: parseNumberInput(customFeeInput),
        shippingRevenue: parseNumberInput(shippingRevInput),
        shippingCost: parseNumberInput(shippingCostInput),
        otherCost: parseNumberInput(otherCostInput),
      };

      if (customFeeWrap) customFeeWrap.hidden = values.platform !== 'custom';

      modeButtons.forEach(function (button) {
        var selected = button.dataset.taxMode === activeMode;
        button.setAttribute('aria-pressed', String(selected));
      });

      var current = computeMarginForMode(activeMode, values);
      setText(root, '[data-out="profit"]', formatSignedEuro(current.netProfit));
      setTone(profitNode, current.netProfit);
      setText(root, '[data-out="margin"]', formatPct(current.marginPct));
      setText(root, '[data-out="roi"]', formatPct(current.roiPct));
      setText(root, '[data-out="vat"]', formatEuro(current.vat));

      setText(root, '[data-out="gross-revenue"]', formatEuro(current.grossRevenue));
      setText(root, '[data-out="purchase-cost"]', formatEuro(values.purchasePrice));
      setText(root, '[data-out="platform-fee"]', formatEuro(current.platformFee));
      setText(
        root,
        '[data-out="shipping-other"]',
        formatEuro(money(values.shippingCost + values.otherCost)),
      );
      setText(root, '[data-out="tax-base"]', formatEuro(current.taxBase));
      setText(root, '[data-out="vat-detail"]', formatEuro(current.vat));
      setText(root, '[data-out="profit-detail"]', formatSignedEuro(current.netProfit));

      if (clauseNode) clauseNode.textContent = TAX_META[activeMode].clause;

      ['diff_25a', 'kleinunternehmer_19', 'regular_19'].forEach(function (mode) {
        var rowResult = computeMarginForMode(mode, values);
        var row = root.querySelector('[data-compare-row="' + mode + '"]');
        if (row) row.classList.toggle('is-active', mode === activeMode);
        setText(root, '[data-cmp-vat="' + mode + '"]', formatEuro(rowResult.vat));
        setText(root, '[data-cmp-profit="' + mode + '"]', formatSignedEuro(rowResult.netProfit));
        setText(root, '[data-cmp-margin="' + mode + '"]', formatPct(rowResult.marginPct));
      });
    }

    function markUsed() {
      if (usedEmitted) return;
      usedEmitted = true;
      emitCalculatorUsed('margin');
    }

    modeButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        activeMode = button.dataset.taxMode || 'diff_25a';
        update();
        markUsed();
      });
    });

    [
      saleInput,
      purchaseInput,
      platformSelect,
      customFeeInput,
      shippingRevInput,
      shippingCostInput,
      otherCostInput,
    ].forEach(function (input) {
      if (!input) return;
      input.addEventListener('input', function () {
        update();
        markUsed();
      });
      input.addEventListener('change', function () {
        update();
        markUsed();
      });
    });

    update();
  }

  // ---------------------------------------------------------------------------
  // 2. eBay.de Gebührenrechner (1:1 zu src/app/features/ebay-fee-calculator/ebay-fees.ts)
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
      var privIntFee = input.destination === 'germany' ? 0 : money(transactionAmount * 0.05);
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
      if (intShipWrap) intShipWrap.hidden = !(isBusiness && input.destination !== 'germany');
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

  document.querySelectorAll('[data-margin-calculator]').forEach(initMarginCalculator);
  document.querySelectorAll('[data-ebay-calculator]').forEach(initEbayCalculator);
})();
