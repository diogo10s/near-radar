'use strict';
/* FMI (World Economic Outlook, DataMapper): crescimento do PIB real, desemprego e inflação, com previsões.
 * Anual; o FMI atualiza em abril e outubro. API pública, sem chave. */

const ISO3 = {
  PT: 'PRT', ES: 'ESP', FR: 'FRA', IT: 'ITA', DE: 'DEU', NL: 'NLD', BE: 'BEL', IE: 'IRL', AT: 'AUT', GR: 'GRC',
  CY: 'CYP', PL: 'POL', SE: 'SWE', DK: 'DNK', CH: 'CHE', NO: 'NOR', GB: 'GBR', US: 'USA', CA: 'CAN', AU: 'AUS',
  JP: 'JPN', BR: 'BRA', CN: 'CHN', MX: 'MEX', ZA: 'ZAF', XM: 'EURO', XW: 'WEOWORLD',
};
const IND = { gdp: 'NGDP_RPCH', unemp: 'LUR', infl: 'PCPIPCH' };

async function fetchAll() {
  const path = Object.values(ISO3).join('/');
  const out = {}, year = new Date().getFullYear();
  for (const [k, code] of Object.entries(IND)) {
    const r = await fetch(`https://www.imf.org/external/datamapper/api/v1/${code}/${path}`, { headers: { 'User-Agent': 'Mozilla/5.0 imobiliario-radar' } });
    const t = await r.text();
    if (!r.ok || t[0] !== '{') throw new Error(`FMI ${code} ${r.status}`);
    const v = JSON.parse(t).values[code] || {};
    Object.entries(ISO3).forEach(([cc, i3]) => {
      const s = v[i3]; if (!s) return;
      const o = (out[cc] = out[cc] || {});
      o[k] = { prev: s[year - 1] ?? null, now: s[year] ?? null, next: s[year + 1] ?? null, series: Object.entries(s).filter(([y]) => +y >= year - 10 && +y <= year + 2).map(([y, x]) => [y, x]) };
    });
  }
  return { year, countries: out };
}

module.exports = { fetchAll, ISO3 };
