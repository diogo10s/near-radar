'use strict';
/* Teste de assertividade: milhares de cortes aleatórios na história.
 * Em cada corte (país × trimestre, 1972–hoje) a app só vê o passado, faz a previsão para os 12 meses seguintes,
 * depois "abre o futuro" e mede o acerto. Os métodos que aprendem (regressão e casos parecidos) só usam casos
 * cujo resultado já era conhecido na data do corte (walk-forward, sem espreitar o futuro).
 * Testa também as cadeias geopolíticas do cenário (choque do petróleo → juros → crédito → preços) e os REITs. */

const C = ['PT', 'ES', 'US', 'GB', 'FR', 'DE', 'IT', 'IE', 'NL', 'SE', 'DK', 'CA', 'AU', 'BE', 'NO', 'CH', 'JP'];
const NAMES = { PT: 'Portugal', ES: 'Espanha', US: 'EUA', GB: 'Reino Unido', FR: 'França', DE: 'Alemanha', IT: 'Itália', IE: 'Irlanda', NL: 'Países Baixos', SE: 'Suécia', DK: 'Dinamarca', CA: 'Canadá', AU: 'Austrália', BE: 'Bélgica', NO: 'Noruega', CH: 'Suíça', JP: 'Japão' };
const qAdd = (q, n) => { let [y, k] = q.split('-Q').map(Number); k += n; while (k > 4) { k -= 4; y++; } while (k < 1) { k += 4; y--; } return `${y}-Q${k}`; };
const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const pc = (a, n) => (n ? Math.round((1000 * a) / n) / 10 : null);
const sig = (x) => 1 / (1 + Math.exp(-x));
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

/* Petróleo: variação anual conhecida no trimestre q (anos completos: Q1–Q2 usam o ano anterior). */
function oilYoy(oil, q) {
  const [y, k] = q.split('-Q').map(Number), yr = k >= 3 ? y : y - 1;
  const a = oil[yr], b = oil[yr - 1]; return a && b ? (a / b - 1) * 100 : null;
}

function rows(hist, oil) {
  const out = [];
  C.forEach((c) => {
    const cs = hist.countries[c]; if (!cs) return;
    Object.keys(cs.real).sort().forEach((q) => {
      if (q < '1971-Q1') return;
      const g = (o, k) => (o && o[k] != null ? o[k] : null);
      const rate = g(cs.rate, q), cpi = g(cs.cpi, q), hr = g(cs.real, q), hr4 = g(cs.real, qAdd(q, -4)), hr12 = g(cs.real, qAdd(q, -12));
      const rate4 = g(cs.rate, qAdd(q, -4)), rate8 = g(cs.rate, qAdd(q, -8)), cr = g(cs.credit, q), cr4 = g(cs.credit, qAdd(q, -4)), cr8 = g(cs.credit, qAdd(q, -8));
      if (rate == null || cpi == null || hr == null || hr4 == null) return;
      const f = {
        hp: (hr / hr4 - 1) * 100, hp3: hr12 ? (hr / hr12 - 1) * 100 : null, rate, cpi, real: rate - cpi,
        dr1: rate4 == null ? null : rate - rate4, dr2: rate8 == null ? null : rate - rate8,
        dcr: cr != null && cr4 != null ? cr - cr4 : null, dcrPrev: cr4 != null && cr8 != null ? cr4 - cr8 : null,
        oil: oilYoy(oil, q),
      };
      const fut = (n) => { const b = g(cs.real, qAdd(q, n)); return b ? (b / hr - 1) * 100 : null; };
      const futN = (n) => { const a = g(cs.nom, q), b = g(cs.nom, qAdd(q, n)); return a && b ? (b / a - 1) * 100 : null; };
      out.push({ c, q, f, y4: fut(4), y8: fut(8), y20: fut(20), n4: futN(4), n8: futN(8), rateF4: g(cs.rate, qAdd(q, 4)), crF4: g(cs.credit, qAdd(q, 4)) });
    });
  });
  return out;
}

/* Vetor de variáveis (padronizado à mão para não depender do futuro). */
const X = (f) => [1, f.hp / 8, f.hp3 == null ? 0 : f.hp3 / 20, (f.dr2 == null ? 0 : f.dr2) / 2, f.real / 4, (f.dcr == null ? 0 : f.dcr) / 3, f.oil == null ? 0 : Math.max(-1, Math.min(2, f.oil / 50)), f.cpi / 5];
const NAMES_X = ['constante', 'momento 1 ano', 'momento 3 anos', 'subida dos juros 2 anos', 'juro real', 'crédito/PIB 1 ano', 'choque do petróleo', 'inflação'];
function fitLogit(data, iters = 700, lr = 0.6, l2 = 0.003) {
  const k = data[0].x.length, w = new Array(k).fill(0);
  for (let it = 0; it < iters; it++) {
    const g = new Array(k).fill(0);
    data.forEach((d) => { const p = sig(d.x.reduce((a, v, i) => a + v * w[i], 0)); for (let i = 0; i < k; i++) g[i] += (p - d.y) * d.x[i]; });
    for (let i = 0; i < k; i++) w[i] -= lr * (g[i] / data.length + l2 * w[i]);
  }
  return w;
}
const SC = { hp: 6, hp3: 15, rate: 3, cpi: 3, real: 3, dr2: 2, oil: 40 };
function dist(a, b) { let s = 0, n = 0; for (const [k, sc] of Object.entries(SC)) if (a[k] != null && b[k] != null) { s += ((a[k] - b[k]) / sc) ** 2; n++; } return n >= 5 ? Math.sqrt(s / n) : 9; }

/* Regras fixas da app (as mesmas ideias do ecrã de época e do cenário, sem aprender com os dados). */
function rulesP(f) {
  let x = 0.4 + 0.10 * f.hp - 0.35 * (f.dr2 || 0) - 0.08 * Math.max(0, f.real) + 0.05 * (f.dcr || 0);
  if (f.oil != null && f.oil > 40) x -= 0.6; // choque do petróleo
  if (f.hp3 != null && f.hp3 > 30) x -= 0.4; // sobreaquecimento
  return sig(x);
}

/* Tendência + inclinação geopolítica/juros (a forma como o cenário entra na app: inclinação, não certeza). */
const mom = (f) => Math.max(0.15, Math.min(0.85, 0.5 + f.hp / 20));
function geoP(f) {
  let p = mom(f);
  if (f.oil != null && f.oil > 40 && f.dr1 != null && f.dr1 > 0.5) p -= 0.08; // choque do petróleo com juros a subir
  if (f.dr1 != null && f.dr1 > 1.5) p -= 0.08;                                 // choque de juros
  if (f.hp3 != null && f.hp3 > 30 && f.dr1 != null && f.dr1 > 0) p -= 0.05;      // mercado quente a apanhar juros a subir
  return Math.max(0.05, Math.min(0.95, p));
}
function score(preds) {
  const n = preds.length; if (!n) return null;
  let hit = 0, brier = 0, conf = 0, confHit = 0;
  preds.forEach(({ p, y }) => { const yy = y ? 1 : 0; brier += (p - yy) ** 2; if ((p >= 0.5) === !!y) hit++; if (p >= 0.7 || p <= 0.3) { conf++; if ((p >= 0.5) === !!y) confHit++; } });
  const bins = [0, 0.2, 0.4, 0.6, 0.8, 1.01].slice(0, -1).map((lo, i, a) => { const hi = [0.2, 0.4, 0.6, 0.8, 1.01][i]; const b = preds.filter((d) => d.p >= lo && d.p < hi); return { range: `${Math.round(lo * 100)}–${Math.min(100, Math.round(hi * 100))}%`, n: b.length, predicted: b.length ? Math.round(100 * b.reduce((a, d) => a + d.p, 0) / b.length) : null, real: b.length ? Math.round(100 * b.filter((d) => d.y).length / b.length) : null }; });
  return { n, hit: pc(hit, n), brier: Math.round((brier / n) * 1000) / 1000, confident: { n: conf, share: pc(conf, n), hit: pc(confHit, conf) }, calibration: bins };
}

function run({ hist, oilAnnual, vnq, cuts = 5000, seed = 7, horizon = 4 }) {
  const H = 'y' + horizon;
  const oil = Object.fromEntries(Object.entries(oilAnnual || {}).map(([k, v]) => [Number(k), v]));
  const all = rows(hist, oil);
  const eligible = all.filter((r) => r[H] != null && r.q >= '1975-Q1');
  const R = rng(seed);
  const sample = Array.from({ length: cuts }, () => eligible[Math.floor(R() * eligible.length)]);
  // walk-forward: um modelo por ano, treinado só com resultados conhecidos antes do início desse ano
  const years = [...new Set(sample.map((s) => s.q.slice(0, 4)))].sort();
  const models = {};
  years.forEach((y) => {
    const cut = `${y}-Q1`, known = all.filter((r) => r[H] != null && qAdd(r.q, horizon) <= cut);
    if (known.length < 60) return;
    models[y] = { w: fitLogit(known.map((r) => ({ x: X(r.f), y: r[H] > 0 ? 1 : 0 }))), wDown: fitLogit(known.map((r) => ({ x: X(r.f), y: r[H] < -3 ? 1 : 0 }))), known, base: known.filter((r) => r[H] > 0).length / known.length };
  });
  const P = { base: [], momentum: [], geo: [], rules: [], logit: [], analog: [], mix: [] }, D = { logit: [], analog: [] };
  sample.forEach((s) => {
    const m = models[s.q.slice(0, 4)]; if (!m) return;
    const y = s[H] > 0, yd = s[H] < -3;
    const pl = sig(X(s.f).reduce((a, v, i) => a + v * m.w[i], 0)), pld = sig(X(s.f).reduce((a, v, i) => a + v * m.wDown[i], 0));
    const near = m.known.filter((k) => k.c !== s.c || k.q < qAdd(s.q, -8)).map((k) => ({ k, d: dist(s.f, k.f) })).sort((a, b) => a.d - b.d).slice(0, 30);
    const W = near.map((x) => Math.exp(-(x.d ** 2) / 2)), ws = W.reduce((a, b) => a + b, 0) || 1;
    const pa = 0.7 * near.reduce((a, x, i) => a + (x.k[H] > 0 ? W[i] : 0), 0) / ws + 0.3 * m.base;
    const pad = 0.7 * near.reduce((a, x, i) => a + (x.k[H] < -3 ? W[i] : 0), 0) / ws + 0.3 * (m.known.filter((r) => r[H] < -3).length / m.known.length);
    P.base.push({ p: m.base, y }); P.momentum.push({ p: mom(s.f), y }); P.geo.push({ p: geoP(s.f), y }); P.rules.push({ p: rulesP(s.f), y });
    P.logit.push({ p: pl, y }); P.analog.push({ p: pa, y }); P.mix.push({ p: (pl + pa) / 2, y });
    D.logit.push({ p: pld, y: yd }); D.analog.push({ p: pad, y: yd });
  });
  const METHOD = { base: 'Sempre a taxa histórica ("as casas sobem quase sempre")', momentum: 'Só tendência (o último ano continua)', geo: 'Tendência + inclinação geopolítica e de juros (como a app usa o cenário)', rules: 'Regras fixas da app (juros, juro real, crédito, petróleo)', logit: 'Modelo que aprende com o passado (sem ver o futuro)', analog: 'Casos parecidos do passado (método do Início)', mix: 'Mistura: modelo + casos parecidos' };
  const methods = Object.entries(P).map(([k, v]) => Object.assign({ id: k, name: METHOD[k] }, score(v))).sort((a, b) => a.brier - b.brier);
  // bootstrap do acerto do melhor método (intervalo de 90%)
  const best = methods[0], bp = P[best.id], hits = [];
  for (let b = 0; b < 300; b++) { let h = 0; for (let i = 0; i < bp.length; i++) { const d = bp[Math.floor(R() * bp.length)]; if ((d.p >= 0.5) === d.y) h++; } hits.push((100 * h) / bp.length); }
  hits.sort((a, b) => a - b);
  best.ci90 = [r1(hits[15]), r1(hits[284])];

  // Cadeias geopolíticas: frequência histórica de cada elo
  const chain = (filter) => {
    const ev = all.filter((r) => r.q >= '1972-Q1' && filter(r));
    const cnt = (fn, need) => { const xs = ev.filter((r) => need(r)); return { n: xs.length, p: pc(xs.filter(fn).length, xs.length) }; };
    return {
      n: ev.length, countries: [...new Set(ev.map((r) => r.c))].length,
      ratesUp: cnt((r) => r.rateF4 - r.f.rate > 0.5, (r) => r.rateF4 != null),
      creditSlows: cnt((r) => (r.crF4 - (hist.countries[r.c].credit[r.q] || 0)) < (r.f.dcr == null ? 0 : r.f.dcr), (r) => r.crF4 != null && hist.countries[r.c].credit[r.q] != null),
      realDown12: cnt((r) => r.y4 < 0, (r) => r.y4 != null), realDown24: cnt((r) => r.y8 < 0, (r) => r.y8 != null),
      nomDown24: cnt((r) => r.n8 < 0, (r) => r.n8 != null), realDown5y: cnt((r) => r.y20 < -10, (r) => r.y20 != null),
      median12: (() => { const v = ev.map((r) => r.y4).filter((x) => x != null).sort((a, b) => a - b); return v.length ? r1(v[Math.floor(v.length / 2)]) : null; })(),
      median24: (() => { const v = ev.map((r) => r.y8).filter((x) => x != null).sort((a, b) => a - b); return v.length ? r1(v[Math.floor(v.length / 2)]) : null; })(),
      nomMedian12: (() => { const v = ev.map((r) => r.n4).filter((x) => x != null).sort((a, b) => a - b); return v.length ? r1(v[Math.floor(v.length / 2)]) : null; })(),
      examples: [...new Set(ev.map((r) => `${NAMES[r.c]} ${r.q.slice(0, 4)}`))].slice(0, 8),
    };
  };
  const chains = [
    { id: 'todos', name: 'Todos os casos (referência)', ...chain(() => true) },
    { id: 'petroleo', name: 'Choque do petróleo (+40% num ano)', ...chain((r) => r.f.oil != null && r.f.oil > 40) },
    { id: 'petroleo-juros', name: 'Choque do petróleo + juros a subir (o cenário adverso)', ...chain((r) => r.f.oil != null && r.f.oil > 40 && r.f.dr1 != null && r.f.dr1 > 0.5) },
    { id: 'juros', name: 'Juros a subir mais de 1,5 p.p. num ano', ...chain((r) => r.f.dr1 != null && r.f.dr1 > 1.5) },
    { id: 'hoje', name: 'Parecido com hoje: inflação 3–5%, juros a subir, preços reais +8% ou mais', ...chain((r) => r.f.cpi >= 3 && r.f.cpi <= 5 && r.f.dr1 != null && r.f.dr1 > 0 && r.f.hp >= 8) },
    { id: 'estagflacao', name: 'Estagflação ligeira (inflação 3–6% e juro real negativo)', ...chain((r) => r.f.cpi >= 3 && r.f.cpi <= 6 && r.f.real < 0) },
  ];

  // REITs (VNQ, EUA, desde 2004): juros a subir → REITs a seguir; e os REITs antecipam as casas?
  let reits = null;
  if (vnq) {
    const us = hist.countries.US, qs = Object.keys(vnq).sort();
    const ret = (q, n) => (vnq[q] && vnq[qAdd(q, n)] ? (vnq[qAdd(q, n)] / vnq[q] - 1) * 100 : null);
    const ev = qs.map((q) => ({ q, past: ret(qAdd(q, -4), 4), fut: ret(q, 4), dr: us.rate[q] != null && us.rate[qAdd(q, -4)] != null ? us.rate[q] - us.rate[qAdd(q, -4)] : null, hpFut: us.real[q] && us.real[qAdd(q, 4)] ? (us.real[qAdd(q, 4)] / us.real[q] - 1) * 100 : null }));
    const med = (xs) => { const v = xs.filter((x) => x != null).sort((a, b) => a - b); return v.length ? r1(v[Math.floor(v.length / 2)]) : null; };
    const up = ev.filter((e) => e.dr != null && e.dr > 1 && e.fut != null), rest = ev.filter((e) => e.dr != null && e.dr <= 1 && e.fut != null);
    const crash = ev.filter((e) => e.past != null && e.past < -15 && e.hpFut != null), calm = ev.filter((e) => e.past != null && e.past >= -15 && e.hpFut != null);
    const dip = ev.filter((e) => e.past != null && e.past < -15 && e.fut != null);
    reits = {
      quarters: qs.length, from: qs[0],
      ratesUp: { n: up.length, median12: med(up.map((e) => e.fut)), pDown: pc(up.filter((e) => e.fut < 0).length, up.length) },
      ratesCalm: { n: rest.length, median12: med(rest.map((e) => e.fut)), pDown: pc(rest.filter((e) => e.fut < 0).length, rest.length) },
      leadHouses: { n: crash.length, pHouseDown: pc(crash.filter((e) => e.hpFut < 0).length, crash.length), pHouseDownOther: pc(calm.filter((e) => e.hpFut < 0).length, calm.length) },
      afterDip: { n: dip.length, median12: med(dip.map((e) => e.fut)), pUp: pc(dip.filter((e) => e.fut > 0).length, dip.length) },
      last: { q: qs[qs.length - 1], value: vnq[qs[qs.length - 1]], yoy: r1(ret(qAdd(qs[qs.length - 1], -4), 4)) },
    };
  }

  // Hoje (Portugal, último trimestre): o melhor método aplicado aos dados de agora
  const ptRows = all.filter((r) => r.c === 'PT'), now = ptRows[ptRows.length - 1];
  let today = null;
  if (now) {
    const known = all.filter((r) => r[H] != null), base = known.filter((r) => r[H] > 0).length / known.length;
    const w = fitLogit(known.map((r) => ({ x: X(r.f), y: r[H] > 0 ? 1 : 0 }))), wd = fitLogit(known.map((r) => ({ x: X(r.f), y: r[H] < -3 ? 1 : 0 })));
    const near = known.map((k) => ({ k, d: dist(now.f, k.f) })).sort((a, b) => a.d - b.d).slice(0, 30);
    const W = near.map((x) => Math.exp(-(x.d ** 2) / 2)), ws = W.reduce((a, b) => a + b, 0) || 1;
    const pa = 0.7 * near.reduce((a, x, i) => a + (x.k[H] > 0 ? W[i] : 0), 0) / ws + 0.3 * base;
    const pl = sig(X(now.f).reduce((a, v, i) => a + v * w[i], 0)), pld = sig(X(now.f).reduce((a, v, i) => a + v * wd[i], 0));
    const pick = { logit: pl, analog: pa, mix: (pl + pa) / 2, rules: rulesP(now.f), base, momentum: mom(now.f), geo: geoP(now.f) };
    today = { q: now.q, features: Object.fromEntries(Object.entries(now.f).map(([k, v]) => [k, r1(v)])), pUpReal12: Math.round(100 * pick[best.id]), pDownReal12: Math.round(100 * pld), method: best.id, byMethod: Object.fromEntries(Object.entries(pick).map(([k, v]) => [k, Math.round(100 * v)])), weights: NAMES_X.map((n, i) => ({ name: n, w: Math.round(w[i] * 100) / 100 })).slice(1) };
  }
  const down = Object.entries(D).map(([k, v]) => Object.assign({ id: k, name: METHOD[k] }, score(v)));
  const dShare = D.logit.length ? D.logit.filter((d) => d.y).length / D.logit.length : 0;
  down.push({ id: 'nunca', name: 'Dizer sempre "não cai" (referência)', hit: pc(D.logit.length - D.logit.filter((d) => d.y).length, D.logit.length), brier: Math.round(dShare * (1 - dShare) * 1000) / 1000 });
  return { horizon, at: Date.now(), cuts: sample.length, universe: eligible.length, countries: C.length, from: eligible.map((r) => r.q).sort()[0], seed, target: `preço real (já sem inflação) a subir nos ${horizon * 3} meses seguintes`, methods, best: best.id, downMethods: down, chains, reits, today };
}

module.exports = { run };
