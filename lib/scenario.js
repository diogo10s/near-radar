'use strict';
/* Cenário global: avalia os sinais a vigiar com dados ao vivo, ajusta as probabilidades dos 3 cenários
   e calcula o que entra nas contas da app (inclinação dos concelhos, época crédito/cash, países, materiais, orçamentos). */

const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const CAT_W = { estrutura: 45, acabamentos: 25, instalacoes: 20, energia: 10 }; // peso de cada categoria nos materiais de uma reabilitação
const CAT_NAME = { estrutura: 'Estrutura (madeira, tijolo, telha, betão, aço)', acabamentos: 'Acabamentos (caixilharia, tintas)', instalacoes: 'Instalações (cobre, cabos, plásticos)', energia: 'Energia e transporte (gasóleo, inertes)' };
const HZ = ['3m', '12m', '24m', '5y'];

function evaluate({ scenario, metrics, materials }) {
  if (!scenario || !Array.isArray(scenario.scenarios)) return null;
  // 1) Sinais a vigiar
  const triggers = (scenario.triggers || []).map((t) => {
    const v = metrics[t.metric];
    const fired = v == null ? null : t.op === '>' ? v > t.value : v < t.value;
    const dist = v == null ? null : r1(t.op === '>' ? ((v - t.value) / Math.abs(t.value)) * 100 : ((t.value - v) / Math.abs(t.value)) * 100);
    return Object.assign({}, t, { current: v == null ? null : r1(v), fired, distancePct: dist });
  });
  // 2) Probabilidades: base do ficheiro + deslocações dos sinais disparados (renormalizado a 100)
  const p = Object.fromEntries(scenario.scenarios.map((s) => [s.id, s.p]));
  triggers.filter((t) => t.fired).forEach((t) => Object.entries(t.shift || {}).forEach(([k, d]) => { if (k in p) p[k] += d; }));
  Object.keys(p).forEach((k) => { p[k] = Math.max(3, p[k]); });
  const tot = Object.values(p).reduce((a, b) => a + b, 0);
  const keys = Object.keys(p); let acc = 0;
  keys.forEach((k, i) => { p[k] = i === keys.length - 1 ? 100 - acc : Math.round((p[k] / tot) * 100); acc += p[k]; });
  const sc = scenario.scenarios.map((s) => Object.assign({}, s, { pBase: s.p, p: p[s.id] }));
  const w = (fn) => sc.reduce((a, s) => a + (s.p / 100) * (fn(s) || 0), 0);

  // 3) O que entra nas contas
  const tiltPt = r1(w((s) => s.tiltPt));
  const regimeShift = r1(w((s) => s.regimeShift));
  const countryTilts = {};
  sc.forEach((s) => Object.entries(s.countryTilts || {}).forEach(([c, v]) => { countryTilts[c] = (countryTilts[c] || 0) + (s.p / 100) * v; }));
  Object.keys(countryTilts).forEach((c) => { countryTilts[c] = r1(countryTilts[c]); });
  const horizons = Object.fromEntries(HZ.map((h) => [h, Object.fromEntries(['brent', 'euribor', 'inflPt', 'housePt', 'materials'].map((f) => [f, r1(w((s) => s.horizons && s.horizons[h] && s.horizons[h][f]))]))]));
  const byScenario = Object.fromEntries(HZ.map((h) => [h, sc.map((s) => Object.assign({ id: s.id, name: s.name, p: s.p }, s.horizons[h]))]));

  // 4) Materiais: média de hoje (Eurostat) por categoria + previsão do cenário, misturada com o momento atual
  const mats = (materials || []).filter((m) => m.yoy != null);
  const nowCat = {};
  Object.keys(CAT_W).forEach((c) => { const xs = mats.filter((m) => m.cat === c).map((m) => m.yoy); nowCat[c] = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; });
  const fcCat = (c, h) => w((s) => s.materials && s.materials[h] && s.materials[h][c]);
  const categories = Object.keys(CAT_W).map((c) => {
    const now = nowCat[c], s3 = fcCat(c, '3m'), s12 = fcCat(c, '12m');
    // metade cenário, metade momento atual (que historicamente abranda para ~metade num ano)
    const f3 = now == null ? s3 : 0.5 * s3 + 0.5 * now * 0.85;
    const f12 = now == null ? s12 : 0.6 * s12 + 0.4 * now * 0.5;
    return { id: c, name: CAT_NAME[c], weight: CAT_W[c], now: r1(now), f3: r1(f3), f12: r1(f12), trend: f12 > 6 ? 'sobe forte' : f12 > 2.5 ? 'sobe' : f12 < -1 ? 'desce' : 'estável' };
  });
  const matList = mats.map((m) => {
    const cat = categories.find((c) => c.id === m.cat);
    const f12 = 0.6 * fcCat(m.cat, '12m') + 0.4 * m.yoy * 0.5;
    return { nace: m.nace, name: m.name, cat: m.cat, yoy: r1(m.yoy), geo: m.geo, period: m.period, accel: m.accel, f12: r1(f12), buyNow: f12 > 5 || (m.accel != null && m.accel > 2 && m.yoy > 5), catTrend: cat && cat.trend };
  }).sort((a, b) => b.f12 - a.f12);

  // 5) Ajuste de orçamentos: materiais (pela variação acumulada até à obra) + mão de obra
  const B = Object.assign({ materialsShare: 45, labourShare: 55, labourYoy: 5 }, scenario.budget || {});
  const wavg = (key) => categories.reduce((a, c) => a + (c.weight / 100) * (c[key] == null ? 0 : c[key]), 0);
  const nowAll = wavg('now'), r3 = wavg('f3'), r12 = wavg('f12');
  const accrued = (h) => { const rate = h <= 3 ? (nowAll + r3) / 2 : h <= 6 ? (nowAll + r3 + r12) / 3 : (nowAll + r3 + 2 * r12) / 4; return (rate * h) / 12; };
  const budget = [3, 6, 12].map((h) => {
    const mat = accrued(h), lab = (B.labourYoy * h) / 12;
    return { months: h, materials: r1(mat), labour: r1(lab), total: r1((B.materialsShare / 100) * mat + (B.labourShare / 100) * lab) };
  });

  return {
    updated: scenario.updated, headline: scenario.headline, themes: scenario.themes, chains: scenario.chains,
    scenarios: sc, thesis: scenario.thesis, triggers, watch: scenario.watch || [], decisions: scenario.decisions || [], buyers: scenario.buyers || [],
    applied: { tiltPt, regimeShift, countryTilts, materials12: r1(r12), quote12: budget[2].total },
    horizons, byScenario, materials: { categories, list: matList, nowAll: r1(nowAll) }, budget, budgetParams: B, metrics,
  };
}

/* Alertas a partir dos sinais disparados. */
function alerts(ev) {
  if (!ev) return [];
  return ev.triggers.filter((t) => t.fired).map((t) => ({ level: t.level, scope: 'cenario', key: 'trg:' + t.id, title: `Sinal ativo: ${t.label} (agora ${t.current})`, detail: t.action }));
}

function digestText(ev) {
  if (!ev) return '';
  const fired = ev.triggers.filter((t) => t.fired);
  return [
    'CENÁRIO GLOBAL — ' + ev.headline,
    ...ev.scenarios.map((s) => `- ${s.name}: ${s.p}%${s.p !== s.pBase ? ` (era ${s.pBase}%)` : ''}`),
    `A 12 meses (ponderado): Brent ${ev.horizons['12m'].brent} $, Euribor ${ev.horizons['12m'].euribor}%, inflação PT ${ev.horizons['12m'].inflPt}%, casas PT ${ev.horizons['12m'].housePt > 0 ? '+' : ''}${ev.horizons['12m'].housePt}%, materiais +${ev.applied.materials12}%.`,
    `Orçamentos de obra: rever +${ev.budget[0].total}% (obra a 3 meses), +${ev.budget[1].total}% (6 meses), +${ev.budget[2].total}% (12 meses).`,
    fired.length ? 'Sinais ativos: ' + fired.map((t) => t.label).join('; ') : 'Nenhum sinal de choque ativo.',
  ].join('\n');
}

module.exports = { evaluate, alerts, digestText };
