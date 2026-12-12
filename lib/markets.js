'use strict';
/* Mercados e custos de construção.
   - Eurostat (oficial): custos de construção em Portugal (sts_copi_q) e preços no produtor por material (sts_inppd_m), UE27 e PT.
   - FRED (opcional, pode falhar): Brent diário, gás, cobre, alumínio, dólar, juros dos EUA, VIX.
   - data/markets.json: valores semeados pela tarefa semanal (Alpha Vantage + notícias) — usados quando a fonte em direto falha. */

const ES = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/';

/* Materiais (NACE) e a categoria de obra a que pertencem. */
const MATERIALS = [
  { nace: 'C16', name: 'Madeira e derivados', cat: 'estrutura' },
  { nace: 'C2332', name: 'Tijolo e telha', cat: 'estrutura' },
  { nace: 'C2361', name: 'Betão e pré-fabricados', cat: 'estrutura' },
  { nace: 'C241', name: 'Aço (ferro e aço)', cat: 'estrutura' },
  { nace: 'C2442', name: 'Alumínio (caixilharia)', cat: 'acabamentos' },
  { nace: 'C203', name: 'Tintas e vernizes', cat: 'acabamentos' },
  { nace: 'C222', name: 'Plásticos (tubos, isolamentos)', cat: 'instalacoes' },
  { nace: 'C2444', name: 'Cobre', cat: 'instalacoes' },
  { nace: 'C2732', name: 'Cabos elétricos', cat: 'instalacoes' },
  { nace: 'D35', name: 'Eletricidade e gás', cat: 'energia' },
  { nace: 'B', name: 'Extração (inertes, pedra, areia)', cat: 'energia' },
];

/* JSON-stat 2.0 → [{dims..., time, value}] */
function jsonStat(d) {
  const ids = d.id, size = d.size, out = [];
  const cats = ids.map((k) => { const ix = d.dimension[k].category.index; return Object.keys(ix).sort((a, b) => ix[a] - ix[b]); });
  Object.entries(d.value || {}).forEach(([pos, v]) => {
    let p = Number(pos); const row = {};
    for (let i = ids.length - 1; i >= 0; i--) { row[ids[i]] = cats[i][p % size[i]]; p = Math.floor(p / size[i]); }
    row.value = v; out.push(row);
  });
  return out;
}
async function es(ds, q) {
  const r = await fetch(ES + ds + '?' + q, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`Eurostat ${ds} ${r.status}`);
  return jsonStat(await r.json());
}
const last = (rows) => rows.filter((x) => x.value != null).sort((a, b) => (a.time < b.time ? -1 : 1));

async function eurostat() {
  const since = (() => { const d = new Date(); d.setMonth(d.getMonth() - 26); return d.toISOString().slice(0, 7); })();
  const naces = MATERIALS.map((m) => 'nace_r2=' + m.nace).join('&');
  const ppi = await es('sts_inppd_m', `geo=EU27_2020&geo=PT&${naces}&unit=PCH_SM&s_adj=NSA&sinceTimePeriod=${since}`);
  const materials = MATERIALS.map((m) => {
    const eu = last(ppi.filter((x) => x.nace_r2 === m.nace && x.geo === 'EU27_2020'));
    const pt = last(ppi.filter((x) => x.nace_r2 === m.nace && x.geo === 'PT'));
    const pick = pt.length ? pt : eu, l = pick[pick.length - 1];
    const prev = pick.length > 3 ? pick[pick.length - 4] : null;
    return Object.assign({}, m, {
      yoy: l ? l.value : null, period: l ? l.time : null, geo: pt.length ? 'PT' : 'UE27',
      yoyEU: eu.length ? eu[eu.length - 1].value : null,
      accel: l && prev ? Math.round((l.value - prev.value) * 10) / 10 : null, // variação da taxa em 3 meses
      series: pick.slice(-18).map((x) => [x.time, x.value]),
    });
  });
  let construction = null;
  try {
    const c = await es('sts_copi_q', 'geo=PT&unit=PCH_SM&s_adj=NSA&sinceTimePeriod=2022-Q1');
    const cost = last(c.filter((x) => x.indic_bt === 'COST')), price = last(c.filter((x) => x.indic_bt === 'PRC_PRR'));
    construction = { costYoy: cost.length ? cost[cost.length - 1].value : null, priceYoy: price.length ? price[price.length - 1].value : null, period: cost.length ? cost[cost.length - 1].time : null, series: cost.map((x) => [x.time, x.value]) };
  } catch (_) { /* opcional */ }
  return { materials, construction };
}

/* FRED (gráficos CSV). Opcional: em alguns servidores responde 503. */
const FRED = { brent: 'DCOILBRENTEU', gas: 'PNGASEUUSDM', copper: 'PCOPPUSDM', aluminium: 'PALUMUSDM', eurusd: 'DEXUSEU', ust10: 'DGS10', vix: 'VIXCLS' };
async function fred() {
  const out = {};
  for (const [k, id] of Object.entries(FRED)) {
    try {
      const r = await fetch('https://fred.stlouisfed.org/graph/fredgraph.csv?id=' + id, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) continue;
      const rows = (await r.text()).trim().split('\n').slice(1).map((l) => l.split(',')).map(([d, v]) => [d, parseFloat(v)]).filter((x) => Number.isFinite(x[1]));
      if (!rows.length) continue;
      const l = rows[rows.length - 1];
      const yearAgo = rows.filter((x) => x[0] <= shiftYear(l[0])).pop();
      out[k] = { value: l[1], date: l[0], yoy: yearAgo ? Math.round((l[1] / yearAgo[1] - 1) * 1000) / 10 : null, series: rows.slice(-260).filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 60)) === 0 || i === a.length - 1), source: 'FRED' };
    } catch (_) { /* ignora */ }
  }
  return out;
}
const shiftYear = (d) => (Number(d.slice(0, 4)) - 1) + d.slice(4);

async function fetchAll() {
  const [e, f] = await Promise.allSettled([eurostat(), fred()]);
  if (e.status !== 'fulfilled' && (f.status !== 'fulfilled' || !Object.keys(f.value).length)) throw new Error('Eurostat e FRED sem resposta');
  return { eurostat: e.status === 'fulfilled' ? e.value : null, live: f.status === 'fulfilled' ? f.value : {} };
}

/* Junta o que veio em direto com o semeado (o mais recente ganha). */
function merge(cached, seed) {
  const live = (cached && cached.live) || {}, sd = (seed && seed.quotes) || {};
  const quotes = {};
  new Set(Object.keys(live).concat(Object.keys(sd))).forEach((k) => {
    const a = live[k], b = sd[k];
    quotes[k] = !a ? Object.assign({ source: 'semanal' }, b) : !b ? a : (a.date >= b.date ? a : Object.assign({ source: 'semanal' }, b));
  });
  return { quotes, eurostat: cached && cached.eurostat, seededAt: seed && seed.updated, fetchedAt: cached && cached.fetchedAt };
}

module.exports = { fetchAll, merge, MATERIALS };
