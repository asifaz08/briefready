
// Shared by the browser (window.BriefLogic) and Node tests.
(function (root) {
'use strict';

const FRONTEND_TIMEOUT_MS = 29000;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[c]));

function migrate(p) {
  const a = p.analysis = p.analysis || {};

  ['requirements', 'ambiguities', 'missingEssentials', 'aiSuggestions']
    .forEach(k => {
      if (!Array.isArray(a[k])) a[k] = [];
    });

  p.descs = p.descs || {};
  p.answers = p.answers || {};

  for (const k of Object.keys(p.answers)) {
    if (typeof p.answers[k] === 'string') {
      p.answers[k] = { text: p.answers[k], confirmed: false };
    }
  }

  if (!Array.isArray(p.missing)) {
    p.missing = a.missingEssentials.map(m => ({ ...m }));
  }

  p.finalNotes = p.finalNotes || '';

  if (p.summary == null) {
    p.summary = a.executiveSummary || '';
  }

  return p;
}

function loadProjects(storage, key) {
  try {
    const raw = storage.getItem(key);
    const arr = raw ? JSON.parse(raw) : [];

    if (!Array.isArray(arr)) {
      return { ok: true, projects: [], recovered: true };
    }

    return {
      ok: true,
      projects: arr
        .filter(p => p && p.id && p.analysis)
        .map(migrate)
    };
  } catch {
    return { ok: false, projects: [] };
  }
}

function guard() {
  let busy = false;

  return {
    start() {
      if (busy) return false;
      busy = true;
      return true;
    },
    end() {
      busy = false;
    },
    get busy() {
      return busy;
    }
  };
}

const ans = (p, k) =>
  ((p.answers[k] && p.answers[k].text) || '').trim();

const questions = p => [
  ...new Set([
    ...p.analysis.ambiguities.map(a => a.question),
    ...p.missing.map(m => m.question)
  ].filter(Boolean))
];

// An answer is resolved only after explicit client confirmation.
const isConfirmed = (p, k) =>
  Boolean(p.answers[k]?.confirmed && ans(p, k));

const pending = p =>
  questions(p).filter(q => !isConfirmed(p, q));

const unresolved = p =>
  p.analysis.requirements.filter(
    r => r.classification !== 'Confirmed' && !isConfirmed(p, r.id)
  );

const label = (p, k) =>
  p.answers[k].confirmed
    ? 'Client-confirmed clarification'
    : 'Clarification answer (NOT yet confirmed by client)';

// Original analysis is never mutated; answers stay separate and labelled.
function buildFinal(p) {
  const out = [];

  p.analysis.requirements.forEach(r => {
    if (r.classification === 'Confirmed') {
      out.push({
        title: r.title,
        text: p.descs[r.id] ?? r.explanation,
        source: 'Client statement (quote verified by automated check)',
        quote: r.quote
      });
    } else if (ans(p, r.id)) {
      out.push({
        title: r.title,
        text: ans(p, r.id),
        source: label(p, r.id)
      });
    }
  });

  questions(p).forEach(q => {
    if (ans(p, q)) {
      out.push({
        title: q,
        text: ans(p, q),
        source: label(p, q)
      });
    }
  });

  return out;
}

const buildFinalText = p =>
  buildFinal(p)
    .map(i => `- ${i.title} [${i.source}]: ${i.text}`)
    .join('\n');

const ul = (a, f) =>
  a.length
    ? `<ul>${a.map(f).join('')}</ul>`
    : '<p><i>None.</i></p>';

function renderDoc(p) {
  const R = p.analysis.requirements;
  const d = r => esc(p.descs[r.id] ?? r.explanation);
  const fin = buildFinal(p);
  const un = pending(p);

  return `<div id="doc">
<h1>${esc(p.title)}</h1>
<p class="mu">Client: ${esc(p.client || '—')} · Analysed ${esc(new Date(p.createdAt).toLocaleDateString())} · Model ${esc(p.model)}</p>

<p class="mu">Source labels: <b>Client statement</b> = verified quote from the client's request · <b>Clarification</b> = answer collected later · <b>AI</b> = AI-generated, not a client requirement. Automated verification is a safeguard, not a guarantee.</p>

<h2>Executive summary</h2>
<p>${esc(p.summary)}</p>

<h2>Confirmed requirements</h2>
${ul(R.filter(r => r.classification === 'Confirmed'), r =>
  `<li><b>${esc(r.title)}</b> <span class="src">Client statement</span><br>${d(r)}<br><i>“${esc(r.quote)}”</i></li>`
)}

<h2>Unclear requirements</h2>
${ul(R.filter(r => r.classification === 'Unclear'), r =>
  `<li><b>${esc(r.title)}</b> <span class="src">Client mention · unverified</span><br>${d(r)}${r.quote ? `<br><i>“${esc(r.quote)}”</i>` : ''}</li>`
)}

<h2>Missing information</h2>
${ul(p.missing, m =>
  `<li><b>${esc(m.title)}</b> <span class="src">AI-identified gap</span><br>${esc(m.why)}</li>`
)}

<h2>Vague terms</h2>
${ul(p.analysis.ambiguities, x =>
  `<li>“${esc(x.phrase)}” — missing: ${esc(x.missingDetail)}</li>`
)}

<h2>Clarification questions &amp; answers</h2>
${ul(questions(p), q =>
  `<li>${esc(q)}<br>${ans(p, q)
    ? `<b>Answer:</b> ${esc(ans(p, q))} <span class="src">${esc(label(p, q))}</span>`
    : '<i>Unanswered</i>'}</li>`
)}

<h2>Updated final requirements</h2>
${ul(fin, i =>
  `<li><b>${esc(i.title)}</b> <span class="src">${esc(i.source)}</span><br>${esc(i.text)}</li>`
)}

${p.finalNotes
  ? `<h2>Final brief notes (edited)</h2><p style="white-space:pre-wrap">${esc(p.finalNotes)}</p>`
  : ''}

<h2>Unresolved</h2>
<p>${unresolved(p).length} requirement(s) and ${un.length} question(s) still open.</p>
${un.length ? ul(un, q => `<li>${esc(q)}</li>`) : ''}

<h2>AI suggestions (not client requirements)</h2>
${ul(p.analysis.aiSuggestions, s =>
  `<li><b>${esc(s.title)}</b> <span class="src">AI suggestion</span><br>${esc(s.rationale)}</li>`
)}
</div>`;
}

const api = {
  FRONTEND_TIMEOUT_MS,
  esc,
  migrate,
  loadProjects,
  guard,
  questions,
  pending,
  unresolved,
  buildFinal,
  buildFinalText,
  renderDoc
};

root.BriefLogic = api;

if (typeof module !== 'undefined' && module.exports) {
  module.exports = api;
}

})(typeof window !== 'undefined' ? window : globalThis);
