'use strict';
/* Distorção → fim de ciclo? Teste histórico com 5000 simulações.
 *
 * O INE só tem vendas por concelho desde 2019, por isso, para olhar para trás décadas, usamos o BIS (17 países, desde 1975)
 * e medimos a "distorção" pela procura com crédito: preço real a subir enquanto o crédito às famílias trava
 * (o comprador a crédito está a sair, o mercado aguenta-se com o comprador de cima).
 *
 * Fim de ciclo = nos 3 anos seguintes o preço real atinge um pico e cai pelo menos 10% desde esse pico (até 5 anos).
 *
 * 5000 simulações walk-forward: em cada uma escolhe-se ao acaso um trimestre-país com distorção; a app só conhece casos
 * cujo resultado já estava fechado nessa data, estima a probabilidade de fim de ciclo pelos casos parecidos
 * (mesmo número de sinais de risco) e depois mede-se o acerto. A probabilidade de hoje vem de 5000 reamostragens
 * (bootstrap) dos casos históricos com o mesmo perfil, com intervalo de 90%. */

const C = ['PT', 'ES', 'US', 'GB', 'FR', 'DE', 'IT', 'IE', 'NL', 'SE', 'DK', 'CA', 'AU', 'BE', 'NO', 'CH', 'JP'];
const NAMES = { PT: 'Portugal', ES: 'Espanha', US: 'EUA', GB: 'Reino Unido', FR: 'França', DE: 'Alemanha', IT: 'Itália', IE: 'Irlanda', NL: 'Países Baixos', SE: 'Suécia', DK: 'Dinamarca', CA: 'Canadá', AU: 'Austrália', BE: 'Bélgica', NO: 'Noruega', CH: 'Suíça', JP: 'Japão' };
const qAdd = (q, n) => { let [y, k] = q.split('-Q').map(Number); k += n; while (k > 4) { k -= 4; y++; } while (k < 1) { k += 4; y--; } return `${y}-Q${k}`; };
const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

/* Sinais de risco que, por cima da distorção, a tornam fim de ciclo. */
const SIGNALS_OLD = [
  ['juros', 'Juros a subir (+0,5 p.p. num ano)', (f) => f.dr1 != null && f.dr1 >= 0.5],
  ['credito', 'Crédito a travar a fundo (fluxo cai 3 p.p. do PIB ou mais)', (f) => f.dcg <= -3],
  ['quente', 'Mercado sobreaquecido (preço real +30% em 3 anos)', (f) => f.hp3 != null && f.hp3 >= 30],
  ['persistente', 'Distorção já há mais de um ano', (f) => !!f.prevDist],
];

function rows(hist) {
  const out = [];
  C.forEach((c) => {
    const cs = hist.countries[c]; if (!cs || !cs.credit) return;
    const g = (o, q) => (o && o[q] != null ? o[q] : null);
    const feat = (q) => {
      const hr = g(cs.real, q), hr4 = g(cs.real, qAdd(q, -4)), hr12 = g(cs.real, qAdd(q, -12));
      const k0 = g(cs.credit, q), k4 = g(cs.credit, qAdd(q, -4)), k8 = g(cs.credit, qAdd(q, -8));
      const rate = g(cs.rate, q), rate4 = g(cs.rate, qAdd(q, -4));
      if (!hr || !hr4 || k0 == null || k4 == null || k8 == null) return null;
      const cg = k0 - k4, cgPrev = k4 - k8; // crédito às famílias em % do PIB: variação num ano (fluxo de crédito novo)
      const hp = (hr / hr4 - 1) * 100;
      return { hp, hp3: hr12 ? (hr / hr12 - 1) * 100 : null, cg, dcg: cg - cgPrev, dr1: rate != null && rate4 != null ? rate - rate4 : null, rate };
    };
    const isDist = (f) => f && f.hp > 3 && f.dcg <= -1; // preço real a subir, procura com crédito a travar
    Object.keys(cs.real).sort().forEach((q) => {
      if (q < '1975-Q1') return;
      const f = feat(q); if (!f) return;
      const pf = feat(qAdd(q, -4)); f.prevDist = isDist(pf);
      const hr = cs.real[q];
      // resultado: pico nos 12 trimestres seguintes e queda ≥10% desde esse pico até 20 trimestres
      let known = true, peak = hr, peakQ = q, trough = Infinity, fall12 = null;
      for (let i = 1; i <= 20; i++) { const v = g(cs.real, qAdd(q, i)); if (v == null) { known = false; break; } if (i <= 12 && v > peak) { peak = v; peakQ = qAdd(q, i); } }
      if (known) for (let i = 1; i <= 20; i++) { const qq = qAdd(q, i); if (qq <= peakQ) continue; trough = Math.min(trough, cs.real[qq]); }
      const end = known ? (trough / peak - 1) * 100 <= -10 : null;
      const v4 = g(cs.real, qAdd(q, 4)); fall12 = v4 ? (v4 / hr - 1) * 100 : null;
      const lag = end ? (Number(peakQ.slice(0, 4)) * 4 + Number(peakQ.slice(-1))) - (Number(q.slice(0, 4)) * 4 + Number(q.slice(-1))) : null;
      const n0 = g(cs.nom, q), n12 = g(cs.nom, qAdd(q, 12)), h12 = g(cs.real, qAdd(q, 12)), rF4 = g(cs.rate, qAdd(q, 4));
      out.push({ c, q, f, nom3: n0 && n12 ? (n12 / n0 - 1) * 100 : null, real3: h12 ? (h12 / hr - 1) * 100 : null, rateUp: rF4 != null && f.rate != null ? rF4 - f.rate : null, cpi: g(cs.cpi, q), dist: isDist(f), end, drop: known ? r1((trough / peak - 1) * 100) : null, lag, y4: r1(fall12), closedAt: qAdd(q, 20) });
    });
  });
  return out;
}

const sig = (x) => 1 / (1 + Math.exp(-x));
const hot = (f) => f.hp3 != null && f.hp3 >= 30;
const up = (f) => f.dr1 != null && f.dr1 >= 0.5;
/* Variáveis do modelo: distorção, sobreaquecimento, juros a subir (e a combinação), força da subida. */
const X = (f, dist) => [1, dist ? 1 : 0, hot(f) ? 1 : 0, up(f) ? 1 : 0, hot(f) && up(f) ? 1 : 0, Math.max(-2, Math.min(3, f.hp / 10)), Math.max(-1, Math.min(2, (f.dr1 || 0) / 2))];
function fit(data, iters = 500, lr = 0.5, l2 = 0.01) {
  const k = data[0].x.length, w = new Array(k).fill(0);
  for (let it = 0; it < iters; it++) {
    const g = new Array(k).fill(0);
    data.forEach((d) => { const p = sig(d.x.reduce((a, v, i) => a + v * w[i], 0)); for (let i = 0; i < k; i++) g[i] += (p - d.y) * d.x[i]; });
    for (let i = 0; i < k; i++) w[i] -= lr * (g[i] / data.length + l2 * w[i]);
  }
  return w;
}
const pred = (w, x) => sig(x.reduce((a, v, i) => a + v * w[i], 0));

function run({ hist, sims = 5000, seed = 11, today }) {
  const all = rows(hist);
  const known = all.filter((r) => r.end != null);
  known.forEach((r) => { r.x = X(r.f, r.dist); r.y = r.end ? 1 : 0; });
  const rate = (a) => (a.length ? (100 * a.filter((r) => r.end).length) / a.length : null);
  const D = known.filter((r) => r.dist);
  const groups = [
    ['Todos os casos', known],
    ['Distorção (preço ↑, crédito a travar)', D],
    ['Sobreaquecido (+30% real em 3 anos)', known.filter((r) => hot(r.f))],
    ['Sobreaquecido + juros a subir', known.filter((r) => hot(r.f) && up(r.f))],
    ['Distorção + sobreaquecido', D.filter((r) => hot(r.f))],
    ['Distorção + sobreaquecido + juros a subir', D.filter((r) => hot(r.f) && up(r.f))],
  ].map(([name, a]) => ({ name, n: a.length, pEnd: r1(rate(a)) }));

  // 5000 simulações walk-forward: cortes ao acaso; modelo treinado só com casos já fechados na data do corte (um modelo por ano)
  const R = rng(seed), models = {};
  let brier = 0, brierBase = 0, hit = 0, done = 0, tries = 0;
  const cal = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
  while (done < sims && tries < sims * 20) {
    tries++;
    const t = known[Math.floor(R() * known.length)];
    const yr = t.q.slice(0, 4);
    if (!models[yr]) { const past = known.filter((r) => r.closedAt < yr + '-Q1'); models[yr] = past.length >= 150 ? { w: fit(past), base: rate(past) / 100 } : 'x'; }
    const M = models[yr]; if (M === 'x') continue;
    const p = pred(M.w, t.x), y = t.y;
    brier += (p - y) ** 2; brierBase += (M.base - y) ** 2; hit += (p >= 0.5) === !!y ? 1 : 0;
    const k = Math.min(4, Math.floor(p * 5)); cal[k][0]++; cal[k][1] += p; cal[k][2] += y;
    done++;
  }
  const test = done ? { sims: done, brier: Math.round((1000 * brier) / done) / 1000, brierBase: Math.round((1000 * brierBase) / done) / 1000, hit: r1((100 * hit) / done), skill: r1((1 - brier / brierBase) * 100), calibration: cal.filter((x) => x[0]).map((x) => ({ predicted: r1((100 * x[1]) / x[0]), actual: r1((100 * x[2]) / x[0]), n: x[0] })) } : null;

  // Hoje: modelo com toda a história + 5000 reamostragens (bootstrap) para o intervalo
  let now = null;
  const cc = (today && today.cc) || 'PT';
  const last = all.filter((r) => r.c === cc).slice(-1)[0];
  if (last) {
    const f = last.f;
    const distIne = today && today.salesYoy != null && today.priceYoy != null ? today.salesYoy <= -5 && today.priceYoy > 3 : null;
    const dist = distIne != null ? distIne : last.dist;
    const x = X(f, dist), w = fit(known), p = pred(w, x);
    const R2 = rng(seed + 1), boots = [], B = Math.min(sims, 300); // cada reamostragem retreina o modelo
    for (let i = 0; i < B; i++) { const smp = []; for (let j = 0; j < known.length; j++) smp.push(known[Math.floor(R2() * known.length)]); boots.push(100 * pred(fit(smp, 250), x)); }
    boots.sort((a, b) => a - b);
    const sim = known.filter((r) => hot(r.f) === hot(f) && up(r.f) === up(f) && r.dist === !!dist);
    const ends = sim.filter((r) => r.end);
    const lags = ends.map((r) => r.lag).filter((v) => v != null).sort((a, b) => a - b), drops = ends.map((r) => r.drop).sort((a, b) => a - b);
    const ex = [], seen = new Set();
    known.filter((r) => r.end && hot(r.f)).sort((a, b) => a.drop - b.drop).forEach((r) => { const k = r.c + r.q.slice(0, 3); if (!seen.has(k) && ex.length < 6) { seen.add(k); ex.push(`${NAMES[r.c]} ${r.q.slice(0, 4)} (${r.drop}%)`); } });
    const pIfRates = up(f) ? null : r1(100 * pred(w, X(Object.assign({}, f, { dr1: 1 }), dist)));
    now = {
      q: last.q, distIne, distBis: last.dist, features: { hp: r1(f.hp), hp3: r1(f.hp3), dr1: r1(f.dr1), rate: f.rate },
      signals: [
        { id: 'dist', label: 'Distorção: preço a subir com menos vendas', on: !!dist },
        { id: 'quente', label: 'Mercado sobreaquecido (preço real +30% em 3 anos)', on: hot(f), value: `${r1(f.hp3)}%` },
        { id: 'juros', label: 'Juros a subir (+0,5 p.p. num ano)', on: up(f), value: `${f.dr1 > 0 ? '+' : ''}${r1(f.dr1)} p.p.` },
      ],
      pEnd: r1(100 * p), ci90: [r1(boots[Math.floor(B * 0.05)]), r1(boots[Math.floor(B * 0.95)])], pIfRates,
      similar: { n: sim.length, pEnd: r1(rate(sim)) }, lagMedQ: lags.length ? lags[Math.floor(lags.length / 2)] : null, dropMed: drops.length ? drops[Math.floor(drops.length / 2)] : null,
      examples: ex,
    };
  }
  // Narrativa: juros a subir a sério no próximo ano (como 1979–82). Condiciona no que os juros FIZERAM a seguir.
  let narrative = null;
  if (now) {
    const med = (a) => { a = a.filter((x) => x != null).sort((x, y) => x - y); return a.length ? r1(a[a.length >> 1]) : null; };
    const st = (a) => ({ n: a.length, pEnd: r1(rate(a)), nom3: med(a.map((r) => r.nom3)), real3: med(a.map((r) => r.real3)), pNomFall: r1((100 * a.filter((r) => r.nom3 != null && r.nom3 < 0).length) / Math.max(1, a.filter((r) => r.nom3 != null).length)) });
    const like = (r) => (now.signals[1].on ? hot(r.f) : (r.dist || hot(r.f)));
    const rise = known.filter((r) => like(r) && r.rateUp != null && r.rateUp >= 1);
    const flat = known.filter((r) => like(r) && r.rateUp != null && r.rateUp < 0.25);
    const e80 = known.filter((r) => r.q >= '1979-Q1' && r.q <= '1980-Q4');
    const w = Math.max(0, Math.min(1, ((today && today.wRise) != null ? today.wRise : 50) / 100));
    const sR = st(rise), sF = st(flat);
    const ex80 = ['US', 'GB', 'FR', 'DE', 'CA', 'AU', 'IT'].map((cc) => known.find((r) => r.c === cc && r.q === '1979-Q4')).filter(Boolean).map((r) => ({ c: NAMES[r.c], nom3: r1(r.nom3), real3: r1(r.real3), end: r.end }));
    narrative = { wRise: Math.round(w * 100), rise: sR, flat: sF, era80: st(e80), ex80, pWeighted: sR.pEnd != null && sF.pEnd != null ? r1(w * sR.pEnd + (1 - w) * sF.pEnd) : null };
  }
  return {
    at: Date.now(), from: '1975', narrative, countries: C.length, cases: known.length,
    definition: { distortion: 'histórico: preço real a subir mais de 3% num ano enquanto o fluxo de crédito às famílias trava; hoje em Portugal: vendas do INE a cair 5% ou mais com preço a subir', end: 'pico do preço real nos 3 anos seguintes e queda de pelo menos 10% desde esse pico (até 5 anos)' },
    groups, test, now,
  };
}

module.exports = { run };
