export const eur = (amount: string) => ({ amount, currency_code: 'EUR' });
const line = (title: string, value: string) => ({ title, price: eur(value) });
export const purchaseId = 'example_1234567890123';
export function checkoutResponse() {
  return {
    code: 0,
    checkout: {
      id: purchaseId,
      components: {
        order_summary_v2: {
          order_items: [{ id: 88 }],
          fees_and_discounts: [
            line('Artikel', '55.00'),
            line('Vinted-Gebühr', '3.45'),
            line('Versand', '5.19'),
          ],
          subtotal: line('Zwischensumme', '63.64'),
          deductions: [line('Aus deinem Geldbeutel', '-24.00')],
        },
        pay_button_v2: { total: line('Gesamtpreis', '39.64') },
        shipping_address: {
          address: {
            user_id: 123,
            is_complete: true,
            line1: 'Testweg 1',
            postal_code: '12345',
            city: 'Teststadt',
          },
        },
        shipping_pickup_options: {
          address_is_missing: false,
          selected_pickup_option: 2,
          pickup_options: {
            home: { price: eur('6.19') },
            pickup: { price: eur('5.19'), contains_different_prices: true },
          },
        },
        payment_method: {
          selected_payment_method: { pay_in_method: { translated_name: 'PayPal' } },
        },
      },
    },
  };
}
