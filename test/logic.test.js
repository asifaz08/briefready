
const { test } = require('node:test');
const assert = require('node:assert');
const L = require('../lib/logic');
const handler = require('../api/brief');

const SRC = 'We need an online shop where customers can pay by card. The site should be user-friendly and fast. Launch by June.';

const mk = (method, body) => {
  const r = { code: 0, h: {} };
  r.setHeader = (k, v) => r.h[k] = v;
  r.status = c => { r.code = c; return r; };
  r.json = j => { r.body = j; return r; };
  return [{ method, body }, r];
};

const gem = j => async () => ({
  ok: true,
  status: 200,
  json: async () => ({
    candidates: [{
      content: {
        parts: [{
          text: typeof j === 'string' ? j : JSON.stringify(j)
        }]
      }
    }]
  })
});

test('input validation', () => {
  assert.ok(L.validateInput(null));
  assert.ok(L.validateInput({ request: '' }));
  assert.ok(L.validateInput({ request: 'short' }));
  assert.ok(L.validateInput({ request: 'x'.repeat(9000) }));
  assert.ok(L.validateInput({ request: 5 }));
  assert.strictEqual(L.validateInput({ request: SRC }), null);
});

test('evidence safeguards: fabricated/mismatched quotes are downgraded', () => {
  const a = L.validateAnalysis({
    requirements: [
      { title: 'Card payments', classification: 'Confirmed', support: 'direct', supportReason: 'states it', quote: 'customers can pay by card', explanation: 'x' },
      { title: 'Card payments', classification: 'Confirmed', support: 'direct', supportReason: 'states it', quote: 'invented sentence not in text', explanation: 'x' },
      { title: 'Launch deadline', classification: 'Confirmed', support: 'direct', supportReason: 'states it', quote: 'customers can pay by card', explanation: 'unrelated quote' },
      { title: 'Admin panel', classification: 'Missing', quote: 'Launch by June', explanation: 'x' }
    ]
  }, SRC).requirements;

  assert.deepStrictEqual(
    a.map(r => r.classification),
    ['Confirmed', 'Unclear', 'Unclear', 'Missing']
  );
  assert.strictEqual(a[3].quote, '');
});

test('schema validation rejects garbage', () => {
  assert.throws(() => L.validateAnalysis({}, SRC));
  assert.throws(() => L.validateAnalysis(null, SRC));
});

test('vague-term detection and hallucinated phrases dropped', () => {
  assert.deepStrictEqual(L.detectVague(SRC), ['user-friendly', 'fast']);

  const a = L.validateAnalysis({
    requirements: [],
    ambiguities: [
      { phrase: 'fast', reason: 'r', missingDetail: 'd', question: 'q' },
      { phrase: 'scalable', reason: 'r' }
    ]
  }, SRC);

  assert.strictEqual(a.ambiguities.length, 1);
});

test('missing requirements are preserved', () => {
  const a = L.validateAnalysis({
    requirements: [],
    missingEssentials: [{ title: 'Budget', why: 'w', question: 'q' }]
  }, SRC);

  assert.strictEqual(a.missingEssentials[0].title, 'Budget');
});

test('api: method, validation, config', async () => {
  let [q, r] = mk('GET');
  await handler(q, r);
  assert.strictEqual(r.code, 405);

  [q, r] = mk('POST', '{bad');
  await handler(q, r);
  assert.strictEqual(r.code, 400);

  [q, r] = mk('POST', { request: SRC });
  delete process.env.GEMINI_API_KEY;
  await handler(q, r);
  assert.strictEqual(r.code, 500);
});

test('api: success, invalid JSON, upstream error, timeout; no key leak', async () => {
  process.env.GEMINI_API_KEY = 'SECRETKEY';
  process.env.GEMINI_MODEL = 'test-model';
  const orig = global.fetch;

  try {
    global.fetch = gem({
      briefTitle: 'T',
      executiveSummary: 'S',
      requirements: [{
        title: 'Card payments',
        classification: 'Confirmed',
        support: 'direct',
        supportReason: 'states it',
        quote: 'customers can pay by card',
        explanation: 'e'
      }]
    });

    let [q, r] = mk('POST', { request: SRC });
    await handler(q, r);

    assert.strictEqual(r.code, 200);
    assert.strictEqual(r.body.meta.model, 'gemini-3.5-flash-lite');
    assert.ok(r.body.analysis.requirements[0].evidenceVerified);

    global.fetch = gem('not json');
    [q, r] = mk('POST', { request: SRC });
    await handler(q, r);
    assert.strictEqual(r.code, 502);

    global.fetch = async () => ({
      ok: false,
      status: 500,
      json: async () => ({})
    });

    [q, r] = mk('POST', { request: SRC });
    await handler(q, r);

    assert.strictEqual(r.code, 502);
    assert.ok(!JSON.stringify(r.body).includes('SECRETKEY'));

    process.env.BRIEF_TIMEOUT_MS = '40';

    global.fetch = (u, o) => new Promise((_, rej) =>
      o.signal.addEventListener('abort', () =>
        rej(Object.assign(new Error('a'), { name: 'AbortError' }))
      )
    );

    [q, r] = mk('POST', { request: SRC });
    await handler(q, r);
    assert.strictEqual(r.code, 504);

  } finally {
    global.fetch = orig;
    delete process.env.BRIEF_TIMEOUT_MS;
    delete process.env.GEMINI_MODEL;
  }
});
