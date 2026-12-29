const INFINITEPAY_API_URL = 'https://api.checkout.infinitepay.io';
const REQUEST_TIMEOUT_MS = 4000;

function getAccountOptions({ apiKey, handle }) {
  const normalizedApiKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  const normalizedHandle = typeof handle === 'string' ? handle.trim() : '';

  if (!normalizedApiKey && !normalizedHandle) {
    throw new Error('Configure uma API Key ou uma InfiniteTag da InfinitePay.');
  }

  return {
    headers: normalizedApiKey ? { 'X-Api-Key': normalizedApiKey } : {},
    handle: normalizedApiKey ? undefined : normalizedHandle
  };
}

async function readResponse(response, operation) {
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`A InfinitePay retornou uma resposta inválida ao ${operation}.`);
  }

  if (!response.ok) {
    throw new Error(`A InfinitePay recusou a solicitação de ${operation} (HTTP ${response.status}).`);
  }

  return data;
}

export async function createInfinitePayCheckout({
  apiKey,
  handle,
  items,
  orderNsu,
  redirectUrl,
  fetchImpl = fetch
}) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('O checkout precisa conter ao menos um item.');
  }
  if (typeof orderNsu !== 'string' || !orderNsu.trim()) {
    throw new Error('O identificador do pedido da InfinitePay é obrigatório.');
  }
  let validRedirectUrl;
  if (redirectUrl !== undefined && redirectUrl !== null && redirectUrl !== '') {
    try {
      validRedirectUrl = new URL(redirectUrl);
    } catch {
      throw new Error('A URL de retorno do checkout é inválida.');
    }
    if (validRedirectUrl.protocol !== 'https:') {
      throw new Error('A URL de retorno do checkout deve usar HTTPS.');
    }
  }

  for (const item of items) {
    if (
      !Number.isSafeInteger(item.quantity) ||
      item.quantity < 1 ||
      !Number.isSafeInteger(item.price) ||
      item.price < 1 ||
      typeof item.description !== 'string' ||
      !item.description.trim()
    ) {
      throw new Error('Os itens enviados à InfinitePay são inválidos.');
    }
  }

  const account = getAccountOptions({ apiKey, handle });
  const requestBody = {
    ...(account.handle ? { handle: account.handle } : {}),
    items,
    order_nsu: orderNsu.trim(),
    ...(validRedirectUrl ? { redirect_url: validRedirectUrl.toString() } : {})
  };

  const response = await fetchImpl(`${INFINITEPAY_API_URL}/links`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...account.headers
    },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  const data = await readResponse(response, 'criar o link de pagamento');
  let checkoutUrl;
  try {
    checkoutUrl = new URL(data.url);
  } catch {
    throw new Error('A InfinitePay não retornou uma URL de checkout válida.');
  }
  if (checkoutUrl.protocol !== 'https:') {
    throw new Error('A InfinitePay retornou uma URL de checkout insegura.');
  }

  return checkoutUrl.toString();
}

export async function checkInfinitePayPayment({
  apiKey,
  handle,
  orderNsu,
  transactionNsu,
  slug,
  fetchImpl = fetch
}) {
  const account = getAccountOptions({ apiKey, handle });
  const response = await fetchImpl(`${INFINITEPAY_API_URL}/payment_check`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...account.headers
    },
    body: JSON.stringify({
      ...(account.handle ? { handle: account.handle } : {}),
      order_nsu: orderNsu,
      transaction_nsu: transactionNsu,
      slug
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  const data = await readResponse(response, 'consultar o pagamento');

  if (data.success !== true) {
    throw new Error('A InfinitePay não conseguiu validar o pagamento.');
  }
  if (typeof data.paid !== 'boolean') {
    throw new Error('A InfinitePay retornou um status de pagamento inválido.');
  }
  if (!data.paid) return { paid: false };

  if (!Number.isSafeInteger(data.amount) || !['pix', 'credit_card'].includes(data.capture_method)) {
    throw new Error('A InfinitePay retornou dados de pagamento inválidos.');
  }

  return {
    paid: true,
    amount: data.amount,
    captureMethod: data.capture_method
  };
}
