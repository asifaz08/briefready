const { test } = require('node:test'); const assert = require('node:assert'); const L = require('../lib/logic');
const SRC = 'We need an online shop where Customers can pay by card.\nThe site should be user-friendly. Launch by June. Maybe a blog.';
const run = r => L.validateAnalysis({ requirements: [r] }, SRC).requirements[0];
const base = { classification: 'Confirmed', support: 'direct', supportReason: 'client states card payment', explanation: 'e' };
test('valid evidence stays Confirmed; exact original text preserved', () => {
  const r = run({ ...base, title: 'Card payments', quote: 'customers can pay by card' });
  assert.strictEqual(r.classification, 'Confirmed'); assert.strictEqual(r.quote, 'Customers can pay by card'); assert.strictEqual(r.origin, 'client-statement');
});
test('unrelated quote is downgraded', () => assert.strictEqual(run({ ...base, title: 'Launch deadline', quote: 'Customers can pay by card' }).classification, 'Unclear'));
test('partially relevant quote is downgraded even with matching words', () => {
  const r = run({ ...base, support: 'partial', title: 'Card payments', quote: 'Customers can pay by card' });
  assert.strictEqual(r.classification, 'Unclear'); assert.match(r.explanation, /partially/); assert.strictEqual(r.evidenceVerified, false);
});
test('unsupported claims: missing quote, fabricated quote, no justification', () => {
  assert.strictEqual(run({ ...base, title: 'Card payments', quote: '' }).classification, 'Unclear');
  assert.strictEqual(run({ ...base, title: 'Card payments', quote: 'clients pay with bitcoin' }).classification, 'Unclear');
  assert.strictEqual(run({ ...base, supportReason: '', title: 'Card payments', quote: 'pay by card' }).classification, 'Unclear');
});
test('keyword overlap alone never confirms', () => assert.strictEqual(run({ classification: 'Confirmed', title: 'Card payments', quote: 'pay by card', explanation: 'e' }).classification, 'Unclear'));
test('Missing stays separate, no quote; unclear keeps real quote unverified', () => {
  const m = run({ classification: 'Missing', title: 'Budget', quote: 'Launch by June' }); assert.strictEqual(m.classification, 'Missing'); assert.strictEqual(m.quote, ''); assert.strictEqual(m.origin, 'ai-identified');
  const u = run({ classification: 'Unclear', title: 'Blog', quote: 'Maybe a blog' }); assert.strictEqual(u.classification, 'Unclear'); assert.strictEqual(u.quote, 'Maybe a blog'); assert.strictEqual(u.evidenceVerified, false);
});
test('AI suggestions are separate and labelled; never in requirements', () => {
  const a = L.validateAnalysis({ requirements: [], aiSuggestions: [{ title: 'Add 2FA', rationale: 'r' }] }, SRC);
  assert.strictEqual(a.requirements.length, 0); assert.strictEqual(a.aiSuggestions[0].origin, 'ai-suggestion');
});
test('prompt includes title, client and request', () => { const p = L.buildPrompt({ title: 'Shop', client: 'Acme', request: SRC }); assert.ok(p.includes('"Shop"') && p.includes('"Acme"') && p.includes(SRC)); });
