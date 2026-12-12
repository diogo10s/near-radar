'use strict';
/* Época do mercado: crédito vs. cash.
 * 1) Pressão sobre o crédito em Portugal (juros, custo de vida, peso da dívida, crédito novo, avaliações bancárias,
 *    vendas, parte das compras a pronto) → índice 0–100 (100 = crédito asfixiado, quem tem cash manda).
 * 2) Épocas parecidas no passado (dados BIS desde os anos 70: juros, inflação, preços reais, crédito às famílias):
 *    episódios conhecidos + os casos históricos mais parecidos com hoje, e o que aconteceu aos preços a seguir.
 * Tudo é modelo e probabilidade, não certeza. */
const { parseCsv } = require('./bis');

const B = 'https://stats.bis.org/api/v2/data/dataflow/BIS';
const C = ['PT', 'ES', 'US', 'GB', 'FR', 'DE', 'IT', 'IE', 'NL', 'SE', 'DK', 'CA', 'AU', 'BE', 'NO', 'CH', 'JP'];
const EURO = new Set(['PT', 'ES', 'FR', 'DE', 'IT', 'IE', 'NL', 'BE']);
const NAMES = { PT: 'Portugal', ES: 'Espanha', US: 'EUA', GB: 'Reino Unido', FR: 'França', DE: 'Alemanha', IT: 'Itália', IE: 'Irlanda', NL: 'Países Baixos', SE: 'Suécia', DK: 'Dinamarca', CA: 'Canadá', AU: 'Austrália', BE: 'Bélgica', NO: 'Noruega', CH: 'Suíça', JP: 'Japão' };
const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

async function get(flow, ver, key) {
  const r = await fetch(`${B}/${flow}/${ver}/${key}?format=csv`, { headers: { 'User-Agent': 'imobiliario-radar' } });
  if (!r.ok) throw new Error(`BIS ${flow} ${r.status}`);
  return parseCsv(await r.text());
}
function series(rows, areaField = 'REF_AREA') {
  const s = {};
  rows.forEach((x) => { const v = parseFloat(x.OBS_VALUE); if (!Number.isFinite(v)) return; (s[x[areaField] || x.BORROWERS_CTY] = s[x[areaField] || x.BORROWERS_CTY] || {})[x.TIME_PERIOD] = v; });
  return s;
}
const qOf = (m) => { const [y, mm] = m.split('-'); return `${y}-Q${Math.ceil(+mm / 3)}`; };
const qAdd = (q, n) => { let [y, k] = q.split('-Q').map(Number); k += n; while (k > 4) { k -= 4; y++; } while (k < 1) { k += 4; y--; } return `${y}-Q${k}`; };
/* Mensal → trimestral (último mês disponível do trimestre). */
function toQ(m) { const q = {}; Object.keys(m || {}).sort().forEach((k) => { q[qOf(k)] = m[k]; }); return q; }

async function fetchHistory() {
  const areas = C.join('+');
  const [real, nom, pol, cpi, tc, tcx, dsr] = await Promise.all([
    get('WS_SPP', '1.0', `Q.${areas}.R.628`),
    get('WS_SPP', '1.0', `Q.${areas}.N.628`),
    get('WS_CBPOL', '1.0', `M.${areas}+XM`),
    get('WS_LONG_CPI', '1.0', `M.${areas}+XM.771`),
    get('WS_TC', '2.0', `Q.${areas}.H.A.M.770.A`).catch(() => []),
    get('WS_TC', '2.0', 'Q.PT.H.A.M.XDC.A').catch(() => []),
    get('WS_DSR', '1.0', 'Q.PT+ES+US+GB+FR+IT+DE.H').catch(() => []),
  ]);
  const P = series(pol), I = series(cpi);
  const h = { fetchedAt: Date.now(), countries: {} };
  const R = series(real), N = series(nom), T = series(tc), TX = series(tcx), D = series(dsr);
  C.forEach((c) => {
    // juro: nacional até 1998, BCE depois (zona euro)
    let rate = toQ(P[c]);
    if (EURO.has(c)) { const xm = toQ(P.XM); Object.keys(xm).forEach((q) => { if (q >= '1999-Q1') rate[q] = xm[q]; }); }
    h.countries[c] = { real: R[c] || {}, nom: N[c] || {}, rate, cpi: toQ(I[c]), credit: T[c] || {}, creditXdc: c === 'PT' ? TX.PT || {} : {}, dsr: D[c] || {} };
  });
  return h;
}

/* Características de um país num trimestre. */
function features(cs, q) {
  const g = (o, k) => (o && o[k] != null ? o[k] : null);
  const rate = g(cs.rate, q), cpi = g(cs.cpi, q), rate8 = g(cs.rate, qAdd(q, -8));
  const hr = g(cs.real, q), hr4 = g(cs.real, qAdd(q, -4)), hr12 = g(cs.real, qAdd(q, -12));
  const cr = g(cs.credit, q), cr4 = g(cs.credit, qAdd(q, -4));
  if (rate == null || cpi == null || hr == null || hr4 == null) return null;
  return {
    q, rate, cpi, dRate2y: rate8 == null ? null : rate - rate8, realRate: rate - cpi,
    hpReal: (hr / hr4 - 1) * 100, hpReal3y: hr12 ? (hr / hr12 - 1) * 100 : null,
    creditGdp: cr, dCredit: cr != null && cr4 != null ? cr - cr4 : null,
    burden: cr != null ? ((rate + 1.5) * cr) / 100 : null, // juros das famílias ≈ (taxa + spread) × dívida, em % do PIB
  };
}
function outcome(cs, q, n) {
  const a = cs.real[q], b = cs.real[qAdd(q, n)], an = cs.nom[q], bn = cs.nom[qAdd(q, n)];
  return { real: a && b ? r1((b / a - 1) * 100) : null, nom: an && bn ? r1((bn / an - 1) * 100) : null };
}

const SCALE = { cpi: 3, rate: 3, dRate2y: 2, realRate: 3, hpReal: 6, hpReal3y: 15, burden: 1 };
function distance(a, b) {
  let s = 0, n = 0;
  Object.entries(SCALE).forEach(([k, sc]) => { if (a[k] != null && b[k] != null) { s += ((a[k] - b[k]) / sc) ** 2; n++; } });
  return n >= 4 ? Math.sqrt(s / n) : null;
}
const simPct = (d) => (d == null ? null : Math.round(100 * Math.exp(-(d * d) / 2)));

const EPISODES = [
  { id: '1974', name: '1973–75 · Choque do petróleo', q: '1974-Q2', countries: ['US', 'GB', 'ES', 'FR', 'IT', 'DE', 'DK', 'SE'], story: 'Petróleo quadruplica, inflação de dois dígitos, juros a subir. Os preços das casas sobem em nominal mas caem em termos reais; o crédito fica caro e escasso.' },
  { id: '1980', name: '1979–82 · Juros altos e 2.º choque do petróleo', q: '1980-Q2', countries: ['US', 'GB', 'ES', 'FR', 'IT', 'DE', 'DK', 'SE', 'IE', 'NL'], story: 'Volcker leva os juros acima de 15%, recessão em 1980–82. Em Portugal, juro de referência de 18% e inflação de 21% (FMI em 1983). Quem dependia de crédito parou; comprava quem tinha dinheiro.' },
  { id: '1990', name: '1989–92 · Juros altos e crise do SME', q: '1990-Q2', countries: ['GB', 'SE', 'ES', 'FR', 'IT', 'US', 'DK', 'NO', 'PT'], story: 'Juros altos para defender as moedas; bolhas imobiliárias no Reino Unido e na Escandinávia rebentam. Preços reais caem vários anos seguidos.' },
  { id: '2007', name: '2006–08 · BCE a subir antes da crise financeira', q: '2007-Q2', countries: ['PT', 'ES', 'IE', 'US', 'GB', 'FR', 'IT', 'DK'], story: 'Euribor acima de 4,5% depois de anos de crédito fácil. O crédito trava e, com a crise de 2008, os preços caem forte em Espanha, Irlanda e EUA.' },
  { id: '2011', name: '2010–13 · Crise da dívida (troika)', q: '2011-Q2', countries: ['PT', 'ES', 'IE', 'IT'], story: 'Bancos sem liquidez cortam o crédito à habitação; austeridade e desemprego. Em Portugal os preços reais caem até 2013 e quem comprou a pronto (muitos estrangeiros, vistos gold) apanhou o fundo.' },
  { id: '2022', name: '2022–23 · Choque de juros pós-COVID', q: '2022-Q4', countries: ['PT', 'ES', 'US', 'GB', 'FR', 'DE', 'IT', 'IE', 'NL', 'SE', 'DK', 'CA', 'AU'], story: 'Inflação de 8–10% e a subida de juros mais rápida em décadas. Alemanha, Suécia e Canadá corrigem; Portugal e Espanha aguentam graças a compradores estrangeiros e falta de oferta.' },
];

/* Pressão sobre o crédito em Portugal. */
function pressure({ hist, ine, euribor, bis }) {
  const pt = hist.countries.PT, qs = Object.keys(pt.real).sort(), lastQ = qs[qs.length - 1];
  const fNow = features(pt, lastQ);
  const cpiQ = Object.keys(pt.cpi).sort(), cpiNow = pt.cpi[cpiQ[cpiQ.length - 1]], cpi4 = pt.cpi[cpiQ[cpiQ.length - 5]];
  const crQ = Object.keys(pt.creditXdc).sort(), crL = crQ[crQ.length - 1];
  const crYoy = crL && pt.creditXdc[qAdd(crL, -4)] ? (pt.creditXdc[crL] / pt.creditXdc[qAdd(crL, -4)] - 1) * 100 : null;
  const crYoyPrev = crL && pt.creditXdc[qAdd(crL, -4)] && pt.creditXdc[qAdd(crL, -8)] ? (pt.creditXdc[qAdd(crL, -4)] / pt.creditXdc[qAdd(crL, -8)] - 1) * 100 : null;
  const dQ = Object.keys(pt.dsr).sort(), dsrNow = dQ.length ? pt.dsr[dQ[dQ.length - 1]] : null, dsr4 = dQ.length > 4 ? pt.dsr[dQ[dQ.length - 5]] : null;
  const dsrMed = dQ.length ? dQ.map((k) => pt.dsr[k]).sort((a, b) => a - b)[Math.floor(dQ.length / 2)] : null;
  // INE: avaliações bancárias (≈ pedidos de crédito) e vendas, a nível nacional
  const A = ine && ine.appraisals && ine.appraisals.PORTUGAL, S = ine && ine.sales && ine.sales.PORTUGAL;
  const sum12 = (ser, k) => { if (!ser) return null; const [y, m] = k.split('-').map(Number); let s = 0, n = 0; for (let i = 0; i < 4; i++) { let mm = m - 3 * i, yy = y; while (mm <= 0) { mm += 12; yy--; } const v = ser.p[`${yy}-${String(mm).padStart(2, '0')}`]; if (v && v.total != null) { s += v.total; n++; } } return n === 4 ? s : null; };
  let apYoy = null, apPeriod = null, ratioNow = null, ratioPrev = null, salesYoy = null;
  if (A) {
    const ks = Object.keys(A.p).filter((k) => A.p[k].total != null).sort(); apPeriod = ks[ks.length - 1];
    const [y, m] = apPeriod.split('-'); const now = sum12(A, apPeriod), prev = sum12(A, `${+y - 1}-${m}`);
    if (now && prev) apYoy = (now / prev - 1) * 100;
  }
  if (S && A) {
    const ks = Object.keys(S.p).filter((k) => S.p[k].total != null).sort(), k = ks[ks.length - 1], [y, m] = k.split('-'), kp = `${+y - 1}-${m}`;
    const s0 = S.p[k].total, s1 = S.p[kp] && S.p[kp].total, a0 = sum12(A, k), a1 = sum12(A, kp);
    if (s0 && a0) ratioNow = a0 / s0; if (s1 && a1) ratioPrev = a1 / s1;
    if (s1) salesYoy = (s0 / s1 - 1) * 100;
  }
  const eur = euribor && euribor.value, eurChg = euribor && euribor.chg12m;
  const ptC = bis && bis.countries ? bis.countries.find((c) => c.code === 'PT') : null;
  const mortgage = eur != null ? eur + 1.0 : null; // taxa típica: Euribor 12M + spread ~1%
  const payment = (rate, years = 30) => { const i = rate / 100 / 12, n = years * 12; return i ? (i / (1 - (1 + i) ** -n)) : 1 / n; };
  const pay100k = mortgage != null ? payment(mortgage) * 100000 : null;
  const pay100k2y = euribor && euribor.series && euribor.series.length ? null : null;

  // Cada sinal: valor, leitura e pressão 0–100 (100 = empurra para cash)
  const sig = [];
  const add = (id, label, value, unit, p, note, weight) => sig.push({ id, label, value: r1(value), unit, pressure: p == null ? null : Math.round(clamp(p, 0, 100)), note, weight });
  if (eur != null) add('euribor', 'Euribor 12 meses', eur, '%', 50 + (eur - 2.5) * 14 + (eurChg || 0) * 18, `${eurChg >= 0 ? '+' : ''}${r1(eurChg)} p.p. em 12 meses. Prestação de 100 mil € a 30 anos ≈ ${Math.round(pay100k)} €/mês.`, 20);
  if (cpiNow != null) add('inflacao', 'Custo de vida (inflação)', cpiNow, '%', 50 + (cpiNow - 2) * 12 + (cpiNow - (cpi4 || cpiNow)) * 8, `Há um ano: ${r1(cpi4)}%. Inflação acima dos salários tira capacidade de pagar a prestação.`, 15);
  if (crYoy != null) add('credito', 'Crédito às famílias (stock)', crYoy, '% a/a', 50 - (crYoy - 3) * 9 - ((crYoy - (crYoyPrev ?? crYoy)) * 6), `Há um ano: ${r1(crYoyPrev)}%. Se o crédito abranda, a procura com crédito abranda a seguir.`, 15);
  if (apYoy != null) add('avaliacoes', 'Avaliações bancárias (pedidos de crédito)', apYoy, '% a/a', 50 - apYoy * 2.5, `12 meses até ${apPeriod}. É o primeiro sinal: quem pede avaliação vai pedir crédito.`, 20);
  if (ratioNow != null && ratioPrev != null) add('pronto', 'Compras com crédito vs. a pronto', (ratioNow / ratioPrev - 1) * 100, '% a/a', 50 - (ratioNow / ratioPrev - 1) * 100 * 3, 'Variação do rácio avaliações ÷ vendas. Negativo = mais compras a pronto.', 10);
  if (dsrNow != null) add('esforco', 'Esforço com dívidas (% do rendimento)', dsrNow, '%', 50 + (dsrNow - (dsrMed || dsrNow)) * 12 + (dsrNow - (dsr4 || dsrNow)) * 25, `BIS: juros + capital ÷ rendimento das famílias. Mediana desde 1999: ${r1(dsrMed)}%.`, 10);
  if (fNow) add('precos', 'Preços reais (acima da inflação)', fNow.hpReal, '% a/a', 50 + (fNow.hpReal - 3) * 2.5, `3 anos: ${fNow.hpReal3y == null ? '—' : (fNow.hpReal3y > 0 ? '+' : '') + r1(fNow.hpReal3y) + '%'}. Preços a fugir dos salários deixam o comprador com crédito para trás.`, 10);
  if (salesYoy != null) add('vendas', 'Número de vendas', salesYoy, '% a/a', 50 - salesYoy * 2.5, 'Preços a subir com menos vendas = mercado sustentado por quem tem dinheiro.', 10);

  let tot = 0, w = 0; sig.forEach((s) => { if (s.pressure != null) { tot += s.pressure * s.weight; w += s.weight; } });
  const index = w ? Math.round(tot / w) : null;
  // Direção: os mesmos sinais com os valores de há 12 meses (onde existe histórico)
  const prevParts = [];
  if (eur != null && eurChg != null) prevParts.push([50 + (eur - eurChg - 2.5) * 14, 20]);
  if (cpi4 != null) prevParts.push([50 + (cpi4 - 2) * 12, 15]);
  if (crYoyPrev != null) prevParts.push([50 - (crYoyPrev - 3) * 9, 15]);
  const prevIdx = prevParts.length ? Math.round(prevParts.reduce((a, [v, ww]) => a + clamp(v, 0, 100) * ww, 0) / prevParts.reduce((a, [, ww]) => a + ww, 0)) : null;
  const nowSame = prevParts.length ? Math.round(sig.filter((s) => ['euribor', 'inflacao', 'credito'].includes(s.id)).reduce((a, s) => a + s.pressure * s.weight, 0) / sig.filter((s) => ['euribor', 'inflacao', 'credito'].includes(s.id)).reduce((a, s) => a + s.weight, 0)) : null;
  const direction = prevIdx != null && nowSame != null ? nowSame - prevIdx : 0;

  let regime;
  if (index >= 60) regime = { key: 'cash', title: 'Época de CASH', short: 'Hora de fugir do crédito', color: '#2e9e5b' };
  else if (index >= 45) regime = direction >= 0 ? { key: 'transicao-cash', title: 'A caminho do CASH', short: 'O crédito está a perder força', color: '#e0a526' } : { key: 'transicao-credito', title: 'A caminho do CRÉDITO', short: 'O crédito está a voltar', color: '#e0a526' };
  else regime = { key: 'credito', title: 'Época de CRÉDITO', short: 'Hora de vender para quem compra com crédito', color: '#3a6fd8' };

  return { index, direction, regime, signals: sig, now: fNow, extra: { cpiNow, crYoy, dsrNow, apYoy, eur, mortgage, pay100k: pay100k && Math.round(pay100k), salesYoy: r1(salesYoy), lastQ, creditGdp: fNow && fNow.creditGdp, burden: fNow && r1(fNow.burden) } };
}

function analogs(hist, cur) {
  // Episódios conhecidos
  const eps = EPISODES.map((e) => {
    const per = e.countries.map((c) => {
      const cs = hist.countries[c]; const f = cs && features(cs, e.q);
      if (!f) return null;
      return { code: c, name: NAMES[c], f, d: distance(cur, f), o4: outcome(cs, e.q, 4), o8: outcome(cs, e.q, 8), o12: outcome(cs, e.q, 12) };
    }).filter(Boolean);
    if (!per.length) return null;
    const avg = (fn) => { const v = per.map(fn).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const med = (fn) => { const v = per.map(fn).filter((x) => x != null).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
    const fAvg = Object.fromEntries(Object.keys(SCALE).concat(['creditGdp']).map((k) => [k, r1(avg((p) => p.f[k]))]));
    const best = per.filter((p) => p.d != null).sort((a, b) => a.d - b.d)[0];
    const d = distance(cur, fAvg);
    // Coincidências e diferenças, característica a característica
    const LBL = { cpi: 'Inflação', rate: 'Juro do banco central', dRate2y: 'Subida dos juros em 2 anos', realRate: 'Juro real', hpReal: 'Preços reais (1 ano)', hpReal3y: 'Preços reais (3 anos)', burden: 'Peso dos juros (% PIB)' };
    const compare = Object.keys(LBL).filter((k) => cur[k] != null && fAvg[k] != null).map((k) => ({ k, label: LBL[k], now: r1(cur[k]), then: fAvg[k], same: Math.abs(cur[k] - fAvg[k]) <= SCALE[k] }));
    return {
      id: e.id, name: e.name, q: e.q, story: e.story, similarity: simPct(d), compare,
      bestMatch: best ? { name: best.name, similarity: simPct(best.d) } : null,
      outcome: { real12: r1(med((p) => p.o4.real)), real24: r1(med((p) => p.o8.real)), real36: r1(med((p) => p.o12.real)), nom24: r1(med((p) => p.o8.nom)), fellShare: Math.round(100 * per.filter((p) => p.o8.real != null && p.o8.real < -3).length / Math.max(1, per.filter((p) => p.o8.real != null).length)) },
      countries: per.map((p) => ({ name: p.name, real24: p.o8.real, nom24: p.o8.nom, similarity: simPct(p.d), pt: p.code === 'PT' })),
      pt: per.find((p) => p.code === 'PT') ? { real24: per.find((p) => p.code === 'PT').o8.real, nom24: per.find((p) => p.code === 'PT').o8.nom } : null,
    };
  }).filter(Boolean).sort((a, b) => (b.similarity || 0) - (a.similarity || 0));

  // Os casos históricos mais parecidos (todos os países, 1970–2023, com 2 anos de futuro conhecido)
  const pool = [];
  Object.entries(hist.countries).forEach(([c, cs]) => {
    Object.keys(cs.real).sort().forEach((q) => {
      if (q < '1971-Q1' || q > '2024-Q2') return;
      const f = features(cs, q); if (!f) return;
      const d = distance(cur, f); if (d == null) return;
      const o4 = outcome(cs, q, 4), o8 = outcome(cs, q, 8), o20 = outcome(cs, q, 20);
      if (o4.real == null) return;
      pool.push({ c, q, d, o4: o4.real, o8: o8.real, o20: o20.real, n4: o4.nom });
    });
  });
  pool.sort((a, b) => a.d - b.d);
  // Um caso por país e por ano, para não contar 4 trimestres seguidos do mesmo episódio
  const seen = new Set(), near = [];
  for (const p of pool) { const k = p.c + p.q.slice(0, 4); if (seen.has(k)) continue; seen.add(k); near.push(p); if (near.length >= 30) break; }
  const W = near.map((p) => Math.exp(-(p.d * p.d) / 2));
  const wsum = W.reduce((a, b) => a + b, 0) || 1;
  // Probabilidade = 70% casos parecidos + 30% base histórica (todos os casos), para não confiar demais em poucos episódios
  const base = (fn) => pool.filter(fn).length / Math.max(1, pool.length);
  const prob = (fn) => Math.round(100 * (0.7 * near.reduce((a, p, i) => a + (fn(p) ? W[i] : 0), 0) / wsum + 0.3 * base(fn)));
  const v20 = near.map((p) => p.o20).filter((x) => x != null).sort((a, b) => a - b);
  const vals = near.map((p) => p.o4).sort((a, b) => a - b);
  const v8 = near.map((p) => p.o8).filter((x) => x != null).sort((a, b) => a - b);
  return {
    episodes: eps,
    neighbours: {
      n: near.length,
      list: near.slice(0, 12).map((p) => ({ name: NAMES[p.c], q: p.q, similarity: simPct(p.d), real12: p.o4, real24: p.o8, real60: p.o20, nom12: p.n4 })),
      median60: v20.length ? r1(v20[Math.floor(v20.length / 2)]) : null, fell60: v20.length ? Math.round(100 * v20.filter((x) => x < -10).length / v20.length) : null,
      p12: { realUp: prob((p) => p.o4 > 3), realFlat: prob((p) => p.o4 >= -3 && p.o4 <= 3), realDown: prob((p) => p.o4 < -3), nomDown: prob((p) => p.n4 != null && p.n4 < -3) },
      median12: vals.length ? r1(vals[Math.floor(vals.length / 2)]) : null, p25_12: vals.length ? r1(vals[Math.floor(vals.length * 0.25)]) : null, p75_12: vals.length ? r1(vals[Math.floor(vals.length * 0.75)]) : null,
      median24: v8.length ? r1(v8[Math.floor(v8.length / 2)]) : null,
    },
  };
}

/* Portugal 1980 vs. hoje: peso dos juros na economia (a tese "3,75% hoje pesa como 20% em 1980"). */
function thenVsNow(hist, cur) {
  const pt = hist.countries.PT;
  const q = '1980-Q4', rate = pt.rate[q], cpi = pt.cpi[q], cr = pt.credit[q] ?? pt.credit['1979-Q4'];
  if (rate == null || cr == null) return null;
  return {
    then: { q, rate: r1(rate), cpi: r1(cpi), realRate: r1(rate - cpi), creditGdp: r1(cr), burden: r1(((rate + 1.5) * cr) / 100) },
    now: { rate: r1(cur.rate), cpi: r1(cur.cpi), realRate: r1(cur.realRate), creditGdp: r1(cur.creditGdp), burden: r1(cur.burden) },
  };
}

function analyse({ hist, ine, euribor, bis, narrative }) {
  if (!hist) return null;
  const pr = pressure({ hist, ine, euribor, bis });
  const cur = Object.assign({}, pr.now);
  // Para comparar com o passado usa sempre o juro do banco central (BCE hoje), como nas épocas antigas
  if (pr.extra.cpiNow != null) cur.cpi = pr.extra.cpiNow;
  const rq = Object.keys(hist.countries.PT.rate).sort(); if (rq.length) cur.rate = hist.countries.PT.rate[rq[rq.length - 1]];
  cur.realRate = cur.rate - cur.cpi;
  if (cur.creditGdp != null) cur.burden = ((cur.rate + 1.5) * cur.creditGdp) / 100;
  const an = analogs(hist, cur);
  const tvn = thenVsNow(hist, cur);
  // Probabilidades a 12 meses da época: base no índice + direção + inclinação da narrativa (tese de recessão, etc.)
  const tilt = ((narrative && narrative.national) || []).reduce((a, n) => a + (n.tilt || 0), 0) / 100;
  const shift = (narrative && narrative.regimeShift) || 0; // cenário global ponderado (pontos do índice)
  const x = (pr.index + shift - 55) / 10 + pr.direction / 30 - tilt * 2;
  const pCash = Math.round(100 / (1 + Math.exp(-x)));
  const pCredit = Math.round(100 / (1 + Math.exp(x + 1.2)));
  const regimeProb = { cash: pCash, credit: Math.min(pCredit, 100 - pCash), mixed: 100 - pCash - Math.min(pCredit, 100 - pCash) };
  return { fetchedAt: hist.fetchedAt, ...pr, scenarioShift: r1(shift), current: Object.fromEntries(Object.entries(cur).map(([k, v]) => [k, typeof v === 'number' ? r1(v) : v])), regimeProb, analogs: an, thenVsNow: tvn };
}

module.exports = { fetchHistory, analyse };
