
const { test } = require('node:test');
const assert = require('node:assert');
const B = require('../lib/brief');
const L = require('../lib/logic');
const handler = require('../api/brief');

const mkP = () => B.migrate({
  id: '1',
  title: 'Shop <x>',
  client: 'Acme',
  request: 'req',
  createdAt: '2026-01-01T00:00:00Z',
  model: 'm',
  analysis: {
    executiveSummary: 'S',
    requirements: [
      {
        id: 'R1',
        title: 'Card payments',
        classification: 'Confirmed',
        quote: 'pay by card',
        explanation: 'e1',
        evidenceVerified: true,
        origin: 'client-statement'
      },
      {
        id: 'R2',
        title: 'Speed',
        classification: 'Unclear',
        quote: '',
        explanation: 'e2'
      }
    ],
    ambiguities: [
      {
        phrase: 'fast',
        reason: 'r',
        missingDetail: 'ms',
        question: 'How fast?'
      }
    ],
    missingEssentials: [
      {
        title: 'Budget',
        why: 'w',
        question: 'Budget?'
      }
    ],
    aiSuggestions: [
      { title: 'Add 2FA', rationale: 'r' }
    ]
  }
});

test('storage recovery: valid, corrupt JSON, wrong shape, throwing storage, legacy string answers', () => {
  const st = v => ({ getItem: () => v });

  assert.strictEqual(
    B.loadProjects(st(JSON.stringify([mkP()])), 'k').projects.length,
    1
  );

  assert.strictEqual(B.loadProjects(st('{bad'), 'k').ok, false);
  assert.strictEqual(B.loadProjects(st('{"a":1}'), 'k').projects.length, 0);

  assert.strictEqual(
    B.loadProjects({
      getItem() { throw new Error('x'); }
    }, 'k').ok,
    false
  );

  const legacy = B.loadProjects(
    st(JSON.stringify([
      {
        id: 'z',
        analysis: { requirements: [] },
        answers: { Q: 'hi' }
      }
    ])),
    'k'
  ).projects[0];

  assert.deepStrictEqual(
    legacy.answers.Q,
    { text: 'hi', confirmed: false }
  );
});

test('repeated submissions blocked by guard', () => {
  const g = B.guard();
  assert.ok(g.start());
  assert.ok(!g.start());
  g.end();
  assert.ok(g.start());
});

test('clarification: original analysis untouched, confirmation required, answers labelled', () => {
  const p = mkP();
  const before = JSON.stringify(p.analysis);

  p.answers['How fast?'] = {
    text: 'Under 2s',
    confirmed: false
  };

  p.answers.R2 = {
    text: 'LCP < 2.5s',
    confirmed: true
  };

  p.descs.R1 = 'edited';
  p.summary = 'new';

  assert.strictEqual(JSON.stringify(p.analysis), before);
  assert.strictEqual(p.analysis.requirements[0].quote, 'pay by card');

  const f = B.buildFinal(p);

  assert.match(
    f.find(i => i.title === 'How fast?').source,
    /NOT yet confirmed/
  );

  assert.match(
    f.find(i => i.title === 'Speed').source,
    /^Client-confirmed/
  );

  assert.deepStrictEqual(
    B.pending(p),
    ['How fast?', 'Budget?']
  );

  assert.strictEqual(B.unresolved(p).length, 0);

  p.answers['How fast?'].confirmed = true;

  assert.deepStrictEqual(B.pending(p), ['Budget?']);

  assert.match(
    B.buildFinal(p).find(i => i.title === 'How fast?').source,
    /^Client-confirmed/
  );

  assert.match(
    B.buildFinalText(p),
    /Card payments.*edited/
  );
});

test('PDF document contains all required sections, labels, and escapes HTML', () => {
  const p = mkP();

  p.answers['Budget?'] = {
    text: '5k',
    confirmed: false
  };

  p.finalNotes = 'note';

  const h = B.renderDoc(p);

  for (const s of [
    'Executive summary',
    'Confirmed requirements',
    'Unclear requirements',
    'Missing information',
    'Vague terms',
    'Clarification questions',
    'Updated final requirements',
    'Unresolved',
    'AI suggestions',
    'Client statement',
    'AI suggestion',
    'NOT yet confirmed',
    'Acme',
    'Final brief notes'
  ]) {
    assert.ok(h.includes(s), s);
  }

  assert.ok(h.includes('Shop &lt;x&gt;') && !h.includes('<x>'));
});

test('frontend timeout > backend timeout', () => {
  assert.ok(L.BACKEND_TIMEOUT_MS < B.FRONTEND_TIMEOUT_MS);
  assert.ok(B.FRONTEND_TIMEOUT_MS < 30000);
});

const mk = body => {
  const r = {};

  r.setHeader = () => {};
  r.status = c => {
    r.code = c;
    return r;
  };
  r.json = j => {
    r.body = j;
    return r;
  };

  return [
    { method: 'POST', body },
    r
  ];
};

const SRC =
  'We need an online shop where customers can pay by card. Launch by June.';

const gem = o => async () => ({
  ok: true,
  status: 200,
  json: async () => o
});

const call = async (f, body = { request: SRC }) => {
  const o = global.fetch;
  global.fetch = f;

  try {
    const [q, r] = mk(body);
    await handler(q, r);
    return r;
  } finally {
    global.fetch = o;
  }
};

test('api: fixed model, title/client sent, rate limit, blocked, empty, malformed', async () => {
  process.env.GEMINI_API_KEY = 'K';
  process.env.GEMINI_MODEL = 'models/some-model';

  let url;
  let sent;

  const ok = {
    candidates: [
      {
        content: {
          parts: [
            { text: '{"requirements":[]}' }
          ]
        }
      }
    ]
  };

  let r = await call(
    async (u, o) => {
      url = u;
      sent = JSON.parse(o.body);
      return gem(ok)();
    },
    {
      request: SRC,
      title: 'MyShop',
      client: 'Acme'
    }
  );

  assert.strictEqual(r.code, 200);

  assert.ok(
    url.includes('/models/gemini-3.5-flash-lite:generateContent') &&
    !url.includes('models/models')
  );

  assert.ok(sent.contents[0].parts[0].text.includes('MyShop'));
  assert.strictEqual(r.body.meta.model, 'gemini-3.5-flash-lite');

  assert.strictEqual(
    (await call(async () => ({
      ok: false,
      status: 429,
      json: async () => ({ error: 'RAW secret detail' })
    }))).code,
    429
  );

  r = await call(gem({
    promptFeedback: { blockReason: 'SAFETY' }
  }));
  assert.strictEqual(r.code, 422);

  assert.strictEqual(
    (await call(gem({ candidates: [] }))).code,
    502
  );

  assert.strictEqual(
    (await call(gem({
      candidates: [{ finishReason: 'SAFETY' }]
    }))).code,
    422
  );

  assert.strictEqual(
    (await call(gem({
      candidates: [{ content: { parts: [{ text: '' }] } }]
    }))).code,
    502
  );

  assert.strictEqual(
    (await call(gem({
      candidates: [{ content: { parts: [{ text: '{"x":1}' }] } }]
    }))).code,
    502
  );

  assert.strictEqual(
    (await call(async () => {
      throw new Error('ECONNRESET key=K');
    })).code,
    502
  );

  // The fixed model must ignore environment overrides.
  process.env.GEMINI_MODEL = 'bad model!';

  r = await call(gem(ok));
  assert.strictEqual(r.code, 200);
  assert.strictEqual(r.body.meta.model, 'gemini-3.5-flash-lite');

  delete process.env.GEMINI_MODEL;
});

test('api: very long input rejected', async () => {
  process.env.GEMINI_MODEL = 'm';

  assert.strictEqual(
    (await call(
      gem({}),
      { request: 'x'.repeat(9000) }
    )).code,
    400
  );

  delete process.env.GEMINI_MODEL;
});
