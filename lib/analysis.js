'use strict';
/* Análise por concelho: preço, momentum, estrangeiros, cash vs. crédito, desconto anúncio/escritura,
 * buzz, score 0–100 e probabilidades a 12 meses; margem de reabilitação.
 * Tudo o que é estimativa está marcado como tal no resultado. */
const { norm } = require('./ine');

const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const r0 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/* Valor no período k e no mesmo período do ano anterior. */
function latest(series, field) {
  if (!series) return null;
  const keys = Object.keys(series.p).filter((k) => series.p[k][field] != null).sort();
  if (!keys.length) return null;
  const k = keys[keys.length - 1], [y, m] = k.split('-');
  const prevK = `${+y - 1}-${m}`;
  const v = series.p[k][field], pv = series.p[prevK] ? series.p[prevK][field] : null;
  return { period: k, value: v, prev: pv, yoy: pv ? ((v / pv) - 1) * 100 : null, history: keys.slice(-12).map((x) => [x, series.p[x][field]]) };
}

/* Efeito de composição ("desconto" à leitura do preço mediano).
 * O preço mediano mede o que se vendeu, não o valor das mesmas casas. Se as vendas caem e o mediano sobe,
 * o mais provável é que tenha saído do mercado o comprador de entrada (crédito) e que se esteja a vender
 * sobretudo no segmento médio-alto: parte da subida é mudança de mix, não valorização.
 * Estimativa: metade pela heurística (queda de vendas × 0,4, até 60% da subida) e metade pelo desvio face à
 * avaliação bancária (mede casas parecidas com mais estabilidade), quando existe. */
function mixEffect(priceYoy, salesYoy, appraisalYoy, sales12m) {
  if (priceYoy == null || salesYoy == null) return null;
  const w = Math.min(1, (sales12m || 0) / 150); // poucas vendas = muito ruído, desconto mais leve
  let seg, label, eff = 0, text;
  if (salesYoy <= -2 && priceYoy > 0) {
    const h = Math.min(priceYoy * 0.6, -salesYoy * 0.4);
    const g = appraisalYoy != null ? Math.max(0, priceYoy - appraisalYoy) : null;
    eff = Math.min(priceYoy * 0.7, g != null ? 0.5 * h + 0.5 * g : h) * w;
    seg = 'medio-alto'; label = 'Distorção: preço ↑, vendas ↓';
    text = 'Distorção de mercado: o preço sobe mas as vendas caem. As compras estão a acontecer no mercado de cima (médio-alto, quem paga a pronto); o comprador de entrada a crédito saiu. Parte da subida é mudança no tipo de casa vendida, não valorização.';
  } else if (salesYoy >= 2 && priceYoy < 0) {
    eff = -Math.min(-priceYoy * 0.6, salesYoy * 0.3) * w;
    seg = 'entrada'; label = 'Entra o segmento de entrada';
    text = 'Mais vendas e preço mediano a descer: entram casas mais baratas (compradores a crédito, primeira casa); a queda real de valor é menor do que parece.';
  } else if (salesYoy > 0 && priceYoy > 0) {
    seg = 'procura-larga'; label = 'Procura larga';
    text = 'Vendas e preços a subir juntos: procura em todos os segmentos, subida sólida.';
  } else if (salesYoy < 0 && priceYoy <= 0) {
    seg = 'arrefecer'; label = 'A arrefecer';
    text = 'Vendas e preços a descer: procura a sair do mercado.';
  } else { seg = 'estavel'; label = 'Estável'; text = 'Vendas quase iguais: o preço mediano é uma boa leitura.'; }
  return { segment: seg, label, effect: r1(eff), adjYoy: r1(priceYoy - eff), appraisalYoy: r1(appraisalYoy), text };
}


/* O que aconteceu depois das distorções (vendas ↓ ≥5% e preço ↑ >3% a/a), nos dados do INE por concelho desde 2019.
 * Compara a variação do preço nos 12 meses seguintes com os outros casos. */
function distortionHistory(P, S) {
  const ad = (k, n) => { const [y, m] = k.split('-').map(Number); const t = y * 12 + m - 1 + 3 * n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
  const ser = (D) => (D && D.p ? Object.fromEntries(Object.entries(D.p).filter(([, v]) => v.total).map(([k, v]) => [k, v.total])) : {});
  const g = { dist: [], up: [], other: [] };
  Object.keys(P).forEach((key) => {
    if (key === 'PORTUGAL' || !S[key]) return;
    const p = ser(P[key]), s = ser(S[key]);
    Object.keys(p).forEach((k) => {
      const k4 = ad(k, -4), kf = ad(k, 4);
      if (!(k4 in p && k in s && k4 in s && kf in p) || s[k] < 300) return;
      const py = (p[k] / p[k4] - 1) * 100, sy = (s[k] / s[k4] - 1) * 100, fy = (p[kf] / p[k] - 1) * 100;
      (sy <= -5 && py > 3 ? g.dist : sy > 0 && py > 0 ? g.up : g.other).push({ py, fy });
    });
  });
  const med = (a) => { if (!a.length) return null; const b = a.slice().sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
  const sum = (a) => a.length ? { n: a.length, nowMed: r1(med(a.map((x) => x.py))), nextMed: r1(med(a.map((x) => x.fy))), pFall: r1(100 * a.filter((x) => x.fy < 0).length / a.length), pDecel: r1(100 * a.filter((x) => x.fy < x.py).length / a.length) } : null;
  const np = ser(P.PORTUGAL), ns = ser(S.PORTUGAL);
  const national = Object.keys(np).sort().map((k) => { const k4 = ad(k, -4); return k4 in np && k in ns && k4 in ns ? { q: k, price: r1((np[k] / np[k4] - 1) * 100), sales: r1((ns[k] / ns[k4] - 1) * 100) } : null; }).filter(Boolean);
  return { distortion: sum(g.dist), bothUp: sum(g.up), other: sum(g.other), national, from: Object.keys(np).sort()[0] };
}

/* Soma de avaliações bancárias dos 12 meses até ao período k (a série é "últimos 3 meses", mensal). */
function appraisals12m(series, k) {
  if (!series) return null;
  const [y, m] = k.split('-').map(Number);
  let sum = 0, n = 0;
  for (let i = 0; i < 4; i++) {
    let mm = m - 3 * i, yy = y; while (mm <= 0) { mm += 12; yy--; }
    const key = `${yy}-${String(mm).padStart(2, '0')}`;
    const v = series.p[key] && series.p[key].total;
    if (v != null) { sum += v; n++; }
  }
  if (!n) { // sem histórico: usa o último trimestre × 4
    const l = latest(series, 'total');
    return l ? { value: l.value * 4, approx: true } : null;
  }
  return { value: sum * (4 / n), approx: n < 4 };
}

function pctRank(values) {
  const v = values.filter((x) => x != null).sort((a, b) => a - b);
  return (x) => {
    if (x == null || !v.length) return null;
    let lo = 0; while (lo < v.length && v[lo] < x) lo++;
    return (lo / Math.max(1, v.length - 1)) * 100;
  };
}

function classifyFunding(cashShare, thr) {
  if (cashShare == null) return null;
  if (cashShare >= thr.cash) return 'cash';
  if (cashShare <= 1 - thr.credit) return 'credito';
  return 'misto';
}

function analyse({ municipalities, ine, casafari, buzz, narrative, macro, settings }) {
  const thr = { cash: (settings.cashThreshold || 60) / 100, credit: (settings.creditThreshold || 60) / 100 };
  const W = Object.assign({ price: 30, sales: 20, foreign: 30, buzz: 20 }, settings.weights || {});
  const P = ine.price || {}, S = ine.sales || {}, A = ine.appraisals || {}, AV = ine.appraisalValue || {};
  const nat = P[norm('Portugal')];
  const natPrice = latest(nat, 'total');
  // Calibração cash/crédito: avaliações bancárias sobrestimam compras com crédito (refinanciamentos, várias avaliações
  // por negócio, pedidos recusados). Ajusta-se a escala para que o rácio nacional bata certo com a referência
  // (por omissão 60% das compras com crédito: ~109 mil contratos de crédito à habitação própria em 2025 (BdP) para ~165 mil vendas (INE)).
  const natSales = latest(S[norm('Portugal')], 'total');
  const natAp = natSales ? appraisals12m(A[norm('Portugal')], natSales.period) : null;
  const natRaw = natAp && natSales && natSales.value ? natAp.value / natSales.value : null;
  const refCredit = (settings.nationalCreditShare || 60) / 100;
  const calib = natRaw ? refCredit / natRaw : 1;

  const rows = municipalities.map((m) => {
    const key = norm(m.name) + (m.island ? ' ' + m.island : '');
    const p = P[key], s = S[key];
    const price = latest(p, 'total'), pNat = latest(p, 'national'), pFor = latest(p, 'foreign'), pUE = latest(p, 'ue'), pEx = latest(p, 'extra');
    const sales = latest(s, 'total');
    // NUTS III de recurso para avaliações (se o INE só publicar a esse nível)
    let ap = A[key] ? appraisals12m(A[key], (sales && sales.period) || '2100-12') : null, apLevel = 'concelho';
    if (!ap && m.nuts3) {
      const nk = norm(m.nuts3), ns = S[nk] && latest(S[nk], 'total');
      const nap = A[nk] && appraisals12m(A[nk], (ns && ns.period) || '2100-12');
      if (nap && ns && ns.value) { ap = { value: (nap.value / ns.value) * (sales ? sales.value : 0), approx: true }; apLevel = 'sub-região'; }
    }
    let creditShare = null;
    if (ap && sales && sales.value > 0) creditShare = clamp((ap.value / sales.value) * calib, 0, 1);
    const cashShare = creditShare == null ? null : 1 - creditShare;
    const cf = casafari[key] || null;
    let discount = null;
    if (cf && cf.askingPsqm && price && price.value) discount = (1 - price.value / cf.askingPsqm) * 100;
    const bz = buzz[key] || null;
    const foreignPremium = pFor && pNat && pNat.value ? ((pFor.value / pNat.value) - 1) * 100 : null;
    const av = latest(AV[key], 'total');
    const mix = mixEffect(price && price.yoy, sales && sales.yoy, av && av.yoy, sales && sales.value);
    return {
      key, name: m.name, district: m.district, nuts3: m.nuts3, dico: m.dico,
      period: price ? price.period : null,
      priceM2: r0(price && price.value), priceYoy: r1(price && price.yoy), priceHistory: price ? price.history : [],
      priceNational: r0(pNat && pNat.value), priceForeign: r0(pFor && pFor.value), foreignPremium: r1(foreignPremium),
      foreignPriceYoy: r1(pFor && pFor.yoy), priceUE: r0(pUE && pUE.value), priceExtra: r0(pEx && pEx.value),
      sales12m: r0(sales && sales.value), salesYoy: r1(sales && sales.yoy), salesHistory: sales ? sales.history : [],
      appraisals12m: r0(ap && ap.value), appraisalLevel: ap ? apLevel : null, appraisalApprox: !!(ap && ap.approx),
      appraisalM2: r0(av && av.value), appraisalYoy: r1(av && av.yoy), mix, adjPriceYoy: mix ? mix.adjYoy : r1(price && price.yoy),
      cashShare: r1(cashShare == null ? null : cashShare * 100), funding: classifyFunding(cashShare, thr),
      askingM2: cf ? r0(cf.askingPsqm) : null, discount: r1(discount), casafariWeek: cf ? cf.week : null,
      stock: cf ? cf.available : null, newListings: cf ? cf.newListings : null,
      buzz: bz ? bz.score : null, buzzNotes: bz ? bz.notes : null,
    };
  });

  // Sinais em percentis nacionais (0–100)
  const rk = {
    price: pctRank(rows.map((r) => r.adjPriceYoy)), sales: pctRank(rows.map((r) => r.salesYoy)),
    foreign: pctRank(rows.map((r) => (r.foreignPriceYoy != null ? r.foreignPriceYoy : r.foreignPremium))),
    buzz: pctRank(rows.map((r) => r.buzz)),
  };
  const ctx = macroTilt(macro, narrative);
  rows.forEach((r) => {
    const sig = {
      price: rk.price(r.adjPriceYoy), sales: rk.sales(r.salesYoy),
      foreign: rk.foreign(r.foreignPriceYoy != null ? r.foreignPriceYoy : r.foreignPremium), buzz: rk.buzz(r.buzz),
    };
    let tot = 0, wsum = 0;
    Object.entries(sig).forEach(([k, v]) => { if (v != null && W[k]) { tot += v * W[k]; wsum += W[k]; } });
    r.signals = Object.fromEntries(Object.entries(sig).map(([k, v]) => [k, r0(v)]));
    r.coverage = wsum / (W.price + W.sales + W.foreign + W.buzz);
    // Fiabilidade: concelhos com poucas vendas têm variações muito ruidosas; o score é puxado para 50.
    r.reliability = r1(Math.min(1, (r.sales12m || 0) / 300) * (0.5 + 0.5 * r.coverage));
    r.score = wsum ? r0(50 + (tot / wsum - 50) * r.reliability) : null;
    const local = (narrative.regions && (narrative.regions[r.key] || narrative.regions[norm(r.nuts3 || '')] || narrative.regions[norm(r.district || '')])) || 0; // em p.p.
    r.prob = probabilities(r.score, ctx.tilt + local / 100, r.reliability, r.adjPriceYoy, r.salesYoy);
    r.narrativeTilt = r1((ctx.tilt + local / 100) * 100);
  });
  const natAv = latest(AV[norm('Portugal')], 'total');
  const natMix = natPrice && natSales ? mixEffect(natPrice.yoy, natSales.yoy, natAv && natAv.yoy, natSales.value) : null;
  rows.sort((a, b) => (b.score || -1) - (a.score || -1));
  return { municipalities: rows, national: natPrice ? { priceM2: r0(natPrice.value), priceYoy: r1(natPrice.yoy), period: natPrice.period, sales12m: natSales ? r0(natSales.value) : null, salesYoy: natSales ? r1(natSales.yoy) : null, mix: natMix, distHist: (() => { try { return distortionHistory(P, S); } catch (e) { return null; } })(), appraisalRatioRaw: r1(natRaw && natRaw * 100), creditShareRef: refCredit * 100 } : null, context: ctx };
}

/* Inclinação de probabilidade: juros (BCE), inflação e narrativa (legislação, geopolítica, câmbio). */
function macroTilt(macro, narrative) {
  const notes = [];
  let tilt = 0;
  const pt = macro && macro.countries ? macro.countries.find((c) => c.code === 'PT') : null;
  if (pt && pt.policyRate != null && pt.policyRate12mAgo != null) {
    const d = pt.policyRate - pt.policyRate12mAgo;
    const t = clamp(-d * 0.04, -0.06, 0.06); tilt += t;
    notes.push(`Juro BCE ${pt.policyRate}% (${d >= 0 ? '+' : ''}${r1(d)} p.p. em 12 meses): ${t >= 0 ? 'favorece' : 'pesa sobre'} a procura com crédito`);
  }
  if (macro && macro.euribor12m != null) notes.push(`Euribor 12M: ${macro.euribor12m}%`);
  (narrative.national || []).forEach((n) => { tilt += (n.tilt || 0) / 100; notes.push(`${n.title} (${n.tilt > 0 ? '+' : ''}${n.tilt} p.p.)`); });
  return { tilt: clamp(tilt, -0.15, 0.15), notes };
}

/* Probabilidades a 12 meses: sobe (> +3%), lateral (−3% a +3%), desce (< −3%). Modelo heurístico:
 * 1) a tendência absoluta do preço e das vendas (os preços da habitação têm muita inércia);
 * 2) o score relativo do concelho face ao resto do país;
 * 3) a inclinação macro/narrativa (juros, legislação, geopolítica, a tua tese).
 * Com poucos dados (concelhos pequenos) o resultado aproxima-se da base. */
function probabilities(score, tilt, reliability, priceYoy, salesYoy) {
  if (score == null) return null;
  const s = (score - 50) / 50, tp = Math.tanh((priceYoy || 0) / 10), ts = Math.tanh((salesYoy || 0) / 15);
  const rel = clamp(reliability == null ? 1 : reliability, 0.2, 1);
  const baseUp = 0.45, baseDown = 0.2;
  let up = baseUp + (0.2 * tp + 0.06 * ts + 0.15 * s) * rel + tilt;
  let down = baseDown + (-0.12 * tp - 0.04 * ts - 0.1 * s) * rel - 0.7 * tilt;
  up = clamp(up, 0.05, 0.88); down = clamp(down, 0.03, 0.7);
  let flat = 1 - up - down; if (flat < 0.07) { const k = 0.93 / (up + down); up *= k; down *= k; flat = 0.07; }
  const U = Math.round(up * 100), F = Math.round(flat * 100);
  return { up: U, flat: F, down: 100 - U - F };
}

/* Margem de reabilitação por concelho: compra a preço de ruína, obra a custo/m² (real das Faturas se houver),
 * revenda ao preço mediano (ou ao preço de estrangeiros, se escolhido). */
function rehab(rows, settings, realCosts, fwdPct) {
  const R = Object.assign({ ruinPct: 35, extrasPct: 12, area: 120, tipo: 'profunda', saleBasis: 'total' }, settings.rehab || {});
  const costs = Object.assign({ ligeira: 450, media: 900, profunda: 1400 }, settings.rehabCosts || {});
  const real = realCosts && realCosts[R.tipo];
  const costM2 = real && real.costM2 ? real.costM2 : costs[R.tipo];
  return rows.filter((r) => r.priceM2).map((r) => {
    const salePsqm = R.saleBasis === 'foreign' && r.priceForeign ? r.priceForeign : r.priceM2;
    const buy = (r.priceM2 * R.ruinPct / 100) * R.area;
    const works = costM2 * R.area;
    const extras = (buy + works) * R.extrasPct / 100; // IMT/IS, escritura, projeto, licenças, juros
    const total = buy + works + extras, sale = salePsqm * R.area;
    const worksF = works * (1 + (fwdPct || 0) / 100), totalF = buy + worksF + (buy + worksF) * R.extrasPct / 100; // custo da obra daqui a 12 meses (cenário global)
    return { worksFwd: r0(worksF), marginFwdPct: r1(((sale - totalF) / totalF) * 100), key: r.key, name: r.name, district: r.district, priceM2: r.priceM2, salePsqm, buy: r0(buy), works: r0(works), extras: r0(extras), total: r0(total), sale: r0(sale), profit: r0(sale - total), marginPct: r1(((sale - total) / total) * 100), score: r.score, funding: r.funding };
  }).sort((a, b) => b.marginPct - a.marginPct).map((x) => Object.assign(x, { costM2, costSource: real && real.costM2 ? 'faturas' : 'referência', params: R }));
}

module.exports = { mixEffect, analyse, rehab, probabilities };
