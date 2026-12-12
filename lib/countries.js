'use strict';
/* Fichas dos países: junta BIS (preços, juros, inflação, câmbio), FMI (PIB, desemprego, previsões),
 * buzz e narrativa; calcula fase do ciclo, score 0–100 e probabilidades a 12 meses.
 * Modelo heurístico, não uma previsão garantida. */

const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const r0 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const th = Math.tanh;

function pctRank(values) {
  const v = values.filter((x) => x != null).sort((a, b) => a - b);
  return (x) => {
    if (x == null || !v.length) return null;
    let lo = 0; while (lo < v.length && v[lo] < x) lo++;
    return (lo / Math.max(1, v.length - 1)) * 100;
  };
}

/* Fase do ciclo a partir da variação anual e da aceleração. */
function phase(yoy, trend, qoq) {
  if (yoy == null) return null;
  if (yoy >= 0 && (trend == null || trend >= 0)) return { key: 'expansao', label: 'Subida a acelerar' };
  if (yoy >= 0 && qoq != null && qoq < 0) return { key: 'viragem', label: 'Subida a perder força (último trimestre negativo)' };
  if (yoy >= 0) return { key: 'abrandar', label: 'Subida a abrandar' };
  if (trend != null && trend > 0) return { key: 'recuperacao', label: 'Queda a atenuar' };
  return { key: 'contracao', label: 'Queda' };
}

function probabilities(c, tilt) {
  const tp = th((c.yoy || 0) / 8), tq = th(((c.qoq || 0) * 4) / 8), ta = th((c.trend || 0) / 4);
  const g = c.macro && c.macro.gdpNext != null ? th((c.macro.gdpNext - 1.5) / 2) : 0;
  const u = c.macro && c.macro.unempChg != null ? th(-c.macro.unempChg / 0.5) : 0;
  const rt = c.policyRate != null && c.policyRate12mAgo != null ? th(-(c.policyRate - c.policyRate12mAgo) / 1) : 0;
  let up = 0.4 + 0.2 * tp + 0.1 * tq + 0.04 * ta + 0.06 * g + 0.04 * u + 0.05 * rt + tilt;
  let down = 0.22 - 0.14 * tp - 0.08 * tq - 0.03 * ta - 0.05 * g - 0.03 * u - 0.04 * rt - 0.7 * tilt;
  up = clamp(up, 0.05, 0.88); down = clamp(down, 0.03, 0.75);
  let flat = 1 - up - down; if (flat < 0.07) { const k = 0.93 / (up + down); up *= k; down *= k; flat = 0.07; }
  const U = Math.round(up * 100), F = Math.round(flat * 100);
  return { up: U, flat: F, down: 100 - U - F };
}

function analyseCountries({ bis, imf, buzz, narrative, euribor }) {
  if (!bis) return null;
  const I = (imf && imf.countries) || {}, B = (buzz && buzz.countries) || {};
  const tilts = (narrative && narrative.countryTilts) || {}, notes = (narrative && narrative.countries) || {};
  const rows = bis.countries.map((c) => {
    const m = I[c.code] || {};
    const macro = {
      gdpNow: m.gdp ? m.gdp.now : null, gdpNext: m.gdp ? m.gdp.next : null, gdpPrev: m.gdp ? m.gdp.prev : null,
      unempNow: m.unemp ? m.unemp.now : null, unempNext: m.unemp ? m.unemp.next : null,
      unempChg: m.unemp && m.unemp.now != null && m.unemp.next != null ? r1(m.unemp.next - m.unemp.now) : null,
      inflNow: m.infl ? m.infl.now : null, inflNext: m.infl ? m.infl.next : null,
      gdpSeries: m.gdp ? m.gdp.series : [], unempSeries: m.unemp ? m.unemp.series : [],
    };
    const bz = B[c.code] || null;
    return Object.assign({}, c, { macro, buzz: bz ? bz.score : null, buzzNotes: bz ? bz.notes : null, narrative: notes[c.code] || null, narrativeTilt: tilts[c.code] || 0, phase: phase(c.yoy, c.trend, c.qoq) });
  });
  const rk = {
    mom: pctRank(rows.map((r) => r.yoy)), acc: pctRank(rows.map((r) => r.trend)),
    gdp: pctRank(rows.map((r) => r.macro.gdpNext)), un: pctRank(rows.map((r) => (r.macro.unempChg == null ? null : -r.macro.unempChg))),
    rate: pctRank(rows.map((r) => (r.policyRate != null && r.policyRate12mAgo != null ? r.policyRate12mAgo - r.policyRate : null))),
    buzz: pctRank(rows.map((r) => r.buzz)),
  };
  const W = { mom: 35, acc: 15, gdp: 15, un: 10, rate: 5, buzz: 20 };
  rows.forEach((r) => {
    const sig = {
      mom: rk.mom(r.yoy), acc: rk.acc(r.trend), gdp: rk.gdp(r.macro.gdpNext), un: rk.un(r.macro.unempChg == null ? null : -r.macro.unempChg),
      rate: rk.rate(r.policyRate != null && r.policyRate12mAgo != null ? r.policyRate12mAgo - r.policyRate : null), buzz: rk.buzz(r.buzz),
    };
    let tot = 0, ws = 0;
    Object.entries(sig).forEach(([k, v]) => { if (v != null) { tot += v * W[k]; ws += W[k]; } });
    r.signals = Object.fromEntries(Object.entries(sig).map(([k, v]) => [k, r0(v)]));
    r.score = ws ? r0(tot / ws) : null;
    r.prob = probabilities(r, clamp((r.narrativeTilt || 0) / 100, -0.15, 0.15));
  });
  return rows;
}

module.exports = { analyseCountries, phase };
