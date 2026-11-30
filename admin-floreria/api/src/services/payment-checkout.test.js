const assert = require('node:assert/strict');
const { test, afterEach } = require('node:test');

// SMTP deliberately never responds: opening checkout must still finish.
const emailPath = require.resolve('./emailService');
require.cache[emailPath] = { id: emailPath, filename: emailPath, loaded: true, exports: {
  sendNewOrderAlert: () => new Promise(() => {}),
} };
const { createPendingPayphoneOrder, finalizePayphoneOrder } = require('./payphoneOrderService');
const { createPaypalCheckoutOrder, capturePaypalCheckoutOrder } = require('./paypalOrderService');
const realFetch = global.fetch;
afterEach(() => { global.fetch = realFetch; });

function database(overrides = {}) {
  let order = {
    id: 'local-order', clientTransactionId: 'client-123', orderNumber: 'DIFIORI-TEST',
    total: 25, paymentStatus: 'PENDING', orderNotes: 'PayPal Order ID: REMOTE123',
    discount_coupon_id: 'coupon', ...overrides,
  };
  let couponUses = 0;
  const db = {
    company: { findFirst: async () => ({ name: 'DIFIORI', settings: { paymentSettings: {
      paypalEnvironment: 'live', paypalLiveClientId: 'test-client', paypalLiveClientSecret: 'test-secret',
      payphoneEnvironment: 'live', payphoneLiveToken: 'test-token', payphoneLiveStoreId: 'test-store',
    } } }) },
    product: { findFirst: async () => ({ id: 'product', name: 'Flores' }) },
    order: {
      findUnique: async () => ({ ...order }),
      create: async ({ data }) => { order = { ...order, ...data }; return { ...order }; },
      update: async ({ data }) => { order = { ...order, ...data }; return { ...order }; },
      updateMany: async ({ where, data }) => {
        if (where.paymentStatus?.not === order.paymentStatus) return { count: 0 };
        order = { ...order, ...data }; return { count: 1 };
      },
    },
    orderItem: { createMany: async () => ({ count: 1 }) },
    coupons: { update: async () => { couponUses++; } },
    $transaction: async (callback) => callback(db),
    get saved() { return { ...order }; },
    get couponUses() { return couponUses; },
  };
  return db;
}
function captureData({ status = 'COMPLETED', amount = '25.00', currency = 'USD', customId = 'client-123' } = {}) {
  return { id: 'REMOTE123', status: 'COMPLETED', payer: { email_address: 'buyer@example.com' }, purchase_units: [{
    custom_id: customId, payments: { captures: [{ id: 'CAPTURE123', status, amount: { value: amount, currency_code: currency } }] },
  }] };
}
function providerResponses(responses) {
  const calls = [];
  global.fetch = async (url, options = {}) => {
    calls.push({ url, ...options });
    const [status, data] = responses.shift() || [];
    assert.ok(status, `Unexpected provider request: ${url}`);
    return new Response(JSON.stringify(data), { status });
  };
  return calls;
}
const paypalPayload = { paypalOrderId: 'REMOTE123', clientTransactionId: 'client-123' };
const checkoutPayload = {
  productId: 'product', productName: 'Flores', productPrice: 25, quantity: 1,
  receiverName: 'Recibe Prueba', receiverPhone: '+593999999999', senderName: 'Envia Prueba',
  senderEmail: 'test@example.invalid', senderPhone: '+593999999999',
  deliveryDateTime: '2026-12-01T12:00', exactAddress: 'Direccion de prueba', sector: 'Guayaquil',
  total: 25, shippingCost: 0, storeUrl: 'https://difiori.com.ec',
  callbackUrl: 'https://difiori.com.ec/payment-result', cancellationUrl: 'https://difiori.com.ec/payment-result',
};

test('PayPhone creates a session even when SMTP never responds', { timeout: 2000 }, async () => {
  const result = await createPendingPayphoneOrder(database(), checkoutPayload);
  assert.equal(result.amountInCents, 2500);
  assert.equal(result.order.paymentStatus, 'PENDING');
});
test('PayPal reaches approval even when SMTP never responds', { timeout: 2000 }, async () => {
  const calls = providerResponses([[200, { access_token: 'test' }], [201, {
    id: 'REMOTE123', links: [{ rel: 'payer-action', href: 'https://www.paypal.com/checkoutnow?token=REMOTE123' }],
  }]]);
  const db = database();
  const result = await createPaypalCheckoutOrder(db, checkoutPayload);
  assert.match(result.approveUrl, /paypal.com/);
  assert.match(calls[1].headers['PayPal-Request-Id'], /^create-/);
  assert.match(db.saved.orderNotes, /PayPal Order ID: REMOTE123/);
});
test('PayPal retrieves an already captured payment and persists PAID with capture metadata', async () => {
  const calls = providerResponses([[200, { access_token: 'test' }], [422, { details: [{ issue: 'ORDER_ALREADY_CAPTURED' }] }], [200, captureData()]]);
  const db = database();
  const result = await capturePaypalCheckoutOrder(db, paypalPayload);
  assert.equal(result.paymentStatus, 'PAID');
  assert.equal(db.saved.paymentStatus, 'PAID');
  assert.match(db.saved.orderNotes, /PayPal Capture ID: CAPTURE123/);
  assert.equal(db.couponUses, 1);
  assert.equal(calls[1].headers['PayPal-Request-Id'], 'capture-client-123');
  assert.equal(calls[2].method, undefined);
  await capturePaypalCheckoutOrder(db, paypalPayload);
  assert.equal(calls.length, 3);
  assert.equal(db.couponUses, 1);
});
test('PayPal refuses a remote order belonging to another checkout before capture', async () => {
  const calls = providerResponses([]);
  const db = database();
  await assert.rejects(capturePaypalCheckoutOrder(db, { ...paypalPayload, paypalOrderId: 'OTHER' }), { statusCode: 409 });
  assert.equal(calls.length, 0);
  assert.equal(db.saved.paymentStatus, 'PENDING');
});
test('A missing PayPal token does not cancel the order', async () => {
  const db = database();
  await assert.rejects(capturePaypalCheckoutOrder(db, { clientTransactionId: 'client-123' }), { statusCode: 400 });
  assert.equal(db.saved.paymentStatus, 'PENDING');
});
test('An unapproved PayPal order stays pending for retry', async () => {
  providerResponses([[200, { access_token: 'test' }], [422, { details: [{ issue: 'ORDER_NOT_APPROVED' }] }]]);
  const db = database();
  await assert.rejects(capturePaypalCheckoutOrder(db, paypalPayload), /No llegaste a aprobar/);
  assert.equal(db.saved.paymentStatus, 'PENDING');
});
test('PayPal pending capture is not a card rejection', async () => {
  providerResponses([[200, { access_token: 'test' }], [201, captureData({ status: 'PENDING' })]]);
  const db = database();
  assert.equal((await capturePaypalCheckoutOrder(db, paypalPayload)).paymentStatus, 'PENDING');
  assert.equal(db.couponUses, 0);
});
for (const [name, values] of Object.entries({ currency: { currency: 'EUR' }, reference: { customId: 'OTHER' }, amount: { amount: '1.00' }, invalidAmount: { amount: 'invalid' } })) {
  test(`PayPal validates ${name} before marking PAID`, async () => {
    providerResponses([[200, { access_token: 'test' }], [201, captureData(values)]]);
    const db = database();
    await assert.rejects(capturePaypalCheckoutOrder(db, paypalPayload));
    assert.equal(db.saved.paymentStatus, 'PENDING');
    assert.equal(db.couponUses, 0);
  });
}
test('A different payer email records a note and keeps capture and coupon accounting', async () => {
  providerResponses([[200, { access_token: 'test' }], [201, captureData()]]);
  const db = database({ orderNotes: 'PayPal Order ID: REMOTE123 | Correo PayPal indicado: another@example.com' });
  const result = await capturePaypalCheckoutOrder(db, paypalPayload);
  assert.equal(result.paymentStatus, 'PAID');
  assert.equal(result.emailMismatch, true);
  assert.match(db.saved.orderNotes, /PayPal Capture ID: CAPTURE123/);
  assert.equal(db.couponUses, 1);
});
test('PayPal can reconcile a previously cancelled local order with a confirmed capture', async () => {
  providerResponses([[200, { access_token: 'test' }], [201, captureData()]]);
  const db = database({ paymentStatus: 'CANCELLED' });
  assert.equal((await capturePaypalCheckoutOrder(db, paypalPayload)).paymentStatus, 'PAID');
});
test('Concurrent PayPal confirmations count the coupon once', async () => {
  global.fetch = async (url) => new Response(JSON.stringify(url.includes('oauth2') ? { access_token: 'test' } : captureData()), { status: 200 });
  const db = database();
  await Promise.all([capturePaypalCheckoutOrder(db, paypalPayload), capturePaypalCheckoutOrder(db, paypalPayload)]);
  assert.equal(db.saved.paymentStatus, 'PAID');
  assert.equal(db.couponUses, 1);
});
const phonePayload = { clientTransactionId: 'client-123', payphoneTransactionId: 123, transactionStatus: 'Approved', amount: 2500 };
test('PayPhone pending status stays pending, then can be confirmed', async () => {
  const db = database();
  assert.equal((await finalizePayphoneOrder(db, { ...phonePayload, transactionStatus: 'Pending' })).paymentStatus, 'PENDING');
  assert.equal((await finalizePayphoneOrder(db, phonePayload)).paymentStatus, 'PAID');
});
test('PayPhone can reconcile a previous failure with a verified approval', async () => {
  const db = database({ paymentStatus: 'FAILED' });
  assert.equal((await finalizePayphoneOrder(db, phonePayload)).paymentStatus, 'PAID');
});
test('PayPhone rejects approval without the confirmed amount', async () => {
  const db = database();
  await assert.rejects(finalizePayphoneOrder(db, { ...phonePayload, amount: undefined }));
  assert.equal(db.saved.paymentStatus, 'PENDING');
});
test('Concurrent PayPhone approvals count the coupon once and cannot be cancelled later', async () => {
  const db = database();
  await Promise.all([finalizePayphoneOrder(db, phonePayload), finalizePayphoneOrder(db, phonePayload)]);
  assert.equal(db.couponUses, 1);
  assert.equal((await finalizePayphoneOrder(db, { ...phonePayload, transactionStatus: 'Canceled' })).paymentStatus, 'PAID');
});
test('Legacy PayPhone finalize verifies with provider instead of trusting browser approval', async () => {
  const db = database();
  const prismaPath = require.resolve('../lib/prisma');
  require.cache[prismaPath] = { id: prismaPath, filename: prismaPath, loaded: true, exports: { db } };
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/payphone', require('../routes/external/payphone'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const response = await realFetch(`http://127.0.0.1:${server.address().port}/payphone/finalize`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientTransactionId: 'client-123', transactionStatus: 'Approved', amount: 2500 }),
    });
    assert.equal(response.status, 400);
    assert.equal(db.saved.paymentStatus, 'PENDING');
    const calls = providerResponses([[200, {
      clientTransactionId: 'client-123', transactionId: 123, transactionStatus: 'Canceled', amount: 2500,
    }]]);
    const verified = await realFetch(`http://127.0.0.1:${server.address().port}/payphone/finalize`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 123, clientTransactionId: 'client-123', transactionStatus: 'Approved', amount: 2500 }),
    });
    assert.equal(verified.status, 200);
    assert.equal(db.saved.paymentStatus, 'CANCELLED');
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /paymentbox.*\/api\/confirm/);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
