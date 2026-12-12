'use strict';
/* Zonas de oportunidade: ruína até 150 mil € -> reabilitar -> vender renovada.
 * 5.000 simulações por concelho (preço da ruína, preço de venda, desconto negocial, custo de obra,
 * tempo de venda pela liquidez e risco de fim de ciclo). Saída: probabilidade de margem >= 20% e mediana.
 * As margens e custos são internos (Near Radar); aos investidores só vai a classificação e os €/m² de mercado. */
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function normal(r) { let u = 0, v = 0; while (u === 0) u = r(); while (v === 0) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
const q = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))]; };

function run({ rows, ruins, casafari, cycleP, costM2, sims = 5000, seed = 7 }) {
  const out = {}, pEnd = (cycleP == null ? 40 : cycleP) / 100, R = (ruins && ruins.municipalities) || {}, C = casafari || {};
  rows.forEach((m) => {
    if (!m.priceM2 || !m.sales12m) return;
    const ru = R[m.key], cf = C[m.key];
    const measured = !!(ru && ru.psqm && ru.n >= 1);
    const ruinBase = measured ? ru.psqm : m.priceM2 * 0.35;           // sem dados: 35% do preço médio (referência)
    const ruinSig = measured ? 0.08 + 0.25 / Math.sqrt(ru.n) : 0.35;  // poucos anúncios = mais incerteza
    const saleBase = cf && cf.askingPsqm ? cf.askingPsqm * 1.05 : m.priceM2 * 1.20; // renovada vende acima da média do stock
    const liq = m.liq == null ? 35 : m.liq;
    const trendY = Math.max(-5, Math.min(12, (m.adjPriceYoy != null ? m.adjPriceYoy : m.priceYoy || 0) * 0.5)) / 100;
    const r = rng(seed + parseInt(m.dico || '1', 10));
    const margins = []; let hit = 0;
    for (let i = 0; i < sims; i++) {
      const ruinPsqm = ruinBase * Math.exp(ruinSig * normal(r));
      const works = costM2 * (1 + 0.12 * normal(r));
      const extras = (ruinPsqm + works) * 0.12;                         // impostos, projeto, licenças, juros
      const months = 14 + 4 * Math.abs(normal(r)) + (100 - liq) / 100 * 14 * (0.6 + r()); // obra + venda (mais lenta onde há pouca liquidez)
      const ending = r() < pEnd * Math.min(1, months / 36);
      const g = ending ? -0.04 + 0.04 * normal(r) : trendY + 0.05 * normal(r);
      const disc = 0.04 + 0.06 * r() + (ending ? 0.04 : 0);
      const sale = saleBase * Math.pow(1 + g, months / 12) * (1 - disc);
      const cost = ruinPsqm + works + extras;
      const mg = (sale - cost) / cost; margins.push(mg); if (mg >= 0.2) hit++;
    }
    out[m.key] = { measured, ruinPsqm: Math.round(ruinBase), ruinN: ru ? ru.n : null, salePsqm: Math.round(saleBase), p20: Math.round(hit / sims * 100), med: Math.round(q(margins, 0.5) * 100), p10: Math.round(q(margins, 0.1) * 100) };
  });
  return out;
}
/* Classificação para o mapa: oportunidade = liquidez + transações + diferença ruína/venda + ruínas acessíveis. */
function classify(o, m) {
  if (!o) return null;
  const s12 = m.sales12m || 0, liq = m.liq || 0;
  const score = Math.round(o.p20 * 0.55 + Math.min(100, liq * 1.3) * 0.25 + Math.min(100, Math.log10(Math.max(10, s12)) * 30 - 60) * 0.2);
  const opp = o.measured && o.ruinN >= 5 && s12 >= 300 && liq >= 45 && o.p20 >= 50;
  return { score, opp };
}
module.exports = { run, classify };
