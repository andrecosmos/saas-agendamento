import test from 'node:test';
import assert from 'node:assert/strict';

import {
  checkInfinitePayPayment,
  createInfinitePayCheckout
} from './infinitePay.js';

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data
  };
}

test('creates checkout links with cent-valued items and keeps the API key server-side', async () => {
  let request;
  const checkoutUrl = await createInfinitePayCheckout({
    apiKey: 'secret-key',
    handle: 'ignored-handle',
    items: [{ quantity: 1, price: 1250, description: 'Corte - Studio' }],
    orderNsu: 'appointment-1',
    redirectUrl: 'https://example.com/studio?checkout_return=success',
    fetchImpl: async (url, options) => {
      request = { url, options };
      return jsonResponse({ url: 'https://checkout.infinitepay.io/link/123' });
    }
  });

  assert.equal(request.url, 'https://api.checkout.infinitepay.io/links');
  assert.equal(request.options.headers['X-Api-Key'], 'secret-key');
  assert.deepEqual(JSON.parse(request.options.body), {
    items: [{ quantity: 1, price: 1250, description: 'Corte - Studio' }],
    order_nsu: 'appointment-1',
    redirect_url: 'https://example.com/studio?checkout_return=success'
  });
  assert.equal(checkoutUrl, 'https://checkout.infinitepay.io/link/123');
});

test('uses the handle in the request body when no API key is configured', async () => {
  let requestBody;
  await createInfinitePayCheckout({
    handle: 'studio-handle',
    items: [{ quantity: 1, price: 1000, description: 'Serviço' }],
    orderNsu: 'appointment-1',
    redirectUrl: 'https://example.com/studio',
    fetchImpl: async (_url, options) => {
      requestBody = JSON.parse(options.body);
      return jsonResponse({ url: 'https://checkout.infinitepay.io/link/123' });
    }
  });

  assert.equal(requestBody.handle, 'studio-handle');
});

test('creates admin checkout links without a redirect URL when it is omitted', async () => {
  let requestBody;
  await createInfinitePayCheckout({
    handle: 'studio-handle',
    items: [{ quantity: 1, price: 1000, description: 'Agendamento: Corte' }],
    orderNsu: 'appointment-1',
    fetchImpl: async (_url, options) => {
      requestBody = JSON.parse(options.body);
      return jsonResponse({ url: 'https://checkout.infinitepay.io/link/123' });
    }
  });

  assert.equal(requestBody.redirect_url, undefined);
});

test('rejects non-HTTPS checkout URLs and API errors', async () => {
  await assert.rejects(
    createInfinitePayCheckout({
      handle: 'studio',
      items: [{ quantity: 1, price: 1000, description: 'Serviço' }],
      orderNsu: 'appointment-1',
      redirectUrl: 'https://example.com/studio',
      fetchImpl: async () => jsonResponse({ url: 'http://checkout.infinitepay.io/link/123' })
    }),
    /URL de checkout insegura/
  );

  await assert.rejects(
    createInfinitePayCheckout({
      handle: 'studio',
      items: [{ quantity: 1, price: 1000, description: 'Serviço' }],
      orderNsu: 'appointment-1',
      redirectUrl: 'https://example.com/studio',
      fetchImpl: async () => jsonResponse({}, 401)
    }),
    /HTTP 401/
  );
});

test('verifies payment state and amount through the InfinitePay API', async () => {
  let request;
  const payment = await checkInfinitePayPayment({
    apiKey: 'secret-key',
    orderNsu: 'appointment-1',
    transactionNsu: 'transaction-1',
    slug: 'invoice-1',
    fetchImpl: async (url, options) => {
      request = { url, options };
      return jsonResponse({
        success: true,
        paid: true,
        amount: 1250,
        paid_amount: 1260,
        capture_method: 'pix'
      });
    }
  });

  assert.equal(request.url, 'https://api.checkout.infinitepay.io/payment_check');
  assert.equal(request.options.headers['X-Api-Key'], 'secret-key');
  assert.deepEqual(JSON.parse(request.options.body), {
    order_nsu: 'appointment-1',
    transaction_nsu: 'transaction-1',
    slug: 'invoice-1'
  });
  assert.deepEqual(payment, { paid: true, amount: 1250, captureMethod: 'pix' });
});

test('distinguishes an unpaid checkout from an invalid payment response', async () => {
  const paymentInput = {
    handle: 'studio-handle',
    orderNsu: 'appointment-1',
    transactionNsu: 'transaction-1',
    slug: 'invoice-1'
  };

  const unpaidPayment = await checkInfinitePayPayment({
    ...paymentInput,
    fetchImpl: async () => jsonResponse({ success: true, paid: false })
  });
  assert.deepEqual(unpaidPayment, { paid: false });

  await assert.rejects(
    checkInfinitePayPayment({
      ...paymentInput,
      fetchImpl: async () => jsonResponse({ success: true })
    }),
    /status de pagamento inválido/
  );
});
