'use strict';
/* Alertas: compara o estado atual com o retrato da semana anterior (mudanças) e assinala situações a vigiar
 * (estado). Também monta o resumo semanal usado no email. */

const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const sgn = (x) => (x > 0 ? '+' : '');
const FUND = { cash: 'cash', misto: 'misto', credito: 'crédito' };

function isoWeek(d = new Date()) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear(), w = Math.ceil(((t - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7);
  return `${y}-W${String(w).padStart(2, '0')}`;
}

/* Concelhos relevantes: os que segues e os que têm vendas suficientes para o sinal ser fiável. */
const relevant = (m, watch) => watch.has(m.key) || (m.sales12m || 0) >= 300;

function snapshot({ pt, countries, euribor, narrativeTilt }) {
  const munis = {};
  const reliable = pt.municipalities.filter((m) => (m.sales12m || 0) >= 300 && m.score != null);
  reliable.forEach((m, i) => { m._rank = i + 1; });
  pt.municipalities.forEach((m) => {
    if (m.score == null) return;
    munis[m.key] = { name: m.name, score: m.score, up: m.prob ? m.prob.up : null, down: m.prob ? m.prob.down : null, funding: m.funding, priceYoy: m.priceYoy, discount: m.discount, rank: m._rank || null };
  });
  const cs = {};
  (countries || []).forEach((c) => { cs[c.code] = { name: c.name, yoy: c.yoy, qoq: c.qoq, up: c.prob ? c.prob.up : null, phase: c.phase ? c.phase.key : null, period: c.period }; });
  return { week: isoWeek(), at: Date.now(), munis, countries: cs, euribor: euribor ? euribor.value : null, narrativeTilt };
}

function compute({ pt, countries, euribor, costs, narrativeTilt, prev, settings }) {
  const watch = new Set(settings.watchlist || []);
  const out = [];
  const add = (level, scope, title, detail, key) => out.push({ level, scope, title, detail, key: key || null, watch: key ? watch.has(key) : false });
  const reliable = pt.municipalities.filter((m) => (m.sales12m || 0) >= 300 && m.score != null);
  const rankOf = Object.fromEntries(reliable.map((m, i) => [m.key, i + 1]));

  /* --- Mudanças face à semana anterior --- */
  if (prev) {
    pt.municipalities.forEach((m) => {
      const p = prev.munis[m.key];
      if (!p || m.score == null || !relevant(m, watch)) return;
      const w = watch.has(m.key);
      if (Math.abs(m.score - p.score) >= 8) add(w ? 'alta' : 'media', 'concelho', `${m.name}: score ${p.score} → ${m.score}`, 'Mudança forte no conjunto de sinais (preço, vendas, estrangeiros, buzz).', m.key);
      if (m.prob && p.up != null && Math.abs(m.prob.up - p.up) >= 8) add(w ? 'alta' : 'media', 'concelho', `${m.name}: probabilidade de subida ${p.up}% → ${m.prob.up}%`, 'Revisão da probabilidade a 12 meses.', m.key);
      if (m.funding && p.funding && m.funding !== p.funding) add(w ? 'alta' : 'media', 'concelho', `${m.name}: passou de zona ${FUND[p.funding]} para ${FUND[m.funding]}`, 'Mudou a forma como se compra no concelho (estimativa a partir das avaliações bancárias).', m.key);
      if (m.priceYoy != null && p.priceYoy != null && Math.sign(m.priceYoy) !== Math.sign(p.priceYoy)) add('alta', 'concelho', `${m.name}: preço anual virou para ${m.priceYoy > 0 ? 'subida' : 'queda'} (${sgn(m.priceYoy)}${m.priceYoy}%)`, 'Mudança de sinal na variação anual do preço mediano (INE).', m.key);
      if (m.discount != null && p.discount != null && Math.abs(m.discount - p.discount) >= 3) add(w ? 'media' : 'info', 'concelho', `${m.name}: desconto anúncio/escritura ${p.discount}% → ${m.discount}%`, m.discount > p.discount ? 'Mais margem para negociar.' : 'Menos margem para negociar.', m.key);
      const r = rankOf[m.key];
      if (r && r <= 10 && (!p.rank || p.rank > 10)) add('media', 'concelho', `${m.name} entrou no top 10 (n.º ${r})`, 'Entre os concelhos com mais de 300 vendas por ano.', m.key);
    });
    (countries || []).forEach((c) => {
      const p = prev.countries[c.code]; if (!p) return;
      if (c.yoy != null && p.yoy != null && Math.sign(c.yoy) !== Math.sign(p.yoy)) add('alta', 'pais', `${c.name}: preços passaram a ${c.yoy > 0 ? 'subir' : 'descer'} (${sgn(c.yoy)}${c.yoy}% a/a)`, `Dados BIS de ${c.period}.`, c.code);
      if (c.phase && p.phase && c.phase.key !== p.phase) add('media', 'pais', `${c.name}: fase do ciclo mudou para "${c.phase.label}"`, '', c.code);
      if (c.prob && p.up != null && Math.abs(c.prob.up - p.up) >= 8) add('media', 'pais', `${c.name}: probabilidade de subida ${p.up}% → ${c.prob.up}%`, '', c.code);
    });
    if (euribor && euribor.value != null && prev.euribor != null && Math.abs(euribor.value - prev.euribor) >= 0.15) add('alta', 'macro', `Euribor 12M ${r1(prev.euribor)}% → ${r1(euribor.value)}%`, euribor.value > prev.euribor ? 'Crédito mais caro: pesa nas zonas de crédito.' : 'Crédito mais barato: ajuda as zonas de crédito.');
    if (narrativeTilt != null && prev.narrativeTilt != null && Math.abs(narrativeTilt - prev.narrativeTilt) >= 1) add('media', 'macro', `Inclinação da narrativa ${sgn(prev.narrativeTilt)}${prev.narrativeTilt} → ${sgn(narrativeTilt)}${narrativeTilt} p.p.`, 'Legislação, geopolítica ou a tua tese macro mudaram o peso nas probabilidades.');
  }

  /* --- Situações a vigiar (estado atual) --- */
  pt.municipalities.filter((m) => watch.has(m.key)).forEach((m) => {
    if (m.prob && m.prob.down >= 30) add('alta', 'concelho', `${m.name}: ${m.prob.down}% de probabilidade de descer`, 'Risco de queda acima de 30% a 12 meses (modelo).', m.key);
    if (m.priceYoy != null && m.priceYoy < 0) add('alta', 'concelho', `${m.name}: preço mediano a cair (${m.priceYoy}% a/a)`, '', m.key);
    if (m.discount != null && m.discount >= 12) add('info', 'concelho', `${m.name}: escrituras ${m.discount}% abaixo do preço pedido`, 'Boa margem de negociação face aos anúncios.', m.key);
  });
  reliable.filter((m) => m.score >= 75).slice(0, 5).forEach((m) => add('info', 'concelho', `Zona quente: ${m.name} (score ${m.score}, ${m.prob ? m.prob.up : '—'}% de subir)`, `Preço ${sgn(m.priceYoy)}${m.priceYoy}% a/a, vendas ${sgn(m.salesYoy)}${m.salesYoy}%.`, m.key));
  (countries || []).forEach((c) => {
    if (c.phase && c.phase.key === 'viragem') add('media', 'pais', `${c.name}: último trimestre negativo com o ano ainda a subir`, 'Possível ponto de viragem.', c.code);
    if (!c.euro && c.fx && c.fx.chg12m != null && -c.fx.chg12m >= 5) add('info', 'pais', `${c.name}: moeda ${r1(-c.fx.chg12m)}% mais forte face ao euro em 12 meses`, 'Os compradores deste país ganham poder de compra em Portugal.', c.code);
  });
  if (costs && costs.connected) (costs.materials || []).filter((x) => x.change12m != null && Math.abs(x.change12m) >= 10).slice(0, 5).forEach((x) => add(x.change12m > 0 ? 'media' : 'info', 'custos', `${x.name}: ${sgn(x.change12m)}${x.change12m}% em 12 meses`, 'Variação do preço unitário nas tuas faturas.'));

  const order = { alta: 0, media: 1, info: 2 };
  out.sort((a, b) => order[a.level] - order[b.level] || (b.watch - a.watch));
  return { week: isoWeek(), comparedWith: prev ? prev.week : null, alerts: out };
}

/* Resumo semanal (texto simples, para o email). */
function digest({ pt, countries, euribor, alerts, settings, nationalities, appUrl }) {
  const watch = settings.watchlist || [];
  const W = pt.municipalities.filter((m) => watch.includes(m.key));
  const top = pt.municipalities.filter((m) => (m.sales12m || 0) >= 300 && m.score != null).slice(0, 10);
  const line = (m) => `${m.name}: score ${m.score ?? '—'}, ${m.prob ? m.prob.up + '% sobe / ' + m.prob.down + '% desce' : '—'}, ${m.priceM2 ?? '—'} €/m² (${sgn(m.priceYoy)}${m.priceYoy ?? '—'}% a/a), ${m.funding ? FUND[m.funding] : '—'}${m.discount != null ? `, desconto ${m.discount}%` : ''}`;
  const cs = (countries || []).slice().sort((a, b) => (b.prob ? b.prob.up : 0) - (a.prob ? a.prob.up : 0));
  const text = [
    `NEAR RADAR — ${isoWeek()}`,
    '',
    `Portugal: ${pt.national ? `${pt.national.priceM2} €/m², ${sgn(pt.national.priceYoy)}${pt.national.priceYoy}% a/a, vendas ${sgn(pt.national.salesYoy)}${pt.national.salesYoy}%` : '—'}. Euribor 12M: ${euribor && euribor.value != null ? r1(euribor.value) + '%' : '—'}.`,
    '',
    `ALERTAS (${alerts.alerts.length}${alerts.comparedWith ? `, face a ${alerts.comparedWith}` : ', primeira semana sem comparação'})`,
    ...alerts.alerts.slice(0, 15).map((a) => `- [${a.level}] ${a.title}${a.detail ? ' — ' + a.detail : ''}`),
    '',
    'CONCELHOS QUE SEGUES',
    ...W.map((m) => '- ' + line(m)),
    '',
    'TOP 10 (concelhos com >300 vendas/ano)',
    ...top.map((m, i) => `${i + 1}. ${line(m)}`),
    '',
    'PAÍSES — mais probabilidade de subida',
    ...cs.slice(0, 5).map((c) => `- ${c.name}: ${c.prob ? c.prob.up : '—'}% (preço ${sgn(c.yoy)}${c.yoy}% a/a, ${c.phase ? c.phase.label.toLowerCase() : ''})`),
    'PAÍSES — mais risco de descida',
    ...cs.slice().sort((a, b) => (b.prob ? b.prob.down : 0) - (a.prob ? a.prob.down : 0)).slice(0, 3).map((c) => `- ${c.name}: ${c.prob ? c.prob.down : '—'}% desce (preço ${sgn(c.yoy)}${c.yoy}% a/a)`),
    '',
    nationalities && nationalities.headline ? 'QUEM COMPRA: ' + nationalities.headline : '',
    '',
    'As probabilidades são um modelo (tendência + macro + narrativa), não certezas.',
    appUrl ? 'App: ' + appUrl : '',
  ].filter((x) => x !== null).join('\n');
  return { week: isoWeek(), text, alerts: alerts.alerts, watchlist: W.map((m) => ({ key: m.key, name: m.name, score: m.score, prob: m.prob, priceM2: m.priceM2, priceYoy: m.priceYoy, funding: m.funding, discount: m.discount, askingM2: m.askingM2 })), top: top.map((m) => ({ name: m.name, score: m.score, prob: m.prob })) };
}

module.exports = { snapshot, compute, digest, isoWeek };
