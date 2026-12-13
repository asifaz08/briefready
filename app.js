(() => {
'use strict';
const KEY = 'briefready.v3', $ = s => document.querySelector(s), view = $('#view');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BL = window.BriefLogic, G = BL.guard();
let st; try { st = localStorage; } catch { st = { getItem() { throw new Error('no storage'); }, setItem() { throw new Error('no storage'); } }; }
const loaded = BL.loadProjects(st, KEY), store = { ok: loaded.ok, projects: loaded.projects };
const save = () => { try { st.setItem(KEY, JSON.stringify(store.projects)); store.ok = true; } catch { store.ok = false; alert('Could not save to browser storage. Export your brief to PDF to keep it.'); } };
const EX = { Shop: 'We need an online shop where customers can pay by card. The site should be user-friendly and fast, with a modern design. We want to launch by June.', Booking: 'Build a booking app for my salon. Clients book appointments and get reminders. It must be secure and easy to use. Maybe also a loyalty system.', Vague: 'I want a complete website for my business that looks attractive and works on phones. It should have complete functionality.' };
const NAV = [['dashboard', 'Dashboard'], ['new', 'New Analysis'], ['briefs', 'Project Briefs'], ['requirements', 'Requirements'], ['clarifications', 'Clarifications'], ['settings', 'Settings']];
const reqs = p => p.analysis.requirements, qs = BL.questions, pending = BL.pending, unresolved = BL.unresolved;

function route() {
  const [name, id] = (location.hash.slice(1) || 'dashboard').split('/');
  $('#nav').innerHTML = NAV.map(([k, l]) => `<a href="#${k}" class="${k === name || (name === 'project' && k === 'briefs') ? 'on' : ''}">${l}</a>`).join('');
  $('#side').classList.remove('open');
  const p = store.projects.find(x => x.id === id);
  ({ dashboard, new: newView, briefs, requirements, clarifications, settings, project: () => p ? project(p) : briefs() }[name] || dashboard)();
  window.scrollTo(0, 0);
}
const warn = () => store.ok ? '' : '<div class="err">Browser storage is unavailable. Work will not persist after refresh.</div>';
const list = ps => ps.map(p => `<a class="card row" style="text-decoration:none;color:inherit" href="#project/${p.id}"><span><b>${esc(p.title)}</b><br><span class="mu">${esc(p.client || 'No client')} · ${new Date(p.createdAt).toLocaleDateString()}</span></span><span class="mu">${reqs(p).length} requirements</span></a>`).join('');
const empty = '<div class="card"><b>No projects yet.</b><p class="mu">Paste a client request to create your first analysis.</p><a class="pri" href="#new">New Analysis</a></div>';
function dashboard() {
  const P = store.projects, n = f => P.reduce((a, p) => a + f(p), 0);
  view.innerHTML = `${warn()}<div class="row"><div><h1>Welcome to BriefReady</h1><p class="sub">Turn client requests into evidence-backed briefs.</p></div><a class="pri" href="#new">+ New Analysis</a></div>
  <div class="grid">${[['Projects', P.length], ['Confirmed requirements', n(p => reqs(p).filter(r => r.classification === 'Confirmed').length)], ['Unresolved requirements', n(p => unresolved(p).length)], ['Pending clarifications', n(p => pending(p).length)]].map(([l, v]) => `<div class="card stat"><b>${v}</b><span>${l}</span></div>`).join('')}</div>
  <h2>Recent projects</h2>${P.length ? list(P.slice(0, 5)) : empty}`;
}
function newView() {
  view.innerHTML = `<h1>New Analysis</h1><p class="sub">Paste the client's request exactly as received.</p><div class="card">
  <label for="t">Project title</label><input id="t" maxlength="200"><label for="c">Client name</label><input id="c" maxlength="200">
  <label for="req">Client request</label><textarea id="req" maxlength="8000"></textarea><div class="mu" id="cnt">0 / 8000 (min 30)</div>
  <p class="mu">Examples: ${Object.keys(EX).map(k => `<button data-ex="${k}">${k}</button>`).join('')}</p><div id="e" role="alert"></div>
  <button class="pri" id="go">Analyse</button><button id="clr">Clear</button></div>`;
  const r = $('#req'), cnt = () => $('#cnt').textContent = `${r.value.length} / 8000 (min 30)`;
  r.oninput = cnt; view.querySelectorAll('[data-ex]').forEach(b => b.onclick = () => { r.value = EX[b.dataset.ex]; cnt(); });
  $('#clr').onclick = () => { ['#t', '#c', '#req'].forEach(s => $(s).value = ''); $('#e').innerHTML = ''; cnt(); };
  $('#go').onclick = analyse;
}
async function analyse() {
  const text = $('#req').value.trim(), err = m => $('#e').innerHTML = `<div class="err">${esc(m)}</div>`;
  if (text.length < 30) return err(text ? 'Please enter at least 30 characters.' : 'The request is empty.');
  if (!G.start()) return; const b = $('#go'); b.disabled = true; b.textContent = 'Analysing… (up to 30s)'; $('#e').innerHTML = '';
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), BL.FRONTEND_TIMEOUT_MS);
  try {
    const r = await fetch('/api/brief', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl.signal, body: JSON.stringify({ title: $('#t').value, client: $('#c').value, request: text }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Server error (${r.status}).`);
    if (!d.analysis || !Array.isArray(d.analysis.requirements)) throw new Error('Unexpected response from server.');
    const p = { id: Date.now().toString(36), title: $('#t').value.trim() || d.analysis.briefTitle, client: $('#c').value.trim(), request: text, createdAt: d.meta.analyzedAt, model: d.meta.model, analysis: d.analysis, summary: d.analysis.executiveSummary, descs: {}, answers: {} }; BL.migrate(p);
    store.projects.unshift(p); save(); location.hash = 'project/' + p.id;
  } catch (e) { err(e.name === 'AbortError' ? 'The request timed out. Please try again.' : e instanceof TypeError ? 'Network error. Check your connection.' : e.message); b.disabled = false; b.textContent = 'Analyse'; }
  finally { clearTimeout(to); G.end(); }
}
const reqCard = (r, p) => `<div class="card"><span class="badge ${r.classification}">${r.classification}</span> <b>${esc(r.title)}</b> <span class="src">${{ 'client-statement': 'Client statement', 'client-mention': 'Client mention', 'ai-identified': 'AI-identified gap' }[r.origin] || ''}</span>
  ${r.quote ? '<div class="mu">Original evidence (unedited)</div>' : ''}${r.quote ? `<blockquote>“${esc(r.quote)}”</blockquote>` : ''}<p>${esc(r.explanation)}</p><div class="mu">${r.evidenceVerified ? '✓ Quote found verbatim in request (automated check; relevance is not guaranteed)' : r.classification === 'Missing' ? 'No evidence: not supplied by client' : '⚠ Evidence not verified (support: ' + esc(r.support) + ')'}</div></div>`;
function project(p) {
  const a = p.analysis, tab = p._tab || 'results';
  const body = tab === 'results' ? results(p) : tab === 'edit' ? edit(p) : preview(p);
  view.innerHTML = `${warn()}<div class="row noprint"><div><h1>${esc(p.title)}</h1><p class="sub">${esc(p.client || '')} · model ${esc(p.model)}</p></div><div class="tabs">${[['results', 'Results'], ['edit', 'Edit brief'], ['preview', 'Preview & PDF']].map(([k, l]) => `<button data-t="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>${body}`;
  view.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { p._tab = b.dataset.t; project(p); });
  const bind = (sel, f) => view.querySelectorAll(sel).forEach(el => el.oninput = () => { f(el); save(); });
  bind('[data-sum]', e => p.summary = e.value); bind('[data-d]', e => p.descs[e.dataset.d] = e.value); bind('[data-f]', e => p.finalNotes = e.value);
  bind('[data-a]', e => { const k = e.dataset.a; p.answers[k] = { text: e.value, confirmed: !!(p.answers[k] && p.answers[k].confirmed) && !!e.value.trim() }; });
  bind('[data-m]', e => { const [i, f] = e.dataset.m.split(':'); p.missing[+i][f] = e.value; });
  view.querySelectorAll('[data-c]').forEach(c => c.onchange = () => { const k = c.dataset.c, a = p.answers[k];
    if (c.checked && !(a && a.text.trim())) { c.checked = false; return alert('Enter the answer first.'); }
    if (c.checked && !confirm('Mark as confirmed ONLY if the client explicitly agreed to this answer.')) { c.checked = false; return; }
    a.confirmed = c.checked; save(); });
  $('#upd') && ($('#upd').onclick = () => { p.finalNotes = BL.buildFinalText(p); save(); project(p); });
  $('#pdf') && ($('#pdf').onclick = () => { try { window.print(); } catch { alert('Print failed. Use your browser menu: Print → Save as PDF.'); } });
  $('#del') && ($('#del').onclick = () => { if (confirm('Delete this project?')) { store.projects = store.projects.filter(x => x !== p); save(); location.hash = 'briefs'; } });
}
function results(p) {
  const a = p.analysis, g = c => reqs(p).filter(r => r.classification === c);
  return `<div class="card"><b>Executive summary</b><p>${esc(a.executiveSummary)}</p></div>
  ${['Confirmed', 'Unclear', 'Missing'].map(c => `<h2>${c} requirements (${g(c).length})</h2>${g(c).map(r => reqCard(r, p)).join('') || '<p class="mu">None.</p>'}`).join('')}
  <h2>AI suggestions <span class="src">AI-generated · not client requirements</span></h2>${(a.aiSuggestions || []).map(x => `<div class="card"><b>${esc(x.title)}</b> <span class="src">AI suggestion</span><p>${esc(x.rationale)}</p></div>`).join('') || '<p class="mu">None.</p>'}
  <h2>Missing essentials</h2>${a.missingEssentials.map(m => `<div class="card"><b>${esc(m.title)}</b><p>${esc(m.why)}</p><p class="mu">Ask: ${esc(m.question)}</p></div>`).join('') || '<p class="mu">None identified.</p>'}
  <h2>Vague terms &amp; ambiguities</h2>${a.ambiguities.map(x => `<div class="card"><b>“${esc(x.phrase)}”</b><p>${esc(x.reason)}</p><p><b>Missing detail:</b> ${esc(x.missingDetail)}</p><p class="mu">Ask: ${esc(x.question)}</p></div>`).join('') || '<p class="mu">None identified.</p>'}
  ${(a.localVagueHints || []).length ? `<p class="mu">Also consider clarifying (local keyword check): ${a.localVagueHints.map(esc).join(', ')}</p>` : ''}
  <h2>Original request</h2><div class="card">${esc(p.request)}</div><button id="del">Delete project</button>`;
}
const ansBox = (p, k) => `<textarea data-a="${esc(k)}">${esc((p.answers[k] || {}).text || '')}</textarea><label class="chk"><input type="checkbox" data-c="${esc(k)}" ${(p.answers[k] || {}).confirmed ? 'checked' : ''}> Client-confirmed (explicit action; unchecked answers stay “not confirmed”)</label>`;
function edit(p) {
  const un = BL.pending(p);
  return `<div class="card"><label>Executive summary</label><textarea data-sum>${esc(p.summary)}</textarea></div><h2>Requirements</h2>
  ${reqs(p).map(r => `<div class="card"><span class="badge ${r.classification}">${r.classification}</span> <b>${esc(r.title)}</b>
  ${r.quote ? `<div class="mu">Original evidence (read-only)</div><blockquote>“${esc(r.quote)}”</blockquote>` : ''}<label>Description (editable; original analysis is kept)</label><textarea data-d="${r.id}">${esc(p.descs[r.id] ?? r.explanation)}</textarea>
  ${r.classification !== 'Confirmed' ? `<label>Client clarification</label>${ansBox(p, r.id)}` : ''}</div>`).join('')}
  <h2>Missing information (editable)</h2>${p.missing.map((m, i) => `<div class="card"><label>Item</label><input data-m="${i}:title" value="${esc(m.title)}"><label>Why it matters</label><textarea data-m="${i}:why">${esc(m.why)}</textarea></div>`).join('') || '<p class="mu">None.</p>'}
  <h2>Clarification questions</h2>${un.length ? `<div class="err" style="background:var(--wab);color:var(--wa)">${un.length} unresolved question(s)</div>` : '<p class="mu">All questions answered.</p>'}
  ${qs(p).map(q => `<div class="card"><b>${esc(q)}</b>${ansBox(p, q)}</div>`).join('')}
  <h2>Final brief</h2><div class="card"><p class="mu">Answers are never auto-confirmed. “Update” rebuilds this draft from your original analysis + answers, with source labels; you can then edit it freely.</p>
  <button class="pri" id="upd">Update brief from answers</button><textarea data-f style="min-height:160px">${esc(p.finalNotes)}</textarea></div><p class="mu">Changes save automatically.</p>`;
}
const preview = p => `<div class="noprint row"><span class="mu">Choose “Save as PDF” in the print dialog.</span><button class="pri" id="pdf">Export PDF</button></div>${BL.renderDoc(p)}`;
function briefs() { view.innerHTML = `<h1>Project Briefs</h1><p class="sub">Saved in this browser only.</p>${store.projects.length ? list(store.projects) : empty}`; }
function requirements() {
  view.innerHTML = `<h1>Requirements</h1><p class="sub">All requirements across projects.</p>${store.projects.map(p => `<h2><a href="#project/${p.id}">${esc(p.title)}</a></h2>${reqs(p).map(r => reqCard(r, p)).join('')}`).join('') || empty}`;
}
function clarifications() {
  view.innerHTML = `<h1>Clarifications</h1><p class="sub">Open questions to send to clients.</p>${store.projects.map(p => ({ p, q: pending(p) })).filter(x => x.q.length).map(({ p, q }) => `<div class="card"><b><a href="#project/${p.id}">${esc(p.title)}</a></b><ul>${q.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>`).join('') || '<div class="card">No pending clarifications.</div>'}`;
}
function settings() {
  view.innerHTML = `<h1>Settings</h1><div class="card"><p>Projects are stored in your browser's localStorage. They are not cloud-synchronised and are lost if you clear site data. Analysis text is sent to the server and Google Gemini for processing.</p><button id="wipe">Delete all local projects</button></div>`;
  $('#wipe').onclick = () => { if (confirm('Delete ALL projects?')) { store.projects = []; save(); route(); } };
}
$('#menu').onclick = () => $('#side').classList.toggle('open');
addEventListener('hashchange', route); route();
})();
