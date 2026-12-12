'use strict';
/* Banco de Pagamentos Internacionais (BIS): preços da habitação, juros dos bancos centrais,
 * inflação e câmbio, para os países seguidos. API SDMX pública, sem chave. */

const COUNTRIES = [
  ['PT', 'Portugal'], ['ES', 'Espanha'], ['FR', 'França'], ['IT', 'Itália'], ['DE', 'Alemanha'],
  ['NL', 'Países Baixos'], ['BE', 'Bélgica'], ['IE', 'Irlanda'], ['AT', 'Áustria'], ['GR', 'Grécia'],
  ['CY', 'Chipre'], ['PL', 'Polónia'], ['SE', 'Suécia'], ['DK', 'Dinamarca'], ['CH', 'Suíça'],
  ['NO', 'Noruega'], ['GB', 'Reino Unido'], ['US', 'EUA'], ['CA', 'Canadá'], ['AU', 'Austrália'],
  ['JP', 'Japão'], ['BR', 'Brasil'], ['CN', 'China'], ['MX', 'México'], ['ZA', 'África do Sul'],
];
const EURO = new Set(['PT', 'ES', 'FR', 'IT', 'DE', 'NL', 'BE', 'IE', 'AT', 'GR', 'CY']);
const BASE = 'https://stats.bis.org/api/v2/data/dataflow/BIS';

function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const split = (l) => { const out = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; };
  const head = split(lines[0]);
  return lines.slice(1).map((l) => { const c = split(l), o = {}; head.forEach((h, i) => { o[h] = c[i]; }); return o; });
}

async function get(flow, key, start) {
  const url = `${BASE}/${flow}/1.0/${key}?format=csv${start ? '&startPeriod=' + start : ''}`;
  const r = await fetch(url, { headers: { 'User-Agent': 'imobiliario-radar' } });
  if (!r.ok) throw new Error(`BIS ${flow} ${r.status}`);
  return parseCsv(await r.text());
}

/* Agrupa linhas em séries {area: [[periodo, valor], ...]} ordenadas. */
function bySeries(rows) {
  const s = {};
  rows.forEach((r) => {
    const v = parseFloat(r.OBS_VALUE);
    if (!Number.isFinite(v)) return;
    (s[r.REF_AREA] = s[r.REF_AREA] || []).push([r.TIME_PERIOD, v]);
  });
  Object.values(s).forEach((a) => a.sort((x, y) => (x[0] < y[0] ? -1 : 1)));
  return s;
}

const yoy = (series, lag) => {
  if (!series || series.length <= lag) return null;
  const a = series[series.length - 1][1], b = series[series.length - 1 - lag][1];
  return b ? Math.round(((a / b) - 1) * 1000) / 10 : null;
};

async function fetchAll() {
  const areas = COUNTRIES.map((c) => c[0]).concat(['XW', 'XM']).join('+');
  const [nom, real, pol, cpi, fx] = await Promise.all([
    get('WS_SPP', `Q.${areas}.N.628`, '2005-Q1'),
    get('WS_SPP', `Q.${areas}.R.628`, '2005-Q1'),
    get('WS_CBPOL', `M.${COUNTRIES.map((c) => c[0]).filter((c) => !EURO.has(c)).concat(['XM']).join('+')}`, '2020-01').catch(() => []),
    get('WS_LONG_CPI', `M.${areas}.771`, '2020-01').catch(() => []),
    get('WS_XRU', `M.${COUNTRIES.map((c) => c[0]).filter((c) => !EURO.has(c)).concat(['XM']).join('+')}..A`, '2020-01').catch(() => []),
  ]);
  const N = bySeries(nom), R = bySeries(real), P = bySeries(pol), C = bySeries(cpi), F = bySeries(fx.filter((r) => !r.COLLECTION || r.COLLECTION === 'A'));
  const usdPerEur = F.XM && F.XM.length ? 1 / F.XM[F.XM.length - 1][1] : null; // XM = EUR por USD
  const fxVsEur = (cc) => {
    if (EURO.has(cc)) return { rate: 1, chg12m: 0 };
    const s = F[cc], e = F.XM;
    if (!s || !e || s.length < 13 || e.length < 13) return null;
    const now = s[s.length - 1][1] / e[e.length - 1][1], ago = s[s.length - 13][1] / e[e.length - 13][1];
    return { rate: Math.round(now * 10000) / 10000, chg12m: Math.round(((now / ago) - 1) * 1000) / 10 }; // moeda local por EUR
  };
  const pick = (cc, name) => {
    const n = N[cc] || [], last = n[n.length - 1];
    const polS = EURO.has(cc) || cc === 'XM' ? P.XM : P[cc];
    return {
      code: cc, name, euro: EURO.has(cc),
      period: last ? last[0] : null,
      index: last ? Math.round(last[1] * 10) / 10 : null,
      yoy: yoy(n, 4), qoq: yoy(n, 1), yoy5: yoy(n, 20),
      realYoy: yoy(R[cc], 4),
      trend: n.length >= 9 ? Math.round(((yoy(n, 4) || 0) - (yoy(n.slice(0, -4), 4) || 0)) * 10) / 10 : null, // aceleração vs. ano anterior
      series: n.slice(-48).map(([p, v]) => [p, Math.round(v * 10) / 10]),
      policyRate: polS && polS.length ? polS[polS.length - 1][1] : null,
      policyRate12mAgo: polS && polS.length > 12 ? polS[polS.length - 13][1] : null,
      cpiYoy: C[cc] && C[cc].length ? Math.round(C[cc][C[cc].length - 1][1] * 10) / 10 : null,
      fx: fxVsEur(cc),
    };
  };
  return {
    fetchedAt: Date.now(),
    usdPerEur,
    countries: COUNTRIES.map(([cc, name]) => pick(cc, name)),
    world: pick('XW', 'Mundo (BIS)'),
    euroArea: pick('XM', 'Zona euro'),
  };
}

module.exports = { fetchAll, COUNTRIES, parseCsv };
