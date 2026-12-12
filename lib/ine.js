'use strict';
/* INE (Portugal): preços e vendas por concelho, compradores nacionais vs. estrangeiros e avaliações bancárias.
 * API pública: https://www.ine.pt/ine/json_indicador/pindica.jsp?op=2&varcd=CODIGO&lang=PT
 * Os códigos podem ser trocados nas Definições se o INE publicar novas séries. */

const DEFAULT_CODES = {
  priceByDomicile: '0012246', // Valor mediano das vendas 12 meses (€/m²) por localização (NUTS 2024) e domicílio fiscal do comprador; trimestral, desde 2019
  priceByCategory: '0012234', // idem, por categoria do alojamento (novo / existente)
  sales: '0014363',           // Vendas de alojamentos familiares 12 meses (N.º) por localização (NUTS 2024); trimestral, desde 2019
  appraisals: '0012247',      // Avaliações bancárias nos últimos 3 meses (N.º) por localização; mensal
  appraisalValue: '0012248',  // Valor mediano de avaliação bancária (€/m²) por município; mensal
};

const textDims = (d) => Object.entries(d).filter(([k]) => !k.startsWith('c')).map(([, v]) => v).join(' ');
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

async function fetchIndicator(code, allPeriods) {
  const base = `https://www.ine.pt/ine/json_indicador/pindica.jsp?op=2&varcd=${code}&lang=PT`;
  const tries = allPeriods ? [base + '&Dim1=T', base + '&Dim1=T', base + '&Dim1=T', base] : [base, base];
  let lastErr;
  for (const url of tries) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 imobiliario-radar', Accept: 'application/json' } });
      if (!r.ok) throw new Error('INE ' + code + ' HTTP ' + r.status);
      const j = await r.json();
      const ind = Array.isArray(j) ? j[0] : j;
      if (!ind || !ind.Dados) throw new Error('INE ' + code + ' sem dados');
      const rows = [];
      Object.entries(ind.Dados).forEach(([period, arr]) => (arr || []).forEach((d) => {
        const v = parseFloat(String(d.valor).replace(',', '.'));
        if (!Number.isFinite(v)) return;
        const dims = {};
        Object.keys(d).forEach((k) => { const m = k.match(/^dim_(\d+)_t$/); if (m) dims[m[1]] = d[k]; });
        Object.keys(d).forEach((k) => { const m = k.match(/^dim_(\d+)$/); if (m) dims['c' + m[1]] = d[k]; });
        rows.push({ period, geocod: d.geocod, geo: d.geodsg, dims, value: v });
      }));
      return { code, name: ind.IndicadorDsg || code, lastPeriod: ind.UltimoPref || null, updated: ind.DataUltimoAtualizacao || null, rows };
    } catch (e) { lastErr = e; await new Promise((r) => setTimeout(r, 3000)); }
  }
  throw lastErr;
}

/* Ordena períodos do INE ("2.º Trimestre de 2026", "Outubro de 2026", "2026") cronologicamente. */
const MONTHS = ['JANEIRO', 'FEVEREIRO', 'MARCO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];
function periodKey(p) {
  const n = norm(p), y = (n.match(/(19|20)\d\d/) || ['0'])[0];
  const q = n.match(/^(\d)\s*O?\s*TRIMESTRE/) || n.match(/(\d)\s*O\s*TRIMESTRE/);
  if (q) return `${y}-${String(+q[1] * 3).padStart(2, '0')}`;
  const m = MONTHS.findIndex((x) => n.startsWith(x));
  if (m >= 0) return `${y}-${String(m + 1).padStart(2, '0')}`;
  return `${y}-12`;
}

/* Classifica a dimensão de domicílio fiscal pelo código do INE: T total, 1 nacional, 2 estrangeiro, 21 UE, 22 restantes países. */
function domicile(dims) {
  const code = dims.c3;
  if (code != null) return ({ T: 'total', 1: 'national', 2: 'foreign', 21: 'ue', 22: 'extra' })[code] || 'other';
  return domicileText(dims);
}
function domicileText(dims) {
  const t = norm(textDims(dims));
  if (/ESTRANGEIRO|RESTO DO MUNDO|UNIAO EUROPEIA|FORA/.test(t)) return /UNIAO EUROPEIA/.test(t) && !/FORA|EXCETO|RESTO/.test(t) ? 'ue' : (/RESTO|FORA|EXTRA/.test(t) ? 'extra' : 'foreign');
  if (/NACIONAL|PORTUGAL/.test(t)) return 'national';
  return 'total';
}

/* Distingue concelhos com o mesmo nome nas ilhas (ex.: Lagoa, Calheta): códigos NUTS 2xx = Açores, 3xx = Madeira. */
const islandSuffix = (geocod) => { const g = String(geocod || ''); return g.length >= 7 && /^[23]/.test(g) ? (g[0] === '2' ? ' ACORES' : ' MADEIRA') : ''; };

/* Agrega por concelho (nome normalizado) e período. */
function index(rows, classify) {
  const out = {};
  rows.forEach((r) => {
    const gc = String(r.geocod || '');
    if (gc.length > 7) return; // ignora freguesias (código mais longo); concelhos têm 7 caracteres
    const g = norm(r.geo) + islandSuffix(r.geocod), k = periodKey(r.period), c = classify ? classify(r.dims) : 'total';
    if (out[g] && String(out[g].geocod).length !== gc.length && gc.length !== 7) return; // conflito de nome: o concelho ganha
    if (out[g] && String(out[g].geocod).length !== 7 && gc.length === 7) out[g] = null;
    const a = (out[g] = out[g] || { name: r.geo, geocod: r.geocod, p: {} });
    (a.p[k] = a.p[k] || {})[c] = r.value;
  });
  return out;
}

async function fetchAll(codes, log) {
  const C = Object.assign({}, DEFAULT_CODES, codes || {});
  const res = {}, errors = {};
  for (const [key, code] of Object.entries(C)) {
    try { res[key] = await fetchIndicator(code, true); log && log(`INE ${key} ${code}: ${res[key].rows.length} valores, último ${res[key].lastPeriod}`); }
    catch (e) { errors[key] = e.message; log && log(`INE ${key} ${code} falhou: ${e.message}`); }
  }
  return {
    fetchedAt: Date.now(), codes: C, errors,
    meta: Object.fromEntries(Object.entries(res).map(([k, v]) => [k, { code: v.code, name: v.name, lastPeriod: v.lastPeriod, updated: v.updated }])),
    price: res.priceByDomicile ? index(res.priceByDomicile.rows, domicile) : {},
    priceCat: res.priceByCategory ? index(res.priceByCategory.rows, (d) => (/NOVO/.test(norm(textDims(d))) ? 'novo' : /EXISTENTE/.test(norm(textDims(d))) ? 'existente' : 'total')) : {},
    sales: res.sales ? index(res.sales.rows) : {},
    appraisals: res.appraisals ? index(res.appraisals.rows, (d) => (/TOTAL/.test(norm(textDims(d))) || !Object.keys(d).filter((k) => !k.startsWith('c')).length ? 'total' : norm(Object.entries(d).filter(([k]) => !k.startsWith('c'))[0][1]).toLowerCase())) : {},
    appraisalValue: res.appraisalValue ? index(res.appraisalValue.rows, (d) => (/TOTAL/.test(norm(textDims(d))) || !Object.keys(d).filter((k) => !k.startsWith('c')).length ? 'total' : 'outro')) : {},
  };
}

module.exports = { fetchAll, DEFAULT_CODES, norm, periodKey, islandSuffix };
