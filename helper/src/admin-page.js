// The /admin page: where Maggie makes codes, adds questions and switches codes off.
// It holds no secrets; the admin password is typed in and kept only in this browser tab.
export const ADMIN_PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Morning Wonders codes</title>
<style>
  body { font-family: -apple-system, system-ui, sans-serif; max-width: 760px; margin: 24px auto; padding: 0 16px; color: #222; background: #fdfaf4; }
  h1 { font-size: 22px; } h2 { font-size: 17px; margin-top: 28px; }
  .box { background: #fff; border: 1px solid #e3dccd; border-radius: 12px; padding: 16px; margin: 12px 0; }
  label { display: block; font-size: 13px; color: #555; margin: 8px 0 4px; }
  input { font-size: 16px; padding: 8px 10px; border: 1px solid #ccc; border-radius: 8px; width: 100%; box-sizing: border-box; }
  button { font-size: 15px; padding: 9px 14px; border: 0; border-radius: 8px; background: #2f7d6d; color: #fff; margin-top: 10px; cursor: pointer; }
  button.secondary { background: #888; }
  .row { display: flex; gap: 10px; } .row > div { flex: 1; }
  .msg { margin-top: 10px; font-size: 14px; white-space: pre-wrap; }
  .err { color: #b3261e; } .ok { color: #2f7d6d; }
  .newcode { font-family: ui-monospace, Menlo, monospace; font-size: 20px; background: #eef7f4; padding: 10px; border-radius: 8px; margin-top: 10px; user-select: all; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th, td { text-align: left; padding: 6px 4px; border-bottom: 1px solid #eee; }
  td.mono { font-family: ui-monospace, Menlo, monospace; font-size: 12px; }
  .off { opacity: 0.5; }
</style>
</head>
<body>
<h1>Morning Wonders codes</h1>

<div class="box" id="loginBox">
  <label for="token">Admin password</label>
  <input id="token" type="password" autocomplete="off">
  <button id="loginBtn">Open</button>
  <div class="msg" id="loginMsg"></div>
</div>

<div id="main" style="display:none">
  <div class="box">
    <h2 style="margin-top:0">Make a new code</h2>
    <div class="row">
      <div><label for="label">Who it's for</label><input id="label" placeholder="e.g. Smith family"></div>
      <div><label for="qs">Questions</label><input id="qs" type="number" min="1" value="50"></div>
    </div>
    <button id="createBtn">Make code</button>
    <div class="msg" id="createMsg"></div>
  </div>

  <div class="box">
    <h2 style="margin-top:0">Add questions to a code</h2>
    <div class="row">
      <div><label for="tuCode">Code</label><input id="tuCode" placeholder="WONDER-XXXX-XXXX-XXXX"></div>
      <div><label for="tuAdd">Questions to add</label><input id="tuAdd" type="number" value="50"></div>
    </div>
    <button id="topupBtn">Add questions</button>
    <div class="msg" id="topupMsg"></div>
  </div>

  <div class="box">
    <h2 style="margin-top:0">All codes</h2>
    <div class="msg" id="monthMsg"></div>
    <div class="msg" id="costMsg"></div>
    <div class="msg" id="errMsg"></div>
    <table><thead><tr><th>Who</th><th>Code</th><th>Left</th><th>Used</th><th></th></tr></thead><tbody id="list"></tbody></table>
    <button class="secondary" id="refreshBtn">Refresh</button>
    <div class="msg" id="listMsg"></div>
  </div>

  <div class="box">
    <h2 style="margin-top:0">Questions that got no answer</h2>
    <div class="msg" id="pctMsg"></div>
    <p class="msg">From the last 30 days, newest first. Nothing here is linked to a family or code. Each one is deleted after 30 days.</p>
    <table><thead><tr><th>When</th><th>Why</th><th>Question</th></tr></thead><tbody id="unans"></tbody></table>
  </div>
</div>

<script>
const $ = (id) => document.getElementById(id);
let token = sessionStorage.getItem('mw_admin') || '';

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function show(el, text, ok) { el.textContent = text; el.className = 'msg ' + (ok ? 'ok' : 'err'); }

async function api(path, body) {
  const r = await fetch('/admin/api/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
    body: JSON.stringify(body || {})
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) { sessionStorage.removeItem('mw_admin'); throw new Error('Wrong admin password.'); }
  if (r.status === 429) throw new Error('Too many wrong tries. Wait an hour and try again.');
  if (!r.ok) throw new Error(data.error || ('Error ' + r.status));
  return data;
}

async function loadList() {
  const data = await api('list');
  $('monthMsg').textContent = 'This month: ' + data.month.used + ' of ' + data.month.limit + ' questions used across all codes.';
  $('monthMsg').className = 'msg';
  const c = data.cost || {};
  const money = (d) => d < 1 ? (Math.round(d * 1000) / 10) + ' cents' : '$' + d.toFixed(2);
  $('costMsg').textContent = c.answered
    ? 'AI cost this month: about ' + money(c.dollars) + ' for ' + c.answered + ' answered question' + (c.answered === 1 ? '' : 's') +
      ', so about ' + money(c.perAnswered) + ' per answered question. That includes ' + c.unsourced + ' question' + (c.unsourced === 1 ? '' : 's') +
      ' with no trusted source and ' + c.blocked + ' blocked by the safety check.'
    : 'AI cost this month: about ' + money(c.dollars || 0) + '. No answered questions yet.';
  $('costMsg').className = 'msg';
  const le = data.lastError;
  $('errMsg').textContent = le
    ? 'Last AI problem (' + new Date(le.t).toLocaleString() + '): ' + [le.where, le.status, le.type, le.message].filter(Boolean).join(' · ')
    : 'No AI problems in the last 2 weeks.';
  $('errMsg').className = 'msg';
  const total = (c.answered || 0) + (c.unsourced || 0) + (c.blocked || 0);
  const pct = (n) => Math.round((n / total) * 100) + '%';
  $('pctMsg').textContent = total
    ? 'This month, of ' + total + ' questions checked: ' + pct(c.answered || 0) + ' answered, ' + pct(c.unsourced || 0) +
      ' found no trusted source, ' + pct(c.blocked || 0) + ' blocked by the safety check.'
    : 'No questions checked yet this month.';
  const why = { no_source: 'No trusted source', question_blocked: 'Question blocked', answer_blocked: 'Answer blocked' };
  $('unans').innerHTML = (data.unanswered || []).map((u) =>
    '<tr><td>' + esc(new Date(u.t).toLocaleString()) + '</td><td>' + esc(why[u.kind] || u.kind) + '</td><td>' + esc(u.question) +
    (u.followUpOf ? '<br><span class="msg">Follow-up to: ' + esc(u.followUpOf) + '</span>' : '') + '</td></tr>'
  ).join('') || '<tr><td colspan="3">None in the last 30 days.</td></tr>';
  $('list').innerHTML = data.codes.map((c) =>
    '<tr class="' + (c.active === false ? 'off' : '') + '">' +
    '<td>' + esc(c.label || '') + '</td>' +
    '<td class="mono">' + esc(c.code) + '</td>' +
    '<td>' + esc(c.remaining) + '</td>' +
    '<td>' + esc(c.used || 0) + '</td>' +
    '<td><button class="secondary" data-code="' + esc(c.code) + '" data-on="' + (c.active === false ? '1' : '0') + '">' +
      (c.active === false ? 'Switch on' : 'Switch off') + '</button></td></tr>'
  ).join('') || '<tr><td colspan="5">No codes yet.</td></tr>';
}

$('loginBtn').onclick = async () => {
  token = $('token').value.trim();
  try {
    await loadList();
    sessionStorage.setItem('mw_admin', token);
    $('loginBox').style.display = 'none';
    $('main').style.display = '';
  } catch (e) { show($('loginMsg'), e.message, false); }
};

$('createBtn').onclick = async () => {
  try {
    const d = await api('create', { label: $('label').value, questions: $('qs').value });
    $('createMsg').innerHTML = 'New code for ' + esc(d.label || 'someone') + ' with ' + esc(d.remaining) + ' questions:<div class="newcode">' + esc(d.code) + '</div>';
    $('createMsg').className = 'msg ok';
    loadList();
  } catch (e) { show($('createMsg'), e.message, false); }
};

$('topupBtn').onclick = async () => {
  try {
    const d = await api('topup', { code: $('tuCode').value, add: $('tuAdd').value });
    show($('topupMsg'), 'Done. ' + d.code + ' now has ' + d.remaining + ' questions left.', true);
    loadList();
  } catch (e) { show($('topupMsg'), e.message, false); }
};

$('refreshBtn').onclick = () => loadList().catch((e) => show($('listMsg'), e.message, false));

$('list').onclick = async (ev) => {
  const b = ev.target.closest('button[data-code]');
  if (!b) return;
  try { await api('active', { code: b.dataset.code, active: b.dataset.on === '1' }); loadList(); }
  catch (e) { show($('listMsg'), e.message, false); }
};

if (token) {
  loadList().then(() => { $('loginBox').style.display = 'none'; $('main').style.display = ''; })
            .catch(() => { token = ''; });
}
</script>
</body>
</html>`;
