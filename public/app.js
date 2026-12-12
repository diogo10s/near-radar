'use strict';
/* Near Radar — frontend */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const fmt = (n, d = 0) => (n == null || !isFinite(n) ? '—' : Number(n).toLocaleString('pt-PT', { maximumFractionDigits: d, minimumFractionDigits: d }));
const pct = (n, d = 1) => (n == null ? '—' : `${n > 0 ? '+' : ''}${fmt(n, d)}%`);
const cls = (n) => (n == null ? '' : n > 0 ? 'up' : n < 0 ? 'down' : '');
const eur = (n) => (n == null ? '—' : fmt(n) + ' €');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const FUND = { cash: ['Cash', '#2e9e5b'], misto: ['Misto', '#e0a526'], credito: ['Crédito', '#3a6fd8'] };
const pill = (f) => (f ? `<span class="pill ${f}">${FUND[f][0]}</span>` : '<span class="muted">—</span>');

async function api(path, opts) {
  const r = await fetch(path, Object.assign({ credentials: 'same-origin', headers: { 'Content-Type': 'application/json' } }, opts));
  if (r.status === 401) { showLogin(); throw new Error('login'); }
  return r.json();
}

/* ---------- login ---------- */
function showLogin() { $('#app').classList.add('hidden'); $('#login').classList.remove('hidden'); }
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: f.get('email'), password: f.get('password') }) });
  const j = await r.json();
  if (!r.ok) { $('#loginErr').textContent = j.error || 'Erro'; return; }
  $('#login').classList.add('hidden'); start();
});

/* ---------- tabs ---------- */
const loaded = {};
$$('#tabs button').forEach((b) => b.addEventListener('click', () => openTab(b.dataset.tab)));
function openTab(t) {
  $$('#tabs button').forEach((x) => x.classList.toggle('on', x.dataset.tab === t));
  $$('.tab').forEach((x) => x.classList.toggle('on', x.id === t));
  location.hash = t;
  if (!loaded[t]) { loaded[t] = true; ({ inicio: loadInicio, cenario: loadCenario, mundo: loadWorld, portugal: loadPortugal, ranking: loadRanking, alertas: loadAlerts, reab: loadRehab, def: loadSettings })[t](); }
  setTimeout(() => { if (t === 'mundo' && worldMap) worldMap.invalidateSize(); if (t === 'portugal' && ptMap) ptMap.invalidateSize(); }, 50);
}

/* ---------- escalas de cor ---------- */
function diverging(v, max) {
  if (v == null) return '#24323f';
  const t = Math.max(-1, Math.min(1, v / max));
  return t >= 0 ? mix('#2a3a47', '#2fbf71', t) : mix('#2a3a47', '#e0605a', -t);
}
function sequential(v, lo, hi, a = '#1f3a55', b = '#e6b34a') { if (v == null) return '#24323f'; return mix(a, b, Math.max(0, Math.min(1, (v - lo) / (hi - lo)))); }
function mix(a, b, t) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

/* ---------- MUNDO ---------- */
let worldMap, worldData, globalChart, worldGeo, worldBy, worldLayer;
const WL = {
  yoy: { f: (c) => c.yoy, col: (v) => diverging(v, 12), leg: [-12, -6, 0, 6, 12].map((v) => [v, (v > 0 ? '+' : '') + v + '%']), tip: (c) => `${pct(c.yoy)} a/a · real ${pct(c.realYoy)}` },
  up: { f: (c) => (c.prob ? c.prob.up : null), col: (v) => sequential(v, 25, 70, '#3a2a30', '#2fbf71'), leg: [25, 40, 55, 70].map((v) => [v, v + '%']), tip: (c) => c.prob ? `${c.prob.up}% sobe · ${c.prob.down}% desce` : '—' },
  score: { f: (c) => c.score, col: (v) => sequential(v, 0, 100, '#2a3a47', '#e6b34a'), leg: [0, 25, 50, 75, 100].map((v) => [v, v]), tip: (c) => 'score ' + (c.score ?? '—') },
  gdpNext: { f: (c) => c.macro && c.macro.gdpNext, col: (v) => diverging(v - 1, 3), leg: [-1, 0, 1, 2, 3, 4].map((v) => [v, v + '%']), tip: (c) => `PIB ${c.macro && c.macro.gdpNext != null ? fmt(c.macro.gdpNext, 1) + '%' : '—'} (FMI, próximo ano)` },
};
function drawWorld() {
  const L1 = WL[$('#worldLayer').value] || WL.yoy;
  if (worldLayer) worldLayer.remove();
  worldLayer = L.geoJSON(worldGeo, {
    style: (f) => { const c = worldBy[f.properties.iso], v = c ? L1.f(c) : null; return { color: '#0f1a24', weight: 0.6, fillOpacity: c ? 0.9 : 0.35, fillColor: c && v != null ? L1.col(v) : '#1d2a36' }; },
    onEachFeature: (f, l) => { const c = worldBy[f.properties.iso]; if (c) { l.bindTooltip(`<b>${c.name}</b><br>${L1.tip(c)}`); l.on('click', () => countryCard(c.code)); } },
  }).addTo(worldMap);
  $('#worldLegend').innerHTML = L1.leg.map(([v, t]) => `<span><i style="background:${L1.col(v)}"></i>${t}</span>`).join('') + '<span>· cinzento = sem dados</span>';
}
async function loadWorld() {
  const d = await api('/api/world');
  if (!d.ready) { $('#worldKpis').innerHTML = '<div class="card">A recolher dados… volta a abrir daqui a um minuto.</div>'; loaded.mundo = false; return; }
  worldData = d;
  const pt = d.countries.find((c) => c.code === 'PT');
  const rising = d.countries.filter((c) => c.yoy > 0).length;
  const best = d.countries.slice().sort((a, b) => b.yoy - a.yoy)[0], worst = d.countries.slice().sort((a, b) => a.yoy - b.yoy)[0];
  $('#worldKpis').innerHTML = [
    ['Índice mundial (BIS)', pct(d.world.yoy), `real ${pct(d.world.realYoy)} · ${d.world.period}`, d.world.yoy],
    ['Portugal', pct(pt.yoy), `real ${pct(pt.realYoy)} · ${pt.period}`, pt.yoy],
    ['Zona euro', pct(d.euroArea.yoy), `real ${pct(d.euroArea.realYoy)}`, d.euroArea.yoy],
    ['Países a subir', `${rising}/${d.countries.length}`, `mais forte: ${best.name} ${pct(best.yoy)}`, null],
    ['Mais fraco', worst.name, pct(worst.yoy), worst.yoy],
    ['Euribor 12M', d.euribor && d.euribor.value != null ? fmt(d.euribor.value, 2) + '%' : '—', d.euribor && d.euribor.chg12m != null ? `${d.euribor.chg12m > 0 ? '+' : ''}${fmt(d.euribor.chg12m, 2)} p.p. em 12m` : 'BCE', null],
  ].map(([l, v, s, n]) => `<div class="kpi"><div class="l">${l}</div><div class="v ${cls(n)}">${v}</div><div class="s">${s}</div></div>`).join('');

  const geo = await (await fetch('/world.geojson')).json();
  const by = Object.fromEntries(d.countries.map((c) => [c.code, c]));
  worldMap = L.map('worldMap', { zoomControl: false, attributionControl: false, worldCopyJump: true }).fitBounds([[-42, -125], [62, 150]]);
  worldGeo = geo; worldBy = by;
  drawWorld();
  $('#worldLayer').addEventListener('change', drawWorld);

  const series = (c) => c.series.map((x) => ({ x: x[0], y: x[1] }));
  globalChart = new Chart($('#globalChart'), {
    type: 'line',
    data: { datasets: [
      { label: 'Mundo', data: series(d.world), borderColor: '#e6b34a', borderWidth: 2, pointRadius: 0 },
      { label: 'Portugal', data: series(pt), borderColor: '#3fb27f', borderWidth: 2, pointRadius: 0 },
      { label: 'Zona euro', data: series(d.euroArea), borderColor: '#5b8def', borderWidth: 2, pointRadius: 0 },
    ] },
    options: chartOpts(),
  });

  renderCountryTable('yoy', -1);
}
function chartOpts(extra) {
  return Object.assign({ responsive: true, interaction: { mode: 'index', intersect: false }, plugins: { legend: { labels: { color: '#c9d6e0', boxWidth: 12 } } }, scales: { x: { type: 'category', ticks: { color: '#8ea3b5', maxTicksLimit: 8 }, grid: { color: '#1f2f3d' } }, y: { ticks: { color: '#8ea3b5' }, grid: { color: '#1f2f3d' } } } }, extra || {});
}
const COLS = [
  ['name', 'País'], ['score', 'Score'], ['up', 'P(sobe)'], ['yoy', 'Preço a/a'], ['realYoy', 'Real a/a'], ['qoq', 'Trimestre'], ['trend', 'Aceleração'], ['yoy5', '5 anos'],
  ['gdpNext', 'PIB próx. ano'], ['unemp', 'Desemprego'], ['policyRate', 'Juro BC'], ['cpiYoy', 'Inflação'], ['fxPower', 'Poder compra em €'], ['period', 'Dados'],
];
function renderCountryTable(sortKey, dir) {
  const rows = worldData.countries.map((c) => Object.assign({}, c, { fxPower: c.fx && !c.euro ? -c.fx.chg12m : null, up: c.prob ? c.prob.up : null, gdpNext: c.macro ? c.macro.gdpNext : null, unemp: c.macro ? c.macro.unempNow : null }));
  rows.sort((a, b) => ((a[sortKey] ?? -1e9) > (b[sortKey] ?? -1e9) ? 1 : -1) * dir);
  const t = $('#countryTable');
  t.innerHTML = `<thead><tr>${COLS.map(([k, l]) => `<th data-k="${k}">${l}</th>`).join('')}</tr></thead><tbody>${rows.map((c) => `<tr data-c="${c.code}">
    <td>${esc(c.name)} ${c.phase ? `<span class="phase ${c.phase.key}" title="${esc(c.phase.label)}">${{ expansao: '▲▲', abrandar: '▲', viragem: '◆', recuperacao: '▼', contracao: '▼▼' }[c.phase.key]}</span>` : ''}</td><td>${c.score ?? '—'}</td><td>${c.up == null ? '—' : c.up + '%'}</td><td class="${cls(c.yoy)}">${pct(c.yoy)}</td><td class="${cls(c.realYoy)}">${pct(c.realYoy)}</td><td class="${cls(c.qoq)}">${pct(c.qoq)}</td>
    <td class="${cls(c.trend)}">${c.trend == null ? '—' : (c.trend > 0 ? '▲ ' : '▼ ') + fmt(Math.abs(c.trend), 1)}</td><td>${pct(c.yoy5, 0)}</td>
    <td class="${cls(c.gdpNext)}">${c.gdpNext == null ? '—' : fmt(c.gdpNext, 1) + '%'}</td><td>${c.unemp == null ? '—' : fmt(c.unemp, 1) + '%'}</td>
    <td>${c.policyRate == null ? '—' : fmt(c.policyRate, 2) + '%'}</td><td>${c.cpiYoy == null ? '—' : fmt(c.cpiYoy, 1) + '%'}</td>
    <td class="${cls(c.fxPower)}">${c.euro ? 'euro' : pct(c.fxPower)}</td><td class="muted">${c.period || '—'}</td></tr>`).join('')}</tbody>`;
  $$('th', t).forEach((th) => th.addEventListener('click', () => renderCountryTable(th.dataset.k, sortKey === th.dataset.k ? -dir : -1)));
  $$('tbody tr', t).forEach((tr) => tr.addEventListener('click', () => countryCard(tr.dataset.c)));
}
let countryChart, countryChart2;
const probBar = (p) => (p ? `<div class="probbar"><div style="width:${p.up}%;background:#3fb27f">${p.up}% sobe</div><div style="width:${p.flat}%;background:#8ea3b5">${p.flat}%</div><div style="width:${p.down}%;background:#e0605a">${p.down}%</div></div>` : '<span class="muted">sem dados suficientes</span>');
const SIG = { mom: 'Momentum do preço', acc: 'Aceleração', gdp: 'PIB (FMI, próximo ano)', un: 'Desemprego a descer', rate: 'Juros a descer', buzz: 'Buzz' };
function countryCard(code) {
  const c = worldData.countries.find((x) => x.code === code), el = $('#countryCard'), M = c.macro || {}, y = worldData.imfYear;
  el.classList.remove('hidden');
  el.innerHTML = `<div class="row between"><h3>${esc(c.name)} <small>${c.period}</small> ${c.phase ? `<span class="phase ${c.phase.key}">${esc(c.phase.label)}</span>` : ''}</h3><button class="ghost" onclick="this.closest('.card').classList.add('hidden')">Fechar</button></div>
  <div class="row between"><div><div class="muted">Score</div><div class="score">${c.score ?? '—'}</div></div>
  <div style="flex:1;margin-left:18px"><div class="muted">Probabilidades a 12 meses (modelo) · sobe &gt;+3% · desce &lt;−3%</div>${probBar(c.prob)}</div></div>
  <div class="kpis" style="margin-top:12px">
    <div class="kpi"><div class="l">Preço a/a</div><div class="v ${cls(c.yoy)}">${pct(c.yoy)}</div><div class="s">real ${pct(c.realYoy)} · trimestre ${pct(c.qoq)}</div></div>
    <div class="kpi"><div class="l">Aceleração vs. ano anterior</div><div class="v ${cls(c.trend)}">${c.trend == null ? '—' : (c.trend > 0 ? '+' : '') + fmt(c.trend, 1) + ' p.p.'}</div><div class="s">5 anos ${pct(c.yoy5, 0)}</div></div>
    <div class="kpi"><div class="l">PIB real (FMI)</div><div class="v ${cls(M.gdpNext)}">${M.gdpNext == null ? '—' : fmt(M.gdpNext, 1) + '%'}</div><div class="s">${y ? `${y + 1} · ${y}: ${M.gdpNow == null ? '—' : fmt(M.gdpNow, 1) + '%'}` : ''}</div></div>
    <div class="kpi"><div class="l">Desemprego (FMI)</div><div class="v">${M.unempNow == null ? '—' : fmt(M.unempNow, 1) + '%'}</div><div class="s">${M.unempNext == null ? '' : `${y + 1}: ${fmt(M.unempNext, 1)}% (${M.unempChg > 0 ? '+' : ''}${fmt(M.unempChg, 1)} p.p.)`}</div></div>
    <div class="kpi"><div class="l">Juro do banco central</div><div class="v">${c.policyRate == null ? '—' : fmt(c.policyRate, 2) + '%'}</div><div class="s">${c.policyRate12mAgo == null ? '' : 'há 12 meses ' + fmt(c.policyRate12mAgo, 2) + '%'}</div></div>
    <div class="kpi"><div class="l">Inflação</div><div class="v">${c.cpiYoy == null ? '—' : fmt(c.cpiYoy, 1) + '%'}</div><div class="s">${M.inflNext == null ? '' : `FMI ${y + 1}: ${fmt(M.inflNext, 1)}%`}</div></div>
    <div class="kpi"><div class="l">Moeda vs. euro (12m)</div><div class="v ${cls(c.fx && -c.fx.chg12m)}">${c.euro ? 'euro' : pct(c.fx && -c.fx.chg12m)}</div><div class="s">${c.euro ? '' : 'positivo = compram mais em Portugal'}</div></div>
    <div class="kpi"><div class="l">Buzz</div><div class="v">${c.buzz ?? '—'}</div><div class="s">${c.buzz == null ? 'à espera da 1.ª recolha semanal' : '50 = normal'}</div></div>
  </div>
  <h4>Sinais do score (percentil entre os 25 países)</h4>
  <div class="bars">${Object.entries(c.signals || {}).map(([k, v]) => `<div><span>${SIG[k]}</span>${v == null ? '<small>—</small>' : `<i style="width:${Math.max(2, v * 2)}px"></i><small>${v}</small>`}</div>`).join('')}</div>
  ${c.narrative ? `<h4>Narrativa</h4><p class="note">${esc(c.narrative)}${c.narrativeTilt ? ` (inclinação ${c.narrativeTilt > 0 ? '+' : ''}${c.narrativeTilt} p.p.)` : ''}</p>` : ''}
  ${c.buzzNotes ? `<p class="note">${esc(c.buzzNotes)}</p>` : ''}
  <div class="grid2" style="margin-top:10px"><div><h4>Preço da habitação (índice BIS, 2010 = 100)</h4><canvas id="countryChartC" height="170"></canvas></div><div><h4>PIB real e desemprego (FMI, com previsões)</h4><canvas id="countryChartD" height="170"></canvas></div></div>`;
  if (countryChart) countryChart.destroy();
  if (countryChart2) countryChart2.destroy();
  countryChart = new Chart($('#countryChartC'), { type: 'line', data: { datasets: [{ label: c.name + ' (nominal)', data: c.series.map((x) => ({ x: x[0], y: x[1] })), borderColor: '#e6b34a', pointRadius: 0, borderWidth: 2 }] }, options: chartOpts() });
  const yrs = (M.gdpSeries || []).map((x) => x[0]);
  countryChart2 = new Chart($('#countryChartD'), { data: { labels: yrs, datasets: [
    { type: 'bar', label: 'PIB real %', data: (M.gdpSeries || []).map((x) => x[1]), backgroundColor: yrs.map((v) => (+v > y ? 'rgba(230,179,74,.45)' : '#e6b34a')) },
    { type: 'line', label: 'Desemprego %', data: yrs.map((v) => { const u = (M.unempSeries || []).find((x) => x[0] === v); return u ? u[1] : null; }), borderColor: '#86a8f0', pointRadius: 2 },
  ] }, options: chartOpts() });
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------- PORTUGAL ---------- */
let ptMap, ptLayer, ptData, ptGeo, nat;
function natRegion(key) { return nat && nat.regions ? nat.regions.find((r) => r.match.includes(key)) : null; }
function renderWhoBuys() {
  const el = $('#whoBuys');
  if (!nat || !nat.national) { el.classList.add('hidden'); return; }
  const N = nat.national, max = Math.max(...N.byNationality.filter((x) => x.homes).map((x) => x.homes));
  el.innerHTML = `<h3>Quem compra <small>INE ${N.year} · atualizado ${esc(nat.updated)}</small></h3><p class="note">${esc(nat.headline)}</p>
  <div class="grid3"><div><h4>Por nacionalidade (n.º de casas)</h4><div class="bars">${N.byNationality.filter((x) => x.homes).map((x) => `<div><span>${esc(x.name)}</span><i style="width:${Math.round((x.homes / max) * 160)}px"></i><small>${fmt(x.homes)} (${pct(x.yoy)})</small></div>`).join('')}</div>
  <h4>Preço médio mais alto</h4>${N.byNationality.filter((x) => x.avgPrice).map((x) => stat(esc(x.name), eur(x.avgPrice))).join('')}
  <p class="note">A crescer mais de 25%: ${N.byNationality.filter((x) => x.note).map((x) => esc(x.name)).join(', ')}.</p></div>
  <div><h4>Não residentes (${fmt(N.nonResidentForeign)} casas, ${pct(N.nonResidentForeignYoy)})</h4>${stat('Residentes na UE', fmt(N.nonResidentEU), pct(N.nonResidentEUYoy), N.nonResidentEUYoy)}${stat('Fora da UE', fmt(N.nonResidentExtraEU), pct(N.nonResidentExtraEUYoy), N.nonResidentExtraEUYoy)}
  <h4>Onde compram os não residentes</h4><div class="bars">${N.nonResidentByRegion.map((r) => `<div><span>${esc(r.region)}</span><i style="width:${r.share * 5}px"></i><small>${fmt(r.share, 1)}%</small></div>`).join('')}</div></div>
  <div><h4>Por zona (mediadoras e portais)</h4>${nat.regions.slice(0, 8).map((r) => `<div class="stat"><span>${esc(r.region)}</span><b>${esc(r.origins.join(', '))}${r.foreignShare ? ` <small>${r.foreignShare}% estrangeiros</small>` : ''}</b></div>`).join('')}</div></div>
  <p class="note">Fontes: ${N.sources.map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener" style="color:#86a8f0">${esc(x.title)}</a>`).join(' · ')}. As notas por zona são amostras de mediadoras, não o mercado todo.</p>`;
}
async function getPT() { if (!ptData) ptData = await api('/api/portugal'); return ptData; }
async function loadPortugal() {
  const d = await getPT();
  const ms = d.municipalities, withData = ms.filter((m) => m.priceM2);
  const cnt = (f) => ms.filter((m) => m.funding === f).length;
  const foreignTop = withData.filter((m) => m.foreignPremium != null).sort((a, b) => b.foreignPremium - a.foreignPremium)[0];
  $('#ptKpis').innerHTML = [
    ['Preço mediano Portugal', d.national ? fmt(d.national.priceM2) + ' €/m²' : '—', d.national ? `${pct(d.national.priceYoy)} a/a · ${d.national.period}` : 'à espera do INE', d.national && d.national.priceYoy],
    ['Concelhos a subir', `${withData.filter((m) => m.priceYoy > 0).length}/${withData.length}`, 'preço mediano 12m', null],
    ['Zonas cash', cnt('cash'), `misto ${cnt('misto')} · crédito ${cnt('credito')}`, null],
    ['Maior prémio estrangeiro', foreignTop ? foreignTop.name : '—', foreignTop ? `estrangeiros pagam ${pct(foreignTop.foreignPremium, 0)}` : '', null],
    ['Top score', ms[0] && ms[0].score != null ? ms[0].name : '—', ms[0] && ms[0].prob ? `${ms[0].prob.up}% prob. de subida` : '', null],
  ].map(([l, v, s, n]) => `<div class="kpi"><div class="l">${l}</div><div class="v ${cls(n)}">${v}</div><div class="s">${s}</div></div>`).join('');
  try { window.__scen = await api('/api/scenario'); } catch (_) {}
  try { const bt = await api('/api/backtest'); window.__cycle = bt && bt.cycle; } catch (_) {}
  $('#ptAlert').innerHTML = cycleAlert(window.__cycle, d.national);
  const nm = d.national && d.national.mix;
  const mixBox = $('#ptMix');
  const distort = withData.filter((m) => m.mix && m.mix.segment === 'medio-alto' && m.sales12m >= 300).sort((a, b) => b.mix.effect - a.mix.effect);
  if (mixBox) mixBox.innerHTML = nm ? `<div class="card"><h3>⚠️ Distorção de mercado: preços a subir com menos vendas</h3>
    <p style="margin:4px 0">Há zonas em que os preços estão a subir mas o número de vendas está a cair. Isto é uma <b>distorção de mercado</b>: se há menos transações e o preço sobe, as compras estão a acontecer <b>no mercado de cima</b> — casas médio-altas, compradas por quem tem dinheiro (a pronto, estrangeiros). O comprador de entrada, que depende do crédito, saiu. O preço mediano sobe porque mudou o tipo de casa vendida, não porque as mesmas casas valham tanto mais.</p>
    <p style="margin:8px 0 4px"><b>Portugal agora: ${nm.segment === 'medio-alto' ? 'está em distorção' : esc(nm.label.toLowerCase())}.</b> ${nm.segment === 'medio-alto' ? 'Tirando o efeito de se venderem casas mais caras, a subida real estimada é menor:' : esc(nm.text)}</p>
    <div class="scen"><div><small>Preço mediano a/a</small><b class="${cls(d.national.priceYoy)}">${pct(d.national.priceYoy)}</b></div><div><small>Vendas a/a</small><b class="${cls(d.national.salesYoy)}">${pct(d.national.salesYoy)}</b></div><div><small>Desconto da distorção</small><b>${nm.effect ? pct(-nm.effect) : '0'}</b></div><div><small>Subida real estimada</small><b class="${cls(nm.adjYoy)}">${pct(nm.adjYoy)}</b></div></div>
    ${distort.length ? `<p style="margin:10px 0 4px"><b>${distort.length} concelhos</b> (com mais de 300 vendas/ano) estão nesta distorção. Os mais fortes:</p><div class="tablewrap"><table><thead><tr><th>Concelho</th><th>Preço</th><th>Vendas</th><th>Subida real</th></tr></thead><tbody>${distort.slice(0, 8).map((m) => `<tr data-k="${m.key}"><td>${esc(m.name)}</td><td class="up">${pct(m.priceYoy)}</td><td class="down">${pct(m.salesYoy)}</td><td>${pct(m.mix.adjYoy)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${distAfter(d.national)}
    <p class="note"><b>O que fazer:</b> nestas zonas, o produto que vende é para o comprador de cima — acabamentos, localização, pronto a habitar. Não contes com a subida do mediano para revender casas de entrada a crédito. ${nm.appraisalYoy != null ? `A avaliação bancária (casas comparáveis) sobe ${pct(nm.appraisalYoy)} a/a. ` : ''}O score e as probabilidades de cada concelho já usam a subida real. No mapa, escolhe "Distorção de mercado".</p></div>` : '';
  const cn = $('#contextNotes');
  if (cn) cn.innerHTML = (d.context.notes || []).length ? `<h4>Contexto que inclina as probabilidades</h4>${d.context.notes.map((n) => `<div class="note">• ${esc(n)}</div>`).join('')}` : '';
  if (!withData.length && cn) cn.innerHTML += `<p class="note">Os dados do INE ainda não chegaram${d.meta && d.meta.ineErrors && Object.keys(d.meta.ineErrors).length ? ' (' + esc(Object.values(d.meta.ineErrors)[0]) + ')' : ''}. Vê Definições → Fontes.</p>`;

  nat = await api('/api/nationalities').catch(() => null);
  renderWhoBuys();
  ptGeo = await (await fetch('/concelhos.geojson')).json();
  ptMap = L.map('ptMap', { zoomControl: true, attributionControl: false }).setView([39.6, -8.1], 6.6);
  drawLayer();
  $('#layer').addEventListener('change', drawLayer);
}
const normKey = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
function layerStyle(layer, m) {
  if (!m) return '#24323f';
  switch (layer) {
    case 'score': return m.score == null ? '#24323f' : sequential(m.score, 0, 100, '#2a3a47', '#e6b34a');
    case 'funding': return m.funding ? FUND[m.funding][1] : '#24323f';
    case 'priceYoy': return diverging(m.priceYoy, 25);
    case 'priceM2': return m.priceM2 == null ? '#24323f' : sequential(Math.log(m.priceM2), Math.log(400), Math.log(5500));
    case 'foreignPremium': return m.foreignPremium == null ? '#24323f' : sequential(m.foreignPremium, 0, 80, '#2a3a47', '#c46ad9');
    case 'salesYoy': return diverging(m.salesYoy, 25);
    case 'mix': return !m.mix ? '#24323f' : ({ 'medio-alto': '#e6b34a', entrada: '#5b8def', 'procura-larga': '#3fb27f', arrefecer: '#e0605a', estavel: '#8ea3b5' })[m.mix.segment];
    case 'discount': return m.discount == null ? '#24323f' : sequential(m.discount, 0, 30, '#2fbf71', '#e0605a');
    default: return '#24323f';
  }
}
const LEG = {
  score: [[0, 'baixo'], [50, '50'], [100, 'alto']].map(([v, l]) => [sequential(v, 0, 100, '#2a3a47', '#e6b34a'), l]),
  funding: Object.values(FUND).map(([l, c]) => [c, l]),
  priceYoy: [-25, -10, 0, 10, 25].map((v) => [diverging(v, 25), (v > 0 ? '+' : '') + v + '%']),
  priceM2: [500, 1000, 2000, 4000].map((v) => [sequential(Math.log(v), Math.log(400), Math.log(5500)), fmt(v) + ' €']),
  foreignPremium: [0, 20, 40, 80].map((v) => [sequential(v, 0, 80, '#2a3a47', '#c46ad9'), '+' + v + '%']),
  salesYoy: [-25, -10, 0, 10, 25].map((v) => [diverging(v, 25), (v > 0 ? '+' : '') + v + '%']),
  mix: [['#e6b34a', 'distorção: preço ↑ vendas ↓ (mercado de cima)'], ['#3fb27f', 'procura larga'], ['#5b8def', 'entra o segmento de entrada'], ['#e0605a', 'a arrefecer'], ['#8ea3b5', 'estável']],
  discount: [0, 10, 20, 30].map((v) => [sequential(v, 0, 30, '#2fbf71', '#e0605a'), v + '%']),
};
function drawLayer() {
  const layer = $('#layer').value, by = Object.fromEntries(ptData.municipalities.map((m) => [m.key, m]));
  if (ptLayer) ptLayer.remove();
  ptLayer = L.geoJSON(ptGeo, {
    style: (f) => ({ color: '#0f1a24', weight: 0.5, fillOpacity: 0.92, fillColor: layerStyle(layer, by[normKey(f.properties.Concelho)]) }),
    onEachFeature: (f, l) => {
      const m = by[normKey(f.properties.Concelho)];
      l.bindTooltip(m ? `<b>${esc(m.name)}</b><br>${tooltipVal(layer, m)}` : f.properties.Concelho, { sticky: true });
      l.on('click', () => m && muniCard(m));
    },
  }).addTo(ptMap);
  $('#ptLegend').innerHTML = LEG[layer].map(([c, l]) => `<span><i style="background:${c}"></i>${l}</span>`).join('') + '<span>· cinzento = sem dados</span>' +
    (layer === 'funding' ? '<span>· estimativa: avaliações bancárias ÷ vendas</span>' : '') + (layer === 'discount' ? '<span>· só concelhos seguidos na Casafari</span>' : '') +
    (layer === 'mix' ? `<div class="hint" style="max-width:none;width:100%"><b>O que é a distorção?</b> É quando o preço de uma zona sobe mas o número de vendas cai. Parece que as casas valorizaram, mas o que mudou foi quem compra: as compras estão a acontecer no <b>mercado de cima</b> (casas médio-altas, compradores com dinheiro, a pronto ou estrangeiros) e o comprador de entrada, que precisa de crédito, deixou de comprar. O preço mediano sobe porque se vendem casas mais caras, não porque as mesmas casas valham tanto mais. <b>A amarelo</b> estão as zonas em distorção: aí vende-se para o comprador de cima, não para o de crédito. <b>E depois?</b> Historicamente as vendas caem antes dos preços: a distorção costuma anunciar abrandamento e, se os juros continuarem a subir, pode ser o início do fim de ciclo — vê a análise completa no cartão "Distorção de mercado" acima.</div>` : '');
}
function tooltipVal(layer, m) {
  return ({ score: `Score ${m.score ?? '—'}`, funding: m.funding ? `${FUND[m.funding][0]} · ${fmt(m.cashShare, 0)}% a pronto (est.)` : 'sem dados', priceYoy: `${pct(m.priceYoy)} a/a`, priceM2: `${fmt(m.priceM2)} €/m²`, foreignPremium: `Estrangeiros ${pct(m.foreignPremium, 0)}`, salesYoy: `Vendas ${pct(m.salesYoy)}`, mix: m.mix ? `${m.mix.label} · limpa ${pct(m.mix.adjYoy)}` : 'sem dados', discount: m.discount == null ? 'sem dados Casafari' : `Desconto ${fmt(m.discount, 1)}%` })[layer];
}
let muniChart;
function muniCard(m) {
  const p = m.prob;
  $('#muniCard').innerHTML = `<div class="row between"><h3>${esc(m.name)} <small>${esc(m.district || '')}</small></h3>${pill(m.funding)}</div>
  <div class="row between"><div><div class="muted">Score</div><div class="score">${m.score ?? '—'}</div></div>
  <div style="flex:1;margin-left:18px">${p ? `<div class="muted">Probabilidades a 12 meses (modelo) · sobe &gt;+3% · desce &lt;−3%</div><div class="probbar"><div style="width:${p.up}%;background:#3fb27f">${p.up}% sobe</div><div style="width:${p.flat}%;background:#8ea3b5">${p.flat}%</div><div style="width:${p.down}%;background:#e0605a">${p.down}%</div></div>` : '<span class="muted">sem dados suficientes</span>'}</div></div>
  <h4>Preço e vendas (INE, 12 meses até ${m.period || '—'})</h4>
  ${stat('Preço mediano', m.priceM2 ? fmt(m.priceM2) + ' €/m²' : '—', pct(m.priceYoy), m.priceYoy)}
  ${stat('Compradores nacionais', m.priceNational ? fmt(m.priceNational) + ' €/m²' : '—')}
  ${stat('Compradores estrangeiros', m.priceForeign ? fmt(m.priceForeign) + ' €/m²' : '—', m.foreignPremium == null ? '' : 'prémio ' + pct(m.foreignPremium, 0), m.foreignPremium)}
  ${m.priceUE || m.priceExtra ? stat('… residentes na UE / fora da UE', `${m.priceUE ? fmt(m.priceUE) : '—'} / ${m.priceExtra ? fmt(m.priceExtra) : '—'} €/m²`) : ''}
  ${(() => { const r = natRegion(m.key); return r ? `<div class="note">Quem compra (${esc(r.region)}): <b>${esc(r.origins.join(', '))}</b>${r.foreignShare ? ` · ~${r.foreignShare}% estrangeiros` : ''}. ${esc(r.note)} <i>${esc(r.source)}</i></div>` : ''; })()}
  ${stat('Vendas (n.º)', fmt(m.sales12m), pct(m.salesYoy), m.salesYoy)}
  ${stat('Avaliação bancária', m.appraisalM2 ? fmt(m.appraisalM2) + ' €/m²' : '—', m.appraisalYoy == null ? '' : pct(m.appraisalYoy), m.appraisalYoy)}
  ${m.mix ? `<div class="note"><b>${esc(m.mix.label)}.</b> ${esc(m.mix.text)}${m.mix.effect ? ` Desconto estimado: ${pct(-m.mix.effect)} → subida "limpa" <b>${pct(m.mix.adjYoy)}</b> (é esta que entra no score).` : ''}</div>` : ''}
  <h4>Cash vs. crédito (estimativa)</h4>
  ${stat('Compras a pronto', m.cashShare == null ? '—' : fmt(m.cashShare, 0) + '%', m.appraisals12m ? `${fmt(m.appraisals12m)} avaliações` + (m.appraisalLevel === 'sub-região' ? ' (sub-região)' : '') : '')}
  <h4>Anúncio vs. escritura (Casafari)</h4>
  ${m.askingM2 ? stat('Preço pedido médio', fmt(m.askingM2) + ' €/m²', 'desconto ' + fmt(m.discount, 1) + '%') : '<div class="note">Concelho ainda não seguido na Casafari (o plano gratuito cobre poucos por semana).</div>'}
  <h4>Sinais do score (percentil nacional)</h4>
  ${stat('Momentum do preço', m.signals.price ?? '—')}${stat('Momentum das vendas', m.signals.sales ?? '—')}${stat('Estrangeiros', m.signals.foreign ?? '—')}${stat('Buzz', m.signals.buzz ?? '—')}
  ${m.buzzNotes ? `<div class="note">${esc(m.buzzNotes)}</div>` : ''}
  <canvas id="muniChartC" height="140"></canvas>
  <div class="note">As probabilidades são um modelo: o score desloca a base, e os juros, a legislação e a narrativa inclinam-na (${m.narrativeTilt > 0 ? '+' : ''}${fmt(m.narrativeTilt, 1)} p.p.).</div>`;
  if (muniChart) muniChart.destroy();
  if (m.priceHistory && m.priceHistory.length > 1) muniChart = new Chart($('#muniChartC'), { type: 'line', data: { datasets: [{ label: '€/m² (12m)', data: m.priceHistory.map((x) => ({ x: x[0], y: x[1] })), borderColor: '#e6b34a', pointRadius: 2 }] }, options: chartOpts() });
}
const stat = (l, v, s, n) => `<div class="stat"><span>${l}</span><b>${v} ${s ? `<small class="${cls(n)}">${s}</small>` : ''}</b></div>`;

/* ---------- RANKING ---------- */
async function loadRanking() {
  const d = await getPT(), ms = d.municipalities.filter((m) => m.priceM2);
  const col = (title, arr, val) => `<div class="card"><h3>${title}</h3><div class="ranklist">${arr.slice(0, 10).map((m) => `<div data-k="${m.key}"><span>${esc(m.name)}</span><b>${val(m)}</b></div>`).join('') || '<span class="muted">sem dados</span>'}</div></div>`;
  $('#rankCols').innerHTML =
    col('A subir mais (score)', ms.filter((m) => m.score != null).sort((a, b) => b.score - a.score), (m) => `${m.score} · ${m.prob ? m.prob.up + '%' : ''}`) +
    col('Estrangeiros a entrar', ms.filter((m) => m.foreignPriceYoy != null || m.foreignPremium != null).sort((a, b) => (b.foreignPriceYoy ?? b.foreignPremium) - (a.foreignPriceYoy ?? a.foreignPremium)), (m) => (m.foreignPriceYoy != null ? pct(m.foreignPriceYoy) : 'prémio ' + pct(m.foreignPremium, 0))) +
    col('A arrefecer', ms.filter((m) => m.priceYoy != null).sort((a, b) => a.priceYoy - b.priceYoy), (m) => `<span class="${cls(m.priceYoy)}">${pct(m.priceYoy)}</span>`) +
    col('Emergentes: baratos e a acelerar', ms.filter((m) => m.priceM2 < (d.national ? d.national.priceM2 : 2000) && m.priceYoy != null).sort((a, b) => (b.priceYoy + (b.salesYoy || 0) / 2) - (a.priceYoy + (a.salesYoy || 0) / 2)), (m) => `${fmt(m.priceM2)} € · ${pct(m.priceYoy)}`) +
    col('Mais cash', ms.filter((m) => m.cashShare != null).sort((a, b) => b.cashShare - a.cashShare), (m) => `${fmt(m.cashShare, 0)}%`) +
    col('Maior desconto de negociação', ms.filter((m) => m.discount != null).sort((a, b) => b.discount - a.discount), (m) => `${fmt(m.discount, 1)}%`);
  $$('.ranklist div').forEach((el) => el.addEventListener('click', () => { const m = d.municipalities.find((x) => x.key === el.dataset.k); openTab('portugal'); setTimeout(() => muniCard(m), 300); }));
  renderMuniTable('score', -1);
  $('#search').addEventListener('input', () => renderMuniTable(lastSort[0], lastSort[1]));
}
let lastSort = ['score', -1];
const MCOLS = [['name', 'Concelho'], ['district', 'Distrito'], ['score', 'Score'], ['probUp', 'P(sobe)'], ['priceM2', '€/m²'], ['priceYoy', 'Preço a/a'], ['sales12m', 'Vendas'], ['salesYoy', 'Vendas a/a'], ['foreignPremium', 'Prémio estrang.'], ['cashShare', '% cash'], ['funding', 'Tipo'], ['discount', 'Desconto']];
function renderMuniTable(k, dir) {
  lastSort = [k, dir];
  const q = normKey($('#search').value);
  const rows = ptData.municipalities.map((m) => Object.assign({}, m, { probUp: m.prob ? m.prob.up : null })).filter((m) => !q || normKey(m.name).includes(q));
  rows.sort((a, b) => { const x = a[k] ?? (typeof a[k] === 'string' ? '' : -1e9), y = b[k] ?? (typeof b[k] === 'string' ? '' : -1e9); return (x > y ? 1 : x < y ? -1 : 0) * dir; });
  const t = $('#muniTable');
  t.innerHTML = `<thead><tr>${MCOLS.map(([c, l]) => `<th data-k="${c}">${l}</th>`).join('')}</tr></thead><tbody>${rows.map((m) => `<tr data-k="${m.key}"><td>${esc(m.name)}</td><td class="muted">${esc(m.district || '')}</td><td>${m.score ?? '—'}</td><td>${m.probUp == null ? '—' : m.probUp + '%'}</td><td>${fmt(m.priceM2)}</td><td class="${cls(m.priceYoy)}">${pct(m.priceYoy)}</td><td>${fmt(m.sales12m)}</td><td class="${cls(m.salesYoy)}">${pct(m.salesYoy)}</td><td>${pct(m.foreignPremium, 0)}</td><td>${m.cashShare == null ? '—' : fmt(m.cashShare, 0) + '%'}</td><td>${pill(m.funding)}</td><td>${m.discount == null ? '—' : fmt(m.discount, 1) + '%'}</td></tr>`).join('')}</tbody>`;
  $$('th', t).forEach((th) => th.addEventListener('click', () => renderMuniTable(th.dataset.k, k === th.dataset.k ? -dir : -1)));
  $$('tbody tr', t).forEach((tr) => tr.addEventListener('click', () => { const m = ptData.municipalities.find((x) => x.key === tr.dataset.k); openTab('portugal'); setTimeout(() => muniCard(m), 300); }));
}

/* ---------- REABILITAÇÃO ---------- */
let reabChart;
async function loadRehab() {
  const d = await api('/api/rehab'), R = d.settings.rehab;
  const src = d.rows[0] ? d.rows[0].costSource : 'referência', cm2 = d.rows[0] ? d.rows[0].costM2 : d.settings.rehabCosts[R.tipo];
  $('#reabNote').innerHTML = `Ruína comprada a <b>${R.ruinPct}%</b> do preço mediano do concelho · obra <b>${R.tipo}</b> a <b>${fmt(cm2)} €/m²</b> (${src === 'faturas' ? 'custo real das Faturas' : 'valor de referência — ajusta em Definições'}) · extras (IMT, escritura, projeto, licenças, juros) <b>${R.extrasPct}%</b> · <b>${R.area} m²</b> · revenda ao preço ${R.saleBasis === 'foreign' ? 'pago por estrangeiros' : 'mediano'}.${d.fwdPct ? ` <br>Cenário global: a obra deve ficar <b>${pct(d.fwdPct)}</b> mais cara se começar daqui a 12 meses (coluna "Margem com obra daqui a 12m").` : ''}`;
  $('#reabParams').innerHTML = `
    <label>Ruína (% do mediano) <input type="number" id="rp" value="${R.ruinPct}" min="5" max="90"></label>
    <label>Área m² <input type="number" id="ra" value="${R.area}"></label>
    <label>Tipo de obra <select id="rt">${['ligeira', 'media', 'profunda'].map((t) => `<option ${t === R.tipo ? 'selected' : ''} value="${t}">${t}</option>`).join('')}</select></label>
    <label>Extras % <input type="number" id="re" value="${R.extrasPct}"></label>
    <label>Revenda <select id="rs"><option value="total">preço mediano</option><option value="foreign" ${R.saleBasis === 'foreign' ? 'selected' : ''}>preço de estrangeiros</option></select></label>
    <button id="reabGo">Recalcular</button>`;
  $('#reabGo').onclick = async () => { await api('/api/settings', { method: 'PUT', body: JSON.stringify({ rehab: { ruinPct: +$('#rp').value, area: +$('#ra').value, tipo: $('#rt').value, extrasPct: +$('#re').value, saleBasis: $('#rs').value } }) }); loaded.reab = false; loadRehab(); };
  const top = d.rows.slice(0, 15);
  if (reabChart) reabChart.destroy();
  reabChart = new Chart($('#reabChart'), { type: 'bar', data: { labels: top.map((r) => r.name), datasets: [{ label: 'Margem %', data: top.map((r) => r.marginPct), backgroundColor: top.map((r) => (r.funding ? FUND[r.funding][1] : '#e6b34a')) }] }, options: chartOpts({ indexAxis: 'y', plugins: { legend: { display: false } }, scales: { x: { ticks: { color: '#8ea3b5' }, grid: { color: '#1f2f3d' } }, y: { ticks: { color: '#c9d6e0' }, grid: { display: false } } } }) });
  $('#reabTable').innerHTML = `<thead><tr><th>Concelho</th><th>€/m² mediano</th><th>Compra</th><th>Obra</th><th>Extras</th><th>Total</th><th>Venda</th><th>Lucro</th><th>Margem</th><th>Margem com obra daqui a 12m</th><th>Tipo</th><th>Score</th></tr></thead><tbody>${d.rows.map((r) => `<tr><td>${esc(r.name)}</td><td>${fmt(r.priceM2)}</td><td>${eur(r.buy)}</td><td>${eur(r.works)}</td><td>${eur(r.extras)}</td><td>${eur(r.total)}</td><td>${eur(r.sale)}</td><td class="${cls(r.profit)}">${eur(r.profit)}</td><td class="${cls(r.marginPct)}">${pct(r.marginPct)}</td><td class="${cls(r.marginFwdPct)}">${pct(r.marginFwdPct)}</td><td>${pill(r.funding)}</td><td>${r.score ?? '—'}</td></tr>`).join('')}</tbody>`;
  const c = await api('/api/costs');
  $('#costsBox').innerHTML = !c.connected ? `<p class="muted">Ainda sem ligação à app Faturas${c.reason ? ' (' + esc(c.reason) + ')' : ''}.</p>` :
    `<p class="muted">${c.invoicesRead} faturas lidas. Custos de materiais por obra (sem mão de obra, sem IVA).</p>
    <table><thead><tr><th>Obra</th><th>Faturas</th><th>Total</th><th>m²</th><th>€/m²</th></tr></thead><tbody>${c.obras.map((o) => `<tr><td>${esc(o.obra)}</td><td>${o.invoices}</td><td>${eur(o.net)}</td><td>${o.area || '—'}</td><td>${o.costM2 ? fmt(o.costM2) : '—'}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">sem faturas lidas</td></tr>'}</tbody></table>
    <h4>Materiais que mais subiram (12 meses)</h4>
    <table><tbody>${c.materials.filter((m) => m.change12m != null).sort((a, b) => b.change12m - a.change12m).slice(0, 8).map((m) => `<tr><td>${esc(m.name)}</td><td>${fmt(m.lastPrice, 2)} €/${esc(m.unit)}</td><td class="${cls(-m.change12m)}">${pct(m.change12m)}</td></tr>`).join('') || '<tr><td class="muted">histórico ainda curto</td></tr>'}</tbody></table>`;
}

/* ---------- DEFINIÇÕES ---------- */
async function loadSettings() {
  const s = await api('/api/settings');
  const f = (id, label, v, extra = '') => `<div class="field"><span>${label}</span><input type="number" id="${id}" value="${v}" ${extra}></div>`;
  $('#defFunding').innerHTML = f('sCash', 'Zona cash: compras a pronto ≥ (%)', s.cashThreshold, 'min=50 max=95') + f('sCredit', 'Zona crédito: compras com crédito ≥ (%)', s.creditThreshold, 'min=50 max=95') + f('sNat', 'Referência nacional: % de compras com crédito', s.nationalCreditShare, 'min=20 max=95') + '<p class="note">Entre os dois limites a zona é mista. A % a pronto estima-se por concelho a partir das avaliações bancárias ÷ vendas nos últimos 12 meses (INE), com a escala calibrada para que o total nacional bata com a referência (por omissão 60%: ~109 mil contratos de crédito à habitação própria em 2025, segundo o Banco de Portugal, para ~165 mil vendas, segundo o INE).</p>';
  $('#defWeights').innerHTML = f('wP', 'Momentum do preço', s.weights.price) + f('wS', 'Momentum das vendas', s.weights.sales) + f('wF', 'Entrada de estrangeiros', s.weights.foreign) + f('wB', 'Buzz (YouTube, fóruns, notícias, Trends)', s.weights.buzz) + '<button id="saveA">Guardar</button>';
  $('#defCosts').innerHTML = f('cL', 'Ligeira', s.rehabCosts.ligeira) + f('cM', 'Média', s.rehabCosts.media) + f('cP', 'Profunda / ruína', s.rehabCosts.profunda) + '<button id="saveC">Guardar custos</button>';
  const c = await api('/api/costs');
  $('#defObras').innerHTML = !c.connected ? `<p class="note">App Faturas não ligada${c.reason ? ': ' + esc(c.reason) : ''}.</p>` :
    `<h4>Obras da app Faturas</h4>${c.obras.map((o, i) => `<div class="field"><span>${esc(o.obra)}</span><span><input type="number" placeholder="m²" data-o="${i}" class="oa" value="${o.area || ''}" style="width:80px"> <select data-o="${i}" class="ot" style="width:110px"><option value="">tipo…</option>${['ligeira', 'media', 'profunda'].map((t) => `<option ${o.tipo === t ? 'selected' : ''}>${t}</option>`).join('')}</select></span></div>`).join('') || '<p class="muted">Ainda não há faturas lidas.</p>'}${c.obras.length ? '<button id="saveO">Guardar obras</button>' : ''}`;
  $('#saveA').onclick = async () => { await api('/api/settings', { method: 'PUT', body: JSON.stringify({ cashThreshold: +$('#sCash').value, creditThreshold: +$('#sCredit').value, nationalCreditShare: +$('#sNat').value, weights: { price: +$('#wP').value, sales: +$('#wS').value, foreign: +$('#wF').value, buzz: +$('#wB').value } }) }); resetPT(); toast('Guardado'); };
  $('#saveC').onclick = async () => { await api('/api/settings', { method: 'PUT', body: JSON.stringify({ rehabCosts: { ligeira: +$('#cL').value, media: +$('#cM').value, profunda: +$('#cP').value } }) }); loaded.reab = false; toast('Custos guardados'); };
  if ($('#saveO')) $('#saveO').onclick = async () => { const obras = {}; c.obras.forEach((o, i) => { obras[o.obra] = { area: +$(`.oa[data-o="${i}"]`).value || 0, tipo: $(`.ot[data-o="${i}"]`).value || null }; }); await api('/api/settings', { method: 'PUT', body: JSON.stringify({ obras }) }); loaded.reab = false; toast('Obras guardadas'); };
  $('#watchlist').value = (s.watchlist || []).join(', ');
  $('#saveW').onclick = async () => { await api('/api/settings', { method: 'PUT', body: JSON.stringify({ watchlist: $('#watchlist').value.split(',').map((x) => x.trim()).filter(Boolean) }) }); loaded.alertas = false; alertBadge(); toast('Lista guardada'); };
  const st = await api('/api/status');
  $('#status').innerHTML = `<div class="stat"><span>BIS (25 países)</span><b>${st.bis ? new Date(st.bis).toLocaleString('pt-PT') : '—'}</b></div>
    <div class="stat"><span>INE (concelhos)</span><b>${st.ine ? `${st.ine.counts.price} locais com preço · ${st.ine.counts.sales} com vendas · ${st.ine.counts.appraisals} com avaliações` : '—'}</b></div>
    ${st.ine && st.ine.meta ? Object.entries(st.ine.meta).map(([k, m]) => `<div class="note">${esc(m.code)} · ${esc(m.name)} · último: ${esc(m.lastPeriod || '')}</div>`).join('') : ''}
    ${st.ine && st.ine.errors && Object.keys(st.ine.errors).length ? `<div class="note down">Erros INE: ${esc(JSON.stringify(st.ine.errors))}</div>` : ''}
    <div class="stat"><span>Euribor 12M (BCE)</span><b>${st.euribor ? fmt(st.euribor.value, 2) + '% · ' + st.euribor.period : '—'}</b></div>
    <div class="stat"><span>FMI (PIB, desemprego, inflação)</span><b>${st.imf ? `${st.imf.countries} países · ${new Date(st.imf.fetchedAt).toLocaleString('pt-PT')}` : '—'}</b></div>
    <div class="stat"><span>Retratos semanais (alertas)</span><b>${st.snapshots && st.snapshots.length ? st.snapshots.slice(-4).join(', ') : '—'}</b></div>
    <div class="stat"><span>App Faturas</span><b>${st.faturas ? (st.faturas.connected ? `ligada · ${st.faturas.invoicesRead} faturas lidas` : esc(st.faturas.reason)) : '—'}</b></div>
    <h4>Registo</h4><div class="note" style="max-height:160px;overflow:auto">${(st.log || []).map(esc).join('<br>')}</div>`;
  $('#refreshBtn').onclick = async () => { $('#refreshBtn').textContent = 'A atualizar…'; await api('/api/refresh', { method: 'POST' }); $('#refreshBtn').textContent = 'Atualizar dados agora'; resetPT(); loaded.def = false; loadSettings(); };
  $('#logoutBtn').onclick = async () => { await fetch('/api/logout', { method: 'POST' }); location.reload(); };
}
function resetPT() { ptData = null; loaded.portugal = loaded.ranking = loaded.reab = false; if (ptMap) { ptMap.remove(); ptMap = null; ptLayer = null; } }
function toast(t) { const d = document.createElement('div'); d.textContent = t; d.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#e6b34a;color:#1a1200;padding:10px 16px;border-radius:8px;font-weight:700;z-index:2000'; document.body.appendChild(d); setTimeout(() => d.remove(), 1800); }

/* ---------- INÍCIO: época de crédito vs. cash ---------- */
const TOWN = `<svg class="town" viewBox="0 0 1200 120" preserveAspectRatio="xMidYMax slice" fill="#e6b34a"><path d="M0 120V80h40V55l30-25 30 25v25h30V40h50v80zm190 0V70l45-38 45 38v50zm100 0V30h70v90zm80 0V62l35-30 35 30v58zm90 0V48h28V28h44v20h28v72zm120 0V75l50-42 50 42v45zm110 0V40h60v80zm70 0V66l38-32 38 32v54zm96 0V24h80v96zm90 0V70l45-38 45 38v50zm100 0V52h70v68zm80 0V60l40-34 40 34v60z"/></svg>`;
function gauge(v, color) {
  const a = Math.PI * (1 - Math.max(0, Math.min(100, v)) / 100), cx = 150, cy = 140, r = 110;
  const pt = (ang, rr) => [cx + rr * Math.cos(ang), cy - rr * Math.sin(ang)];
  const arc = (a0, a1, col) => { const [x0, y0] = pt(a0, r), [x1, y1] = pt(a1, r); return `<path d="M${x0} ${y0} A${r} ${r} 0 0 1 ${x1} ${y1}" stroke="${col}" stroke-width="22" fill="none"/>`; };
  const [nx, ny] = pt(a, r - 28);
  return `<svg class="gauge" viewBox="0 0 300 175" width="100%" style="max-width:340px">
    ${arc(Math.PI, Math.PI * 0.55, '#3a6fd8')}${arc(Math.PI * 0.55, Math.PI * 0.4, '#e0a526')}${arc(Math.PI * 0.4, 0, '#2e9e5b')}
    <line x1="${cx}" y1="${cy}" x2="${nx}" y2="${ny}" stroke="#fff" stroke-width="4" stroke-linecap="round"/><circle cx="${cx}" cy="${cy}" r="8" fill="#fff"/>
    <text x="22" y="168">CRÉDITO</text><text x="133" y="22">MISTO</text><text x="236" y="168">CASH</text>
    <text x="${cx}" y="${cy + 30}" text-anchor="middle" style="font-size:20px;font-weight:800;fill:${color}">${v}/100</text></svg>`;
}
/* Frase curta: seguir o mercado. */
const HINT = {
  cash: 'Mercado de cash: quem constrói para o comprador a crédito arrisca prejuízo. Segue o cash — quem paga a pronto, que casas procura, onde e em que estilo — e faz para ele.',
  'transicao-cash': 'O mercado está a virar para o cash: quem aposta no comprador a crédito arrisca prejuízo. Estuda quem paga a pronto — que casas, onde, que estilo — e faz para ele.',
  'transicao-credito': 'O crédito está a voltar: começa a estudar quem compra com crédito — que casas, onde, que estilo — e desenha para ele.',
  credito: 'Mercado de crédito: segue-o — vê quem compra com crédito, o que procura e onde, e desenha e procura para ele. O cash não é o foco.',
};
const TODO = {
  cash: [['🔑', 'Vender a quem?', 'A quem compra a pronto: estrangeiros, investidores, famílias com capital. Produto acabado, chave na mão, em zonas cash.'], ['🏚️', 'Comprar como?', 'Com dinheiro e a negociar: vendedores com crédito apertado, heranças e obras paradas aceitam descontos. Evita alavancar.'], ['📍', 'Onde?', 'Concelhos verdes no mapa (zona cash) e com estrangeiros a entrar. Evita produto que só se vende com crédito à habitação.']],
  'transicao-cash': [['🔑', 'Vender a quem?', 'Fecha já as vendas que dependem de crédito, antes que mais juros as travem. Orienta o produto novo para quem compra a pronto.'], ['🏚️', 'Comprar como?', 'Com calma e desconto: o crédito está a perder força e os vendedores vão ter menos compradores. Não aumentes dívida.'], ['📍', 'Onde?', 'Zonas cash e mistas com procura estrangeira. Cuidado com zonas de crédito (azuis) onde os preços subiram muito.']],
  'transicao-credito': [['🔑', 'Vender a quem?', 'O crédito está a voltar: prepara produto que caiba na avaliação bancária (T1–T3, preço até à avaliação).'], ['🏚️', 'Comprar como?', 'Antes da procura com crédito voltar em força: ruínas e terrenos ainda com desconto.'], ['📍', 'Onde?', 'Zonas de crédito (azuis) e mistas com vendas a recuperar.']],
  credito: [['🔑', 'Vender a quem?', 'A famílias com crédito: casas que passem na avaliação bancária, T1–T3, prontas a habitar.'], ['🏚️', 'Comprar como?', 'Usa crédito barato com prudência; compra ruínas e terrenos antes de subirem.'], ['📍', 'Onde?', 'Zonas de crédito (azuis) com vendas a subir e avaliações bancárias em alta.']],
};
async function loadInicio() {
  let cyHero = '';
  try { const bt = await api('/api/backtest'); const n = bt && bt.cycle && bt.cycle.now; if (n) { const Nn = bt.cycle.narrative, p = Math.round(Nn && Nn.pWeighted != null ? Nn.pWeighted : n.pEnd), col = p >= 50 ? '#e0605a' : p >= 35 ? '#e6b34a' : '#3fb27f'; cyHero = `<div class="hint" style="cursor:pointer;border-left:4px solid ${col};background:rgba(230,179,74,.12)" onclick="openTab('portugal')">⚠️ <b>${n.distIne ? 'Distorção de mercado — possível fim de ciclo' : p >= 35 ? 'Risco de fim de ciclo' : 'Fim de ciclo pouco provável'}</b>: <b style="color:${col}">${p}%</b> de probabilidade nos próximos 2–3 anos${Nn ? ` com juros a subir como em 1980–82 — preços nominais ainda a subir, valor real a cair` : ''}. <span style="color:#86a8f0">Ver →</span></div>`; } } catch (_) {}
  const d = await api('/api/regime');
  if (d.loading) { $('#hero').innerHTML = `${TOWN}<div class="eyebrow">🏠 Mercado da habitação em Portugal</div><h1>A recolher dados…</h1><p class="lead">Volta a abrir daqui a um minuto.</p>`; loaded.inicio = false; return; }
  const R = d.regime, E = d.extra, N = d.analogs.neighbours, P = d.regimeProb;
  const dirTxt = d.direction > 3 ? `a aproximar-se do cash (+${d.direction} em 12 meses)` : d.direction < -3 ? `a aproximar-se do crédito (${d.direction} em 12 meses)` : 'estável nos últimos 12 meses';
  const cashS = d.signals.filter((s) => s.pressure >= 60).map((s) => s.label.toLowerCase()), credS = d.signals.filter((s) => s.pressure <= 40).map((s) => s.label.toLowerCase());
  $('#hero').innerHTML = `${TOWN}<div class="grid"><div>
    <div class="eyebrow">🏠 Época do mercado da habitação · Portugal</div>
    <h1 style="color:${R.color}">${esc(R.title)}</h1>
    <div class="sub">${esc(R.short)}</div>
    <div class="hint">${esc(HINT[R.key] || HINT['transicao-cash'])}</div>
    ${cyHero}
    <p class="lead">Este ecrã diz se as casas se estão a vender sobretudo a quem pede <b>crédito à habitação</b> ou a quem paga <b>a pronto</b>. Medimos a pressão sobre o crédito (juros, custo de vida, pedidos de crédito, vendas) de 0 a 100: hoje está em <b>${d.index}</b>, ${dirTxt}.</p>
    <p class="lead">Daqui a 12 meses (modelo): <b style="color:#2e9e5b">época de cash ${P.cash}%</b> · <b style="color:#e0a526">misto ${P.mixed}%</b> · <b style="color:#86a8f0">crédito ${P.credit}%</b></p>
    </div><div style="text-align:center">${gauge(d.index, R.color)}<div class="muted" style="font-size:12px">Euribor 12M ${fmt(E.eur, 2)}% · prestação de 100 mil € ≈ ${fmt(E.pay100k)} €/mês</div></div></div>`;
  const todo = TODO[R.key] || TODO['transicao-cash'];
  const ep = d.analogs.episodes, tv = d.thenVsNow;
  const epHtml = ep.map((e) => `<div class="ep"><div class="row between wrap gap"><b>${esc(e.name)}</b><span class="muted" style="font-size:12px">parecido com hoje <span class="simbar"><i style="width:${e.similarity}%"></i></span>${e.similarity}%</span></div>
    <p class="note" style="margin-top:4px">${esc(e.story)}</p>
    <div class="chips">${e.compare.map((c) => `<span class="chip ${c.same ? 'same' : 'diff'}">${c.same ? '✓' : '✗'} ${esc(c.label)}: hoje ${fmt(c.now, 1)} · então ${fmt(c.then, 1)}</span>`).join('')}</div>
    <div class="muted" style="font-size:12px;margin-top:8px">Se for como esta época — preços reais (já sem inflação), mediana de ${e.countries.length} países:</div>
    <div class="scen"><div><small>1 ano</small><b class="${cls(e.outcome.real12)}">${pct(e.outcome.real12)}</b></div><div><small>2 anos</small><b class="${cls(e.outcome.real24)}">${pct(e.outcome.real24)}</b></div><div><small>3 anos</small><b class="${cls(e.outcome.real36)}">${pct(e.outcome.real36)}</b></div></div>
    <div class="note">Em ${e.outcome.fellShare}% dos países os preços reais caíram mais de 3% em 2 anos. Em nominal (o que se vê no anúncio): ${pct(e.outcome.nom24)} em 2 anos.${e.pt ? ` <b>Portugal nessa época:</b> ${pct(e.pt.real24)} real / ${pct(e.pt.nom24)} nominal em 2 anos.` : ''}</div></div>`).join('');
  let sc = null; try { sc = await api('/api/scenario'); } catch (_) {}
  const scHtml = sc && sc.ready ? `<div class="card" style="cursor:pointer" onclick="openTab('cenario')"><div class="row between wrap gap"><h3 style="margin:0">🌍 Cenário global</h3><span class="muted" style="font-size:12px">ver tudo →</span></div>
    <p class="muted" style="margin:6px 0">${esc(sc.headline)}</p>
    <div class="probbar">${sc.scenarios.map((x) => `<div style="width:${x.p}%;background:${x.color}">${x.p}%</div>`).join('')}</div>
    <div class="row wrap gap" style="font-size:12px">${sc.scenarios.map((x) => `<span><b style="color:${x.color}">■</b> ${esc(x.name)}</span>`).join('')}</div>
    <div class="scen"><div><small>Materiais em 12 meses</small><b class="down">${pct(sc.applied.materials12)}</b></div><div><small>Rever orçamentos (obra a 6 meses)</small><b>${pct(sc.budget[1].total)}</b></div><div><small>Sinais ativos</small><b>${sc.triggers.filter((t) => t.fired).length} de ${sc.triggers.length}</b></div></div></div>` : '';
  $('#regimeBody').innerHTML = `${scHtml}
  <h3 style="margin:6px 2px 10px">O que fazer nesta época</h3>
  <div class="todo">${todo.map(([i, t, x]) => `<div class="card"><div class="ico">${i}</div><h3 style="margin:6px 0">${t}</h3><p class="muted" style="margin:0">${x}</p></div>`).join('')}</div>
  <div class="card" style="margin-top:14px"><h3>Porquê: os sinais do crédito</h3><p class="muted" style="margin-top:0">Cada sinal empurra para crédito (azul) ou para cash (verde). ${cashS.length ? 'Puxam para cash: ' + esc(cashS.join(', ')) + '. ' : ''}${credS.length ? 'Ainda seguram o crédito: ' + esc(credS.join(', ')) + '.' : ''}</p>
  <div class="sig">${d.signals.map((s) => `<div class="card"><div class="row between"><span class="muted" style="font-size:12px">${esc(s.label)}</span><b>${s.value == null ? '—' : (s.unit.includes('a/a') && s.value > 0 ? '+' : '') + fmt(s.value, 1) + ' ' + esc(s.unit)}</b></div><div class="pbar"><b style="left:calc(${s.pressure}% - 1px)"></b></div><div class="row between" style="font-size:10px;color:var(--mut)"><span>crédito</span><span>cash</span></div><div class="note" style="margin-top:4px">${esc(s.note)}</div></div>`).join('')}</div></div>
  ${tv ? `<div class="card"><h3>Portugal 1980 vs. hoje: o peso dos juros</h3><p class="muted" style="margin-top:0">Em 1980 os juros eram de ${fmt(tv.then.rate, 1)}%, mas as famílias deviam pouco (${fmt(tv.then.creditGdp, 0)}% do PIB). Hoje os juros são de ${fmt(tv.now.rate, 1)}%, mas a dívida é de ${fmt(tv.now.creditGdp, 0)}% do PIB. Juros a pagar (taxa + spread × dívida):</p>
    <div class="scen"><div><small>1980</small><b>${fmt(tv.then.burden, 1)}% do PIB</b></div><div><small>Hoje</small><b>${fmt(tv.now.burden, 1)}% do PIB</b></div><div><small>Juro real (juro − inflação)</small><b>${pct(tv.then.realRate)} → ${pct(tv.now.realRate)}</b></div></div>
    <p class="note">Coincidência: o peso dos juros na economia é hoje ${tv.now.burden >= tv.then.burden ? 'igual ou maior do que' : 'próximo do'} de 1980, por isso uma Euribor de ~3% aperta as famílias quase como os 18% de então. Diferença: em 1980 a inflação (${fmt(tv.then.cpi, 0)}%) comia a dívida depressa; hoje a inflação é de ${fmt(tv.now.cpi, 1)}% e a dívida dura décadas. E em 1980 quase não havia crédito à habitação: o mercado era quase todo cash.</p></div>` : ''}
  <div class="card"><h3>Épocas parecidas com hoje</h3><p class="muted" style="margin-top:0">Comparámos juros, subida dos juros, juro real, inflação, preços reais e peso dos juros com outras épocas (dados BIS, 17 países, desde 1970). ✓ = parecido com hoje.</p>${epHtml}</div>
  <div class="card"><h3>Os casos mais parecidos de toda a história</h3>
    <p class="muted" style="margin-top:0">Procurámos em todos os países e trimestres desde 1971 os ${N.n} momentos mais parecidos com o Portugal de hoje e vimos o que aconteceu aos preços a seguir.</p>
    <div class="scen"><div><small>Preços reais a subir +3% em 12 meses</small><b class="up">${N.p12.realUp}%</b></div><div><small>Estáveis (±3%)</small><b>${N.p12.realFlat}%</b></div><div><small>A cair mais de 3%</small><b class="down">${N.p12.realDown}%</b></div></div>
    <p class="note">Mediana: ${pct(N.median12)} real num ano, ${pct(N.median24)} em 2 anos, ${pct(N.median60)} em 5 anos. Mas em ${N.fell60}% destes casos os preços reais estavam mais de 10% abaixo 5 anos depois: ${(() => { const b = N.list.filter((x) => x.real60 != null && x.real60 < -5 && x.real12 > 0); return b.length ? `casos como ${b.slice(0, 3).map((x) => esc(x.name) + ' ' + x.q.slice(0, 4)).join(', ')} continuaram a subir no início e só depois corrigiram, quando os juros subiram mais ou veio uma crise.` : 'a tendência dominante foi continuar a subir.'; })()}</p>
    <div class="tablewrap"><table><thead><tr><th>Caso</th><th>Parecido</th><th>Real 1 ano</th><th>Real 2 anos</th><th>Real 5 anos</th></tr></thead><tbody>${N.list.map((x) => `<tr><td>${esc(x.name)} ${x.q}</td><td>${x.similarity}%</td><td class="${cls(x.real12)}">${pct(x.real12)}</td><td class="${cls(x.real24)}">${pct(x.real24)}</td><td class="${cls(x.real60)}">${pct(x.real60)}</td></tr>`).join('')}</tbody></table></div></div>
  <p class="note" style="margin:0 4px 20px">Tudo isto é um modelo de probabilidades, não uma certeza. A época junta dados do BCE, do INE e do BIS; as probabilidades incluem a inclinação da narrativa (legislação, geopolítica e a tua tese de recessão). Vê o mapa de <a href="#portugal" onclick="openTab('portugal')" style="color:#86a8f0">zonas cash, mistas e de crédito</a> por concelho.</p>`;
}

/* ---------- ALERTAS ---------- */
let alertData;
const SCOPE = { concelho: 'Concelho', pais: 'País', macro: 'Macro', custos: 'Custos', cenario: 'Cenário' };
async function loadAlerts() {
  alertData = await api('/api/alerts');
  $('#alertMeta').textContent = alertData.loading ? 'a carregar dados…' : `${alertData.week} · ${alertData.comparedWith ? 'face a ' + alertData.comparedWith : 'primeira semana: só situações a vigiar'}`;
  renderAlerts();
  $('#alertFilter').onchange = renderAlerts;
}
function renderAlerts() {
  const f = $('#alertFilter').value, list = (alertData.alerts || []).filter((a) => !f || a.scope === f);
  $('#alertList').innerHTML = list.length ? list.map((a, i) => `<div class="alert" data-i="${i}"><div class="lv ${a.level}">${a.level === 'alta' ? 'Alta' : a.level === 'media' ? 'Média' : 'Info'}<br><small>${SCOPE[a.scope]}</small></div><div>${a.watch ? '<span class="star">★</span> ' : ''}<b>${esc(a.title)}</b>${a.detail ? `<div class="note" style="margin-top:2px">${esc(a.detail)}</div>` : ''}</div></div>`).join('') : '<p class="muted">Sem alertas.</p>';
  $$('.alert', $('#alertList')).forEach((d) => d.addEventListener('click', async () => {
    const a = list[+d.dataset.i];
    if (a.scope === 'pais' && a.key) { openTab('mundo'); const wait = () => (worldData ? countryCard(a.key) : setTimeout(wait, 300)); wait(); }
    if (a.scope === 'concelho' && a.key) { openTab('portugal'); const d2 = await getPT(); const m = d2.municipalities.find((x) => x.key === a.key); if (m) muniCard(m); }
    if (a.scope === 'custos') openTab('reab');
    if (a.scope === 'cenario') openTab('cenario');
  }));
}
async function alertBadge() {
  try { const d = await api('/api/alerts'); const n = (d.alerts || []).filter((a) => a.level === 'alta').length; const b = $('#alertBadge'); b.textContent = n; b.classList.toggle('hidden', !n); } catch (_) {}
}

/* ---------- arranque ---------- */
async function start() {
  try { await api('/api/me'); } catch (_) { return; }
  $('#app').classList.remove('hidden');
  const h = location.hash.slice(1);
  openTab(['inicio', 'cenario', 'mundo', 'portugal', 'ranking', 'alertas', 'reab', 'def'].includes(h) ? h : 'inicio');
  alertBadge();
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
start();

/* ---------- CENÁRIO GLOBAL ---------- */
const STATUS = { confirmado: 'confirmado', 'em curso': 'em-curso', provável: 'provavel', possível: 'possivel', improvável: 'improvavel' };
const EFF = { negativo: '↓ pesa no imobiliário', positivo: '↑ ajuda', misto: '↕ misto', neutro: '→ neutro' };
const CHAIN_HIST = { 'energia-juros': 'petroleo', 'paz': null };
async function loadCenario() {
  const [d, bt] = await Promise.all([api('/api/scenario'), api('/api/backtest').catch(() => null)]);
  if (!d.ready) { $('#cenBody').innerHTML = '<p class="muted">A recolher dados… volta daqui a um minuto.</p>'; loaded.cenario = false; return; }
  const H = d.horizons, q = d.markets.quotes || {}, m = d.metrics;
  const b12 = bt && bt.h4, b24 = bt && bt.h8, b60 = bt && bt.h20;
  const ch = (id) => b12 && b12.chains ? b12.chains.find((c) => c.id === id) : null;
  const histNode = { 'energia-juros': [null, null, null, ch('petroleo') && `histórico: juros sobem a seguir em ${ch('petroleo').ratesUp.p}% dos choques (normal ${ch('todos').ratesUp.p}%)`, null, ch('petroleo-juros') && `histórico: crédito abranda em ${ch('petroleo-juros').creditSlows.p}%`, ch('petroleo-juros') && `histórico: preços reais caem em 1 ano em ${ch('petroleo-juros').realDown12.p}% (normal ${ch('todos').realDown12.p}%)`] };
  const kpi = (label, v, sub) => `<div class="kpi"><div class="l">${label}</div><div class="v">${v}</div><div class="s">${sub || ''}</div></div>`;
  $('#cenBody').innerHTML = `
  <div class="hero" style="min-height:0"><div class="eyebrow">🌍 Cenário global · geopolítica → juros → crédito → casas e materiais</div>
    <h1 style="font-size:clamp(19px,5vw,28px)">${esc(d.headline)}</h1>
    <div class="probbar" style="height:30px;font-size:13px">${d.scenarios.map((x) => `<div style="width:${x.p}%;background:${x.color}">${x.p}%</div>`).join('')}</div>
    <p class="lead">Revisto ${esc(d.updated)}. As probabilidades mexem sozinhas quando um sinal a vigiar dispara (dados ao vivo). O cenário ponderado já entra nas contas da app: <b>${pct(d.applied.tiltPt)}</b> na probabilidade de subida dos concelhos, <b>${d.applied.regimeShift > 0 ? '+' : ''}${fmt(d.applied.regimeShift, 1)}</b> pontos na pressão crédito/cash, inclinações nos países e <b>${pct(d.budget[2].total)}</b> no custo de obra a 12 meses.</p></div>

  <div class="kpis">${kpi('Brent', q.brent ? fmt(q.brent.value, 1) + ' $' : '—', q.brent ? `${esc(q.brent.date)} · ${pct(q.brent.yoy)} a/a` : '')}${kpi('Euribor 12M', m.euribor != null ? fmt(m.euribor, 2) + '%' : '—', 'BCE')}${kpi('Inflação PT', m.ptCpi != null ? fmt(m.ptCpi, 1) + '%' : '—', 'BIS')}${kpi('Custo de construção PT', m.constCost != null ? pct(m.constCost) : '—', 'Eurostat, a/a')}${kpi('Cobre (produtor)', m.copper != null ? pct(m.copper) : '—', 'a/a')}${kpi('Energia (produtor)', m.energy != null ? pct(m.energy) : '—', 'a/a')}</div>

  <h3 style="margin:14px 2px 8px">Os 3 cenários</h3>
  <div class="scbox">${d.scenarios.map((x) => `<div class="card" style="border-top-color:${x.color}"><div class="row between"><b>${esc(x.name)}</b><span class="bigp" style="color:${x.color}">${x.p}%</span></div>${x.p !== x.pBase ? `<div class="note">era ${x.pBase}% — mexido pelos sinais ativos</div>` : ''}<p class="muted" style="font-size:13px">${esc(x.story)}</p>
    <div class="stat"><span>Casas PT em 12 meses (nominal)</span><b class="${cls(x.horizons['12m'].housePt)}">${pct(x.horizons['12m'].housePt)}</b></div><div class="stat"><span>Euribor 12M daqui a 1 ano</span><b>${fmt(x.horizons['12m'].euribor, 2)}%</b></div><div class="stat"><span>Brent daqui a 1 ano</span><b>${fmt(x.horizons['12m'].brent)} $</b></div><div class="stat"><span>Materiais em 12 meses</span><b>${pct(x.horizons['12m'].materials)}</b></div></div>`).join('')}</div>

  <div class="card" style="margin-top:14px"><h3>Por prazo (ponderado pelas probabilidades)</h3><div class="tablewrap"><table><thead><tr><th></th><th>3 meses</th><th>12 meses</th><th>24 meses</th><th>5 anos</th></tr></thead><tbody>
    ${[['Brent ($)', 'brent', 0, ''], ['Euribor 12M', 'euribor', 2, '%'], ['Inflação PT', 'inflPt', 1, '%'], ['Casas PT (variação anual)', 'housePt', 1, 'p']].map(([l, k, dd, u]) => `<tr><td>${l}</td>${['3m', '12m', '24m', '5y'].map((h) => `<td class="${u === 'p' ? cls(k === 'materials' ? -H[h][k] : H[h][k]) : ''}">${u === 'p' ? pct(H[h][k]) : fmt(H[h][k], dd) + u}</td>`).join('')}</tr>`).join('')}
    <tr><td>Época (crédito/cash)</td>${['3m', '12m', '24m', '5y'].map((h) => `<td>${H[h].euribor >= 3.2 ? 'cash' : H[h].euribor >= 2.8 ? 'mista' : 'crédito'}</td>`).join('')}</tr></tbody></table></div>
    <p class="note">5 anos = média por ano. Época: com Euribor acima de ~3,2% o crédito fica asfixiado para a maioria das famílias portuguesas.</p></div>

  <div class="card"><h3>Cadeias causa → efeito</h3><p class="muted" style="margin-top:0">Cada elo tem a probabilidade do cenário e o estado. A verde, o que já aconteceu; a amarelo, em curso. Quando há, mostramos a frequência histórica do elo (teste de milhares de cortes).</p>
    ${d.chains.map((c) => `<div style="margin:12px 0"><b>${esc(c.title)}</b><div class="chain">${c.nodes.map((n, i) => `${i ? '<span class="ar">→</span>' : ''}<div class="nd ${STATUS[n.status] || ''}">${esc(n.label)}<b>${n.p}%</b><small>${esc(n.status)}</small>${histNode[c.id] && histNode[c.id][i] ? `<i>${esc(histNode[c.id][i])}</i>` : ''}</div>`).join('')}</div></div>`).join('')}</div>

  <div class="card"><h3>Custo de obra</h3>
    <p style="font-size:16px;margin:4px 0 10px">Em média, prevê-se que o custo de obra suba <b class="down">${pct(d.budget[2].total)}</b> nos próximos 12 meses (${pct(d.budget[0].total)} a 3 meses, ${pct(d.budget[1].total)} a 6 meses).</p>
    <p class="muted" style="margin:0 0 8px;font-size:13px">Orçamentos de obra: subir a proposta nessa percentagem conforme a data em que a obra vai ser executada.</p>
    <details><summary style="cursor:pointer;color:#86a8f0">Mais info — quanto sobe cada material</summary>
    <p class="muted" style="font-size:13px">${esc(d.budgetParams.note)}</p>
    <div class="scen">${d.budget.map((b) => `<div><small>Obra daqui a ${b.months} meses</small><b>${pct(b.total)}</b><span class="muted" style="font-size:11px">materiais ${pct(b.materials)} · mão de obra ${pct(b.labour)}</span></div>`).join('')}</div>
    <div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>Categoria</th><th>Hoje a/a</th><th>3 meses</th><th>12 meses</th></tr></thead><tbody>${d.materials.categories.map((c) => `<tr><td>${esc(c.name)}</td><td class="${cls(-c.now)}">${pct(c.now)}</td><td class="${cls(-c.f3)}">${pct(c.f3)}</td><td class="${cls(-c.f12)}">${pct(c.f12)}</td></tr>`).join('')}</tbody></table></div>
    <div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>Material</th><th>Hoje a/a</th><th>12 meses</th><th>Comprar já?</th></tr></thead><tbody>${d.materials.list.map((x) => `<tr><td>${esc(x.name)} <span class="muted" style="font-size:11px">${esc(x.geo)} ${esc(x.period)}</span></td><td class="${cls(-x.yoy)}">${pct(x.yoy)}</td><td class="${cls(-x.f12)}">${pct(x.f12)}</td><td>${x.buyNow ? '<b class="down">sim</b>' : '<span class="muted">ao ritmo da obra</span>'}</td></tr>`).join('')}</tbody></table></div>
    <p class="note">Preços no produtor (Eurostat; Portugal quando existe, senão UE). A previsão mistura o cenário com o momento atual.</p></details></div>

  <div class="card"><h3>Decisões práticas</h3>${d.decisions.map((x) => `<div class="stat"><span><b>${esc(x.area)}</b> · ${esc(x.text)}</span><span class="tag">${esc(x.when)}</span></div>`).join('')}</div>

  <div class="card"><h3>Sinais a vigiar</h3><p class="muted" style="margin-top:0">Avaliados com dados de agora. Quando um dispara, as probabilidades dos cenários mexem e chega um alerta (e uma notificação no telemóvel se for um choque).</p>
    ${d.triggers.map((t) => `<div class="trg"><div><b>${esc(t.label)}</b> <span class="muted">· agora ${t.current == null ? '—' : fmt(t.current, t.metric === 'euribor' ? 2 : 1)}</span><div class="note" style="margin-top:2px">${esc(t.action)}</div></div><span class="st ${t.fired ? 'on' : 'off'}">${t.fired ? 'ATIVO' : t.current == null ? 'sem dados' : 'não'}</span></div>`).join('')}
    <h3 style="margin-top:14px">Acontecimentos a vigiar <small>(verificados todos os dias)</small></h3>${d.watch.map((w) => `<div class="trg"><span>${esc(w.label)} <span class="muted">· ${esc(w.effect)}</span></span><span class="st ${w.status === 'sim' ? 'on' : 'off'}">${esc(w.status)}</span></div>`).join('')}</div>

  <div class="card"><h3>${esc(d.thesis.name)} <small>cenário próprio, comparado com os dados</small></h3><p class="muted" style="margin-top:0">${esc(d.thesis.summary)}</p>
    <div class="row gap wrap" style="align-items:center"><span class="bigp">${d.thesis.p}%</span><span class="note" style="max-width:520px;margin:0">${esc(d.thesis.pNote)}</span></div>
    ${d.thesis.claims.map((c) => `<div class="trg"><div><b>${esc(c.claim)}</b><div class="note" style="margin-top:2px">${esc(c.data)}</div></div><div style="text-align:right"><span class="verdict ${c.verdict}">${c.verdict === 'confirma' ? 'os dados confirmam' : c.verdict === 'parcial' ? 'em parte' : 'os dados contrariam'}</span><div class="muted" style="font-size:12px;margin-top:4px">${c.p}%</div></div></div>`).join('')}</div>

  ${btHtml(bt)}

  <div class="card"><h3>Temas que mexem no imobiliário</h3>${d.themes.map((t) => `<div class="theme"><b>${esc(t.name)}</b><span class="tag ${t.status}">${esc(t.status)}</span> <span class="muted" style="font-size:12px">${EFF[t.effect] || ''}</span><p class="muted" style="margin:4px 0 0;font-size:13px">${esc(t.text)}</p>${(t.sources || []).length ? `<div class="note">${t.sources.map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener" style="color:#86a8f0">fonte ${i + 1}</a>`).join(' · ')}</div>` : ''}</div>`).join('')}</div>

  <div class="card"><h3>Quem compra em Portugal: efeito do cenário por origem</h3>${d.buyers.map((b) => `<div class="stat"><span><b>${esc(b.name)}</b> · ${esc(b.text)}</span><span class="${b.effect === 'positivo' ? 'up' : b.effect === 'negativo' ? 'down' : ''}">${esc(b.effect)}</span></div>`).join('')}
    <p class="note">Nos 25 países (separador Mundo) o cenário entra como inclinação na probabilidade de subida: ${Object.entries(d.applied.countryTilts).map(([c, v]) => `${c} ${v > 0 ? '+' : ''}${v}`).join(', ')} p.p.</p></div>
  <p class="note" style="margin:0 4px 20px">Probabilidades, não certezas. O cenário é revisto todas as semanas e no dia de um choque; os números de mercado vêm do Eurostat, BCE, BIS e cotações semanais.</p>`;
}

function btHtml(bt) {
  if (!bt || bt.loading || !bt.h4) return '<div class="card"><h3>Teste de assertividade</h3><p class="muted">A correr milhares de cortes na história… volta daqui a uns minutos.</p></div>';
  const row = (r) => `<tr><td>${esc(r.name)}</td><td><b>${fmt(r.hit, 1)}%</b></td><td>${r.brier}</td><td>${r.confident ? `${fmt(r.confident.hit, 1)}% <span class="muted">(${fmt(r.confident.share, 0)}% dos casos)</span>` : '—'}</td></tr>`;
  const T = (b) => `<table><thead><tr><th>Método</th><th>Acerto</th><th>Erro (Brier, menor é melhor)</th><th>Acerto quando tem confiança (&gt;70%)</th></tr></thead><tbody>${b.methods.map(row).join('')}</tbody></table>`;
  const b = bt.h4, ch = b.chains, R = b.reits, t = b.today;
  return `<div class="card"><h3>Teste de assertividade <small>${fmt(b.cuts)} cortes aleatórios por prazo · ${b.countries} países · desde ${esc(b.from.slice(0, 4))}</small></h3>
  <p class="muted" style="margin-top:0">Em cada corte a app só vê o passado, prevê se o preço real (sem inflação) sobe, depois abre o futuro e mede. Os métodos que aprendem só usam casos cujo resultado já era conhecido nessa data.</p>
  <h3 style="font-size:14px">12 meses</h3><div class="tablewrap">${T(b)}</div>
  <p class="note">Melhor método: <b>${esc(b.methods[0].name)}</b>, ${fmt(b.methods[0].hit, 1)}% de acerto${b.methods[0].ci90 ? ` (entre ${b.methods[0].ci90[0]}% e ${b.methods[0].ci90[1]}% em 90% das repetições)` : ''}. A 12 meses manda a tendência; a geopolítica e os juros servem para afinar a probabilidade, não para inverter a direção.</p>
  ${bt.h8 ? `<details><summary class="muted" style="cursor:pointer">24 meses e 5 anos</summary><h3 style="font-size:14px">24 meses</h3><div class="tablewrap">${T(bt.h8)}</div>${bt.h20 ? `<h3 style="font-size:14px">5 anos</h3><div class="tablewrap">${T(bt.h20)}</div><p class="note">A 5 anos a tendência perde força e as regras de juros, petróleo e sobreaquecimento passam para a frente — mas nenhum método acerta muito acima da taxa histórica: quedas grandes a 5 anos são difíceis de prever.</p>` : ''}</details>` : ''}
  <h3 style="font-size:14px;margin-top:14px">As cadeias do cenário batem certo com a história?</h3>
  <div class="tablewrap"><table><thead><tr><th>Situação</th><th>Casos</th><th>Juros sobem em 1 ano</th><th>Preço real cai em 1 ano</th><th>Cai em 2 anos</th><th>Nominal cai em 2 anos</th><th>Real −10% a 5 anos</th><th>Mediana real 1 ano</th></tr></thead><tbody>${ch.map((c) => `<tr><td>${esc(c.name)}<div class="muted" style="font-size:11px">${esc(c.examples.slice(0, 4).join(', '))}</div></td><td>${c.n}</td><td>${c.ratesUp.p}%</td><td>${c.realDown12.p}%</td><td>${c.realDown24.p}%</td><td>${c.nomDown24.p}%</td><td>${c.realDown5y.p}%</td><td class="${cls(c.median12)}">${pct(c.median12)}</td></tr>`).join('')}</tbody></table></div>
  ${R ? `<h3 style="font-size:14px;margin-top:14px">REITs (imobiliário cotado dos EUA, VNQ desde ${esc(R.from.slice(0, 4))})</h3>
  <div class="stat"><span>Quando os REITs caem mais de 15% num ano, as casas nos EUA caem no ano seguinte</span><b>${R.leadHouses.pHouseDown}% <span class="muted">(outros anos ${R.leadHouses.pHouseDownOther}%)</span></b></div>
  <div class="stat"><span>Depois de uma queda dessas, os REITs sobem no ano seguinte</span><b>${R.afterDip.pUp}% · mediana ${pct(R.afterDip.median12)}</b></div>
  <div class="stat"><span>Com juros dos EUA a subir mais de 1 p.p., os REITs no ano seguinte (mediana)</span><b>${pct(R.ratesUp.median12)} <span class="muted">(n=${R.ratesUp.n})</span></b></div>
  <div class="stat"><span>Agora: VNQ em 12 meses</span><b class="${cls(R.last.yoy)}">${pct(R.last.yoy)}</b></div>
  <p class="note">Amostra curta (${R.quarters} trimestres): serve de sinal antecipado, não de prova.</p>` : ''}
  ${t ? `<h3 style="font-size:14px;margin-top:14px">Portugal hoje, pelo método que mais acerta</h3><div class="scen"><div><small>Preço real a subir em 12 meses</small><b class="up">${t.pUpReal12}%</b></div><div><small>A cair mais de 3%</small><b class="down">${t.pDownReal12}%</b></div><div><small>Com inclinação geopolítica</small><b>${t.byMethod.geo}%</b></div></div><p class="note">Dados de ${esc(t.q)}: preço real ${pct(t.features.hp)} num ano, ${pct(t.features.hp3)} em 3 anos. Diferença entre métodos: ${Object.entries(t.byMethod).map(([k, v]) => `${k} ${v}%`).join(' · ')}.</p>` : ''}
  </div>`;
}

/* E depois da distorção? Fim de ciclo ou não. */
function distAfter(N) {
  const H = N && N.distHist; if (!H || !H.distortion) return '';
  const D = H.distortion, U = H.bothUp, nat = H.national || [];
  let run = 0; for (let i = nat.length - 1; i >= 0 && nat[i].sales < 0 && nat[i].price > 0; i--) run++;
  const last = nat[nat.length - 1] || {};
  const prev = nat.slice(-5, -1).map((x) => x.price);
  const turning = nat.length > 3 && last.sales < 0 && nat[nat.length - 3].sales > 0 && last.price >= nat[nat.length - 3].price;
  const sc = window.__scen;
  const eur = sc && sc.metrics ? sc.metrics.euribor : null;
  const ck = [
    ['Juros a subir / crédito a apertar', eur != null && eur >= 3, eur != null ? `Euribor 12M ${fmt(eur, 2)}%` : '—'],
    ['Vendas a cair mais de 15%', N.salesYoy <= -15, `vendas ${pct(N.salesYoy)}`],
    ['Vendas a cair 3 trimestres seguidos ou mais', run >= 3, `${run} trimestre${run === 1 ? '' : 's'} seguido${run === 1 ? '' : 's'}`],
    ['Avaliação bancária a travar (sobe muito menos que o preço)', N.mix && N.mix.appraisalYoy != null && N.priceYoy - N.mix.appraisalYoy > 8, N.mix && N.mix.appraisalYoy != null ? `avaliação ${pct(N.mix.appraisalYoy)} vs preço ${pct(N.priceYoy)}` : '—'],
  ];
  const on = ck.filter((c) => c[1]).length;
  const verdict = on >= 3 ? ['Fim de ciclo provável', 'down'] : on === 2 ? ['Fase final do ciclo — atenção', 'warn'] : ['Abrandamento, não fim de ciclo (por agora)', 'up'];
  const tl = nat.slice(-14);
  return `<h3 style="margin-top:16px">E depois? Pode ser fim de ciclo?</h3>
  <p style="margin:4px 0">Nos grandes ciclos imobiliários, <b>as vendas caem antes dos preços</b>: primeiro desaparece o comprador marginal (crédito), os preços ainda sobem uns trimestres puxados pelo mercado de cima, e só depois viram. Foi assim nos EUA (vendas a cair desde 2005, preços só a partir de meados de 2006), em Espanha (vendas a cair em 2007, preços a partir de 2008) e no Reino Unido em 2007 — em regra 6 a 18 meses de distância, com casas por vender a acumular.</p>
  <p style="margin:4px 0">Mas <b>nem toda a distorção é fim de ciclo</b>. Em Portugal, em 2023, as vendas caíram 18,7% e os preços subiram 8,2%; em 2024 o BCE começou a baixar juros, as vendas voltaram e os preços aceleraram outra vez. O que decide é se o crédito volta ou continua a apertar.</p>
  <div class="tablewrap"><table><thead><tr><th>No ano seguinte</th><th>Abrandou</th><th>Caiu</th></tr></thead><tbody>
    <tr><td><b>Depois de distorção</b><div class="muted" style="font-size:11px">${D.n} casos</div></td><td><b>${D.pDecel}%</b></td><td>${D.pFall}%</td></tr>
    ${U ? `<tr><td>Vendas e preços a subir<div class="muted" style="font-size:11px">${U.n} casos</div></td><td>${U.pDecel}%</td><td>${U.pFall}%</td></tr>` : ''}</tbody></table></div>
  <p class="note">Em Portugal, depois de uma distorção o preço quase nunca caiu no ano seguinte (${D.pFall}% dos casos), mas abrandou em ${D.pDecel}% (contra ${U ? U.pDecel : '—'}% quando vendas e preços sobem juntos). Atenção: estes dados só cobrem um período (${esc((H.from || '').slice(0, 4))}–hoje) em que os juros acabaram por descer; num ciclo com juros a subir, a história internacional é mais dura.</p>
  <div class="row wrap" style="gap:4px;margin:8px 0">${tl.map((x) => { const dd = x.sales <= -5 && x.price > 3; return `<div style="flex:1 0 52px;text-align:center;font-size:10px;padding:4px 2px;border-radius:6px;background:${dd ? 'rgba(230,179,74,.25)' : 'var(--panel2)'}">${x.q.slice(2, 4)}T${Math.ceil(+x.q.slice(5) / 3)}<br><b class="up">${pct(x.price, 0)}</b><br><b class="${cls(x.sales)}">${pct(x.sales, 0)}</b></div>`; }).join('')}</div>
  <p class="note" style="margin-top:0">Portugal por trimestre: preço / vendas a 12 meses. A amarelo, distorção.${turning ? ` Agora o preço ainda sobe (${pct(last.price)}) e as vendas acabaram de virar para negativo — o mesmo desenho do final de 2022, antes da travagem de 2023.` : ''}</p>
  <h3 style="margin-top:12px">Sinais que transformam a distorção em fim de ciclo</h3>
  ${ck.map((c) => `<div class="trg"><span>${esc(c[0])} <span class="muted">· ${esc(c[2])}</span></span><span class="st ${c[1] ? 'on' : 'off'}">${c[1] ? 'SIM' : 'não'}</span></div>`).join('')}
  <div class="scen" style="grid-template-columns:repeat(3,minmax(0,1fr))"><div><small>Abrandar nos próximos 12 meses</small><b>~${Math.round(D.pDecel)}%</b></div><div><small>Preço nominal a cair em 12 meses</small><b>${on >= 3 ? '~25%' : on === 2 ? '~12%' : '~5%'}</b></div><div><small>Fim de ciclo em 2–3 anos</small><b>${window.__cycle && window.__cycle.now ? '~' + Math.round(window.__cycle.narrative && window.__cycle.narrative.pWeighted != null ? window.__cycle.narrative.pWeighted : window.__cycle.now.pEnd) + '%' : on >= 3 ? '~55%' : on === 2 ? '~40%' : '~30%'}</b></div></div>
  <p style="margin:8px 0 0"><b class="${verdict[1] === 'down' ? 'down' : verdict[1] === 'up' ? 'up' : ''}">${verdict[0]}</b> — ${on} de 4 sinais ativos. ${on <= 1 ? 'A distorção avisa que o comprador de crédito está a sair e que a subida vai perder força; vira fim de ciclo se os juros continuarem a subir e as vendas caírem mais de 15% durante vários trimestres.' : on === 2 ? 'Já há sinais suficientes para tratar isto como fase final: não comprar caro a contar com mais subida, fechar vendas que dependem de crédito.' : 'O padrão parece o dos fins de ciclo: proteger caixa, vender o que depende de crédito, comprar só com desconto forte.'}</p>`;
}

/* Aviso no topo do separador Portugal: distorção e probabilidade de fim de ciclo (5000 simulações). */
function cycleAlert(cy, N) {
  if (!cy || !cy.now) return N && N.mix && N.mix.segment === 'medio-alto' ? '<div class="card" style="border-left:4px solid #e6b34a"><b>⚠️ Distorção de mercado</b> — a calcular a probabilidade de fim de ciclo (5000 simulações)…</div>' : '';
  const n = cy.now, t = cy.test, Nn = cy.narrative, p = Math.round(Nn && Nn.pWeighted != null ? Nn.pWeighted : n.pEnd);
  const col = p >= 50 ? '#e0605a' : p >= 35 ? '#e6b34a' : '#3fb27f';
  const title = n.distIne ? '⚠️ Alerta: distorção de mercado — possível fim de ciclo' : p >= 35 ? '⚠️ Risco de fim de ciclo' : 'Ciclo: sem sinal forte de fim';
  const yrs = n.lagMedQ != null ? (n.lagMedQ / 4).toFixed(1).replace('.', ',') : null;
  return `<div class="card" style="border-left:5px solid ${col};background:linear-gradient(90deg,rgba(230,179,74,.10),transparent 60%)">
  <div class="row between wrap gap"><h3 style="margin:0">${title}</h3><a href="#" onclick="document.getElementById('ptMix').scrollIntoView({behavior:'smooth'});return false" style="color:#86a8f0;font-size:13px">ver análise ↓</a></div>
  <div class="row wrap" style="gap:14px;align-items:center;margin:8px 0">
    <div><div class="muted" style="font-size:12px">Probabilidade de fim de ciclo (2–3 anos)</div><div style="font-size:40px;font-weight:800;color:${col};line-height:1.1">${p}%</div><div class="muted" style="font-size:12px">${Nn ? 'com a tua narrativa: juros a subir como em 1980–82' : `entre ${Math.round(n.ci90[0])}% e ${Math.round(n.ci90[1])}% (90%)`}</div></div>
    <div style="flex:1;min-width:180px;font-size:13px">${n.signals.map((s) => `<div>${s.on ? '🟠' : '⚪'} ${esc(s.label)}${s.value ? ` <span class="muted">· ${esc(s.value)}</span>` : ''}</div>`).join('')}
    ${Nn ? `<div style="margin-top:6px">Se os juros subirem ≥1 p.p. no próximo ano: <b class="down">${Math.round(Nn.rise.pEnd)}%</b><br>Se os juros ficarem parados: <b>${Math.round(Nn.flat.pEnd)}%</b><br><span class="muted">Peso dado aos juros a subir: ${Nn.wRise}% · modelo sem narrativa: ${Math.round(n.pEnd)}%</span></div>` : n.pIfRates != null ? `<div style="margin-top:6px">Se os juros subirem mais 0,5 p.p.: <b class="down">${Math.round(n.pIfRates)}%</b></div>` : ''}</div>
  </div>
  <p style="margin:4px 0;font-size:13px">${n.distIne ? 'As vendas caem e os preços sobem: o comprador a crédito está a sair e o mercado aguenta-se pelo comprador de cima. ' : ''}Nos casos parecidos da história, quando o ciclo acabou, o pico de preços chegou em média ${yrs ? `${yrs} anos` : 'pouco'} depois e a queda real foi de ${n.dropMed != null ? Math.abs(Math.round(n.dropMed)) + '%' : '—'}. Fim de ciclo = preço real cai pelo menos 10% desde o pico.</p>
  ${Nn ? `<p style="margin:6px 0;font-size:13px"><b>Como em 1980–82, o arrefecimento faz-se sobretudo pela inflação:</b> com juros a subir, os preços nominais continuaram a subir (mediana <b class="up">${pct(Nn.era80.nom3, 0)}</b> em 3 anos) mas o valor real caiu (<b class="down">${pct(Nn.era80.real3, 0)}</b>). Quem compra hoje pode não ver o preço descer, mas perde poder de compra. ${Nn.ex80.filter((x) => x.real3 < 0).slice(0, 5).map((x) => `${esc(x.c)}: ${pct(x.nom3, 0)} nominal, ${pct(x.real3, 0)} real`).join(' · ')} (1979→1982). Nos casos parecidos com Portugal hoje e juros a subir, o nominal caiu em só ${Math.round(Nn.rise.pNomFall)}% dos casos.</p>` : ''}
  <details><summary style="cursor:pointer;color:#86a8f0;font-size:13px">Como foi calculado</summary>
    <p class="note">${t ? `${fmt(t.sims)} simulações` : 'Simulações'} em ${cy.countries} países desde ${cy.from} (${fmt(cy.cases)} trimestres com resultado conhecido). Em cada simulação escolhe-se um momento ao acaso, a app só aprende com o que já tinha acontecido até essa data, prevê e depois confere. A probabilidade de hoje usa toda a história, e o intervalo vem de reamostragens.</p>
    <div class="tablewrap"><table><thead><tr><th>Situação na história</th><th>Casos</th><th>Fim de ciclo</th></tr></thead><tbody>${cy.groups.map((g) => `<tr><td>${esc(g.name)}</td><td>${g.n}</td><td><b>${g.pEnd}%</b></td></tr>`).join('')}</tbody></table></div>
    <p class="note">Fins de ciclo depois de mercados sobreaquecidos: ${esc(n.examples.join(', '))}.</p>
    ${t ? `<p class="note"><b>Honestidade do teste:</b> prever fins de ciclo é difícil. Nas ${fmt(t.sims)} simulações o modelo acertou ${t.hit}% das vezes, praticamente o mesmo que dizer sempre a média histórica (erro ${t.brier} contra ${t.brierBase}). O que pesa a sério é a combinação: mercado sobreaquecido com juros a subir acabou em fim de ciclo em ${(cy.groups.find((g) => g.name === 'Sobreaquecido + juros a subir') || {}).pEnd}% dos casos. Usa este número como inclinação de probabilidade, não como certeza.</p>` : ''}
  </details></div>`;
}
