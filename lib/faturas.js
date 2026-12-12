'use strict';
/* Ligação à app Faturas Rápidas: custos reais por obra e evolução de preços dos materiais. */

async function fetchCosts(url, token) {
  if (!url || !token) return { connected: false, reason: 'FATURAS_URL / FATURAS_TOKEN não configurados' };
  const r = await fetch(url.replace(/\/$/, '') + '/api/export/costs', { headers: { 'x-export-token': token } });
  if (!r.ok) return { connected: false, reason: 'Faturas respondeu ' + r.status };
  const j = await r.json();
  return Object.assign({ connected: true }, j);
}

/* obrasCfg: { "Nome da obra": { area: 120, tipo: "profunda" } } */
function summarise(data, obrasCfg) {
  if (!data || !data.connected) return { connected: false, reason: data && data.reason, byTipo: {}, obras: [], materials: [] };
  const cfg = obrasCfg || {};
  const obras = (data.obras || []).map((o) => {
    const c = cfg[o.obra] || {};
    const area = Number(c.area) > 0 ? Number(c.area) : null;
    return Object.assign({}, o, { area, tipo: c.tipo || null, costM2: area ? Math.round(o.net / area) : null, materialsOnly: true });
  });
  const byTipo = {};
  obras.filter((o) => o.costM2 && o.tipo).forEach((o) => {
    const t = (byTipo[o.tipo] = byTipo[o.tipo] || { net: 0, area: 0, obras: 0 });
    t.net += o.net; t.area += o.area; t.obras++;
  });
  Object.values(byTipo).forEach((t) => { t.costM2 = Math.round(t.net / t.area); });
  const cutoff = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  const materials = (data.materials || []).map((m) => {
    const pts = m.points || [], first = pts[0], last = pts[pts.length - 1];
    const old = pts.filter((p) => p.date < cutoff), recent = pts.filter((p) => p.date >= cutoff);
    const avg = (a) => (a.length ? a.reduce((s, p) => s + p.unitPrice, 0) / a.length : null);
    const chg12 = old.length && recent.length ? ((avg(recent) / avg(old)) - 1) * 100 : null;
    return { key: m.key, name: m.name, unit: m.unit, category: m.category, purchases: pts.length, lastPrice: last ? last.unitPrice : null, firstPrice: first ? first.unitPrice : null, changeSinceFirst: first && last && first.unitPrice ? Math.round(((last.unitPrice / first.unitPrice) - 1) * 1000) / 10 : null, change12m: chg12 == null ? null : Math.round(chg12 * 10) / 10, points: pts.slice(-30) };
  }).sort((a, b) => b.purchases - a.purchases);
  return { connected: true, invoicesRead: data.invoicesRead, generatedAt: data.generatedAt, obras, byTipo, materials };
}

module.exports = { fetchCosts, summarise };
