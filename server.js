'use strict';
/* Near Radar — servidor. Recolhe dados (BIS, INE, ECB, Casafari, Faturas), calcula a análise e serve a PWA. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const BIS = require('./lib/bis');
const INE = require('./lib/ine');
const { analyse, rehab } = require('./lib/analysis');
const Opportunity = require('./lib/opportunity');
const Faturas = require('./lib/faturas');
const IMF = require('./lib/imf');
const { analyseCountries } = require('./lib/countries');
const Alerts = require('./lib/alerts');
const Regime = require('./lib/regime');
const Markets = require('./lib/markets');
const Scenario = require('./lib/scenario');
const { Worker } = require('worker_threads');
const MUNICIPALITIES = require('./lib/municipalities.json');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data-local');
const SEED_DIR = path.join(__dirname, 'data'); // dados versionados no repositório (Casafari, buzz, narrativa)
const APP_EMAIL = (process.env.APP_EMAIL || '').trim().toLowerCase();
const APP_PASSWORD = process.env.APP_PASSWORD || '';
/* Utilizadores extra: APP_USERS (e APP_USERS_<NOME>)="email:salt:hash;email:salt:hash" (scrypt, a palavra-passe não fica guardada em claro). */
const EXTRA_USERS = Object.fromEntries(Object.keys(process.env).filter((k) => /^APP_USERS(_|$)/.test(k)).map((k) => process.env[k]).join(';').split(';').map((x) => x.trim().split(':')).filter((x) => x.length === 3).map(([e, salt, hash]) => [e.toLowerCase(), { salt, hash }]));
function checkPassword(email, p) {
  if (email === APP_EMAIL && APP_PASSWORD && p.length === APP_PASSWORD.length && crypto.timingSafeEqual(Buffer.from(p), Buffer.from(APP_PASSWORD))) return true;
  const u = EXTRA_USERS[email]; if (!u) return false;
  const h = crypto.scryptSync(p, u.salt, 32).toString('hex');
  return h.length === u.hash.length && crypto.timingSafeEqual(Buffer.from(h), Buffer.from(u.hash));
}
const isUser = (e) => e === APP_EMAIL || !!EXTRA_USERS[e];
const SECRET = process.env.SESSION_SECRET || crypto.createHash('sha256').update('radar:' + APP_PASSWORD).digest('hex');
fs.mkdirSync(DATA_DIR, { recursive: true });

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return d; } };
const writeJson = (f, v) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(v)); fs.renameSync(t, f); };
const CACHE = path.join(DATA_DIR, 'cache.json'), SETTINGS = path.join(DATA_DIR, 'settings.json'), SNAPS = path.join(DATA_DIR, 'snapshots.json');
const APP_URL = process.env.APP_URL || 'https://radar-production-126e7fc0.up.railway.app';
const DIGEST_TOKEN = process.env.DIGEST_TOKEN || '';
const BT_FILE = path.join(DATA_DIR, 'backtest.json');

const DEFAULT_SETTINGS = {
  cashThreshold: 60, creditThreshold: 60, nationalCreditShare: 60,
  weights: { price: 30, sales: 20, foreign: 30, buzz: 20 },
  rehab: { ruinPct: 35, extrasPct: 12, area: 120, tipo: 'profunda', saleBasis: 'total' },
  rehabCosts: { ligeira: 450, media: 900, profunda: 1400 },
  obras: {}, ineCodes: {}, watchlist: ['PORTIMAO', 'LAGOS', 'LAGOA', 'SILVES', 'ALBUFEIRA', 'LOULE', 'FARO', 'TAVIRA'],
};
const settings = () => { const s = readJson(SETTINGS, {}); return Object.assign({}, DEFAULT_SETTINGS, s, { weights: Object.assign({}, DEFAULT_SETTINGS.weights, s.weights), rehab: Object.assign({}, DEFAULT_SETTINGS.rehab, s.rehab), rehabCosts: Object.assign({}, DEFAULT_SETTINGS.rehabCosts, s.rehabCosts) }); };

let cache = readJson(CACHE, { bis: null, ine: null, euribor: null, faturas: null, log: [] });
const log = (m) => { const line = new Date().toISOString().slice(0, 19) + ' ' + m; console.log(line); cache.log = [line].concat(cache.log || []).slice(0, 80); };

async function euribor() {
  const url = 'https://data-api.ecb.europa.eu/service/data/FM/M.U2.EUR.RT.MM.EURIBOR1YD_.HSTA?format=csvdata&lastNObservations=13';
  const r = await fetch(url); if (!r.ok) throw new Error('ECB ' + r.status);
  const rows = BIS.parseCsv(await r.text()).map((x) => [x.TIME_PERIOD, parseFloat(x.OBS_VALUE)]).filter((x) => Number.isFinite(x[1]));
  const last = rows[rows.length - 1], first = rows[0];
  return { value: last ? last[1] : null, period: last ? last[0] : null, chg12m: last && first ? Math.round((last[1] - first[1]) * 100) / 100 : null, series: rows };
}

/* Junta os períodos já guardados aos novos (os novos prevalecem). */
function mergeIne(old, neu) {
  ['price', 'priceCat', 'sales', 'appraisals', 'appraisalValue'].forEach((ds) => {
    const o = old[ds] || {}, n = (neu[ds] = neu[ds] || {});
    Object.entries(o).forEach(([g, a]) => {
      if (!n[g]) { n[g] = a; return; }
      n[g].p = Object.assign({}, a.p, n[g].p);
    });
  });
  Object.entries(old.meta || {}).forEach(([k, m]) => { if (!neu.meta[k]) neu.meta[k] = m; });
}

let refreshing = null;
async function refresh(force) {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const s = settings();
    const tasks = [
      ['bis', () => BIS.fetchAll(), 6 * 3600e3],
      ['ine', () => INE.fetchAll(s.ineCodes, log), 6 * 3600e3],
      ['euribor', () => euribor(), 6 * 3600e3],
      ['imf', () => IMF.fetchAll(), 24 * 3600e3],
      ['hist', () => Regime.fetchHistory(), 24 * 3600e3],
      ['markets', () => Markets.fetchAll(), 12 * 3600e3],
      ['faturas', () => Faturas.fetchCosts(process.env.FATURAS_URL, process.env.FATURAS_TOKEN), 15 * 60e3],
    ];
    for (const [k, fn, maxAge] of tasks) {
      const cur = cache[k];
      const thinIne = k === 'ine' && cur && (!cur.price || !cur.price.PORTUGAL || Object.keys(cur.price.PORTUGAL.p).length < 5);
      if (!force && !thinIne && cur && cur.fetchedAt && Date.now() - cur.fetchedAt < maxAge) continue;
      try {
        const v = await fn(); v.fetchedAt = Date.now();
        if (k === 'ine' && cur) mergeIne(cur, v); // nunca perde histórico se o INE devolver só o último período
        cache[k] = v; log(`${k}: atualizado`);
      }
      catch (e) { log(`${k}: falhou (${e.message}) — mantém os dados anteriores`); }
    }
    writeJson(CACHE, cache);
    runBacktest();
    try { takeSnapshot(); } catch (e) { log('retrato semanal: ' + e.message); }
  })().finally(() => { refreshing = null; });
  return refreshing;
}

/* Teste histórico (milhares de cortes aleatórios), refeito uma vez por dia numa thread à parte. */
let btRunning = false;
/* Preço e vendas nacionais a 12 meses (INE) para o teste de fim de ciclo. */
function ptToday() {
  const ine = cache.ine || {}, yoy = (D) => { const p = D && D.PORTUGAL && D.PORTUGAL.p; if (!p) return null; const k = Object.keys(p).filter((x) => p[x].total).sort(); const a = k[k.length - 1]; if (!a) return null; const [y, m] = a.split('-'); const b = p[`${+y - 1}-${m}`]; return b && b.total ? (p[a].total / b.total - 1) * 100 : null; };
  const sc = readJson(path.join(SEED_DIR, 'scenario.json'), {}); const wr = sc && sc.thesis && sc.thesis.cycleRatesUp;
  return { cc: 'PT', priceYoy: yoy(ine.price), salesYoy: yoy(ine.sales), wRise: wr ? wr.p : 50 };
}
function runBacktest(force) {
  if (btRunning || !cache.hist) return;
  const cur = readJson(BT_FILE, null);
  const scAt = (() => { try { return fs.statSync(path.join(SEED_DIR, 'scenario.json')).mtimeMs; } catch (_) { return 0; } })();
  const ineAt = cache.ine && cache.ine.fetchedAt;
  // Recalcula todos os dias, e logo que mudem os dados históricos, os do INE ou o cenário (revisão semanal / choque).
  if (!force && cur && cur.cycle && cur.cycle.narrative && Date.now() - cur.at < 24 * 3600e3 && cur.histAt === cache.hist.fetchedAt && cur.ineAt === ineAt && cur.scAt === scAt) return;
  btRunning = true;
  const h = readJson(path.join(SEED_DIR, 'history.json'), {});
  const w = new Worker(path.join(__dirname, 'lib', 'backtest-worker.js'), { workerData: { hist: cache.hist, oilAnnual: h.oilAnnual, vnq: h.vnq, today: ptToday() } });
  w.on('message', (m) => { writeJson(BT_FILE, Object.assign({ at: Date.now(), histAt: cache.hist.fetchedAt, ineAt, scAt }, m)); log('teste histórico: atualizado'); });
  w.on('error', (e) => log('teste histórico: falhou (' + e.message + ')'));
  w.on('exit', () => { btRunning = false; });
}

/* Mercados (FRED em direto ou valores semanais) + Eurostat. */
function markets() { return Markets.merge(cache.markets, readJson(path.join(SEED_DIR, 'markets.json'), null)); }
function ptCpi() {
  const c = cache.hist && cache.hist.countries && cache.hist.countries.PT && cache.hist.countries.PT.cpi;
  if (!c) return null; const k = Object.keys(c).sort(); return k.length ? c[k[k.length - 1]] : null;
}
/* Cenário global avaliado com os dados de agora. */
function scenarioNow() {
  const sc = readJson(path.join(SEED_DIR, 'scenario.json'), null); if (!sc) return null;
  const mk = markets(), es = mk.eurostat || {}, mats = es.materials || [];
  const mat = (n) => { const m = mats.find((x) => x.nace === n); return m ? m.yoy : null; };
  const metrics = { brent: mk.quotes.brent ? mk.quotes.brent.value : null, euribor: cache.euribor ? cache.euribor.value : null, ptCpi: ptCpi(), copper: mat('C2444'), energy: mat('D35'), constCost: es.construction ? es.construction.costYoy : null };
  return Scenario.evaluate({ scenario: sc, metrics, materials: mats });
}

function seeds() {
  const narrative = readJson(path.join(SEED_DIR, 'narrative.json'), { national: [], regions: {}, countries: {} });
  // O cenário global ponderado entra como mais uma inclinação nacional, nos países e na época crédito/cash
  let ev = null; try { ev = scenarioNow(); } catch (e) { log('cenário: ' + e.message); }
  if (ev) {
    narrative.national = (narrative.national || []).concat([{ title: `Cenário global ponderado (base ${ev.scenarios[0].p}% / adverso ${ev.scenarios[1].p}% / favorável ${ev.scenarios[2].p}%)`, tilt: ev.applied.tiltPt, scenario: true }]);
    const ct = Object.assign({}, narrative.countryTilts || {});
    Object.entries(ev.applied.countryTilts).forEach(([c, v]) => { ct[c] = Math.round(((ct[c] || 0) + v) * 10) / 10; });
    narrative.countryTilts = ct; narrative.regimeShift = ev.applied.regimeShift;
  }
  return {
    casafari: readJson(path.join(SEED_DIR, 'casafari.json'), { municipalities: {} }),
    buzz: readJson(path.join(SEED_DIR, 'buzz.json'), { municipalities: {}, countries: {} }),
    narrative,
    nationalities: readJson(path.join(SEED_DIR, 'nationalities.json'), null),
    scenario: ev,
  };
}

function portugal() {
  const s = settings(), sd = seeds();
  const macro = { countries: cache.bis ? cache.bis.countries : [], euribor12m: cache.euribor ? cache.euribor.value : null };
  const res = analyse({ municipalities: MUNICIPALITIES, ine: cache.ine || {}, casafari: sd.casafari.municipalities || {}, buzz: sd.buzz.municipalities || {}, narrative: sd.narrative, macro, settings: s });
  res.meta = { ine: cache.ine ? cache.ine.meta : null, ineErrors: cache.ine ? cache.ine.errors : null, ineFetchedAt: cache.ine ? cache.ine.fetchedAt : null, casafariWeek: sd.casafari.week || null, buzzWeek: sd.buzz.week || null, narrativeUpdated: sd.narrative.updated || null };
  return res;
}

/* Países: BIS + FMI + buzz + narrativa. A inclinação de Portugal é a soma da narrativa nacional. */
function countries() {
  const sd = seeds(), nar = Object.assign({}, sd.narrative);
  const ptTilt = (nar.national || []).reduce((a, n) => a + (n.tilt || 0), 0);
  nar.countryTilts = Object.assign({ PT: ptTilt }, nar.countryTilts || {});
  return analyseCountries({ bis: cache.bis, imf: cache.imf, buzz: sd.buzz, narrative: nar, euribor: cache.euribor });
}

/* Retrato semanal para os alertas (um por semana ISO; guarda 60 semanas). */
function takeSnapshot() {
  if (!cache.bis || !cache.ine) return;
  const snaps = readJson(SNAPS, []), wk = Alerts.isoWeek();
  if (snaps.length && snaps[snaps.length - 1].week === wk) return;
  const pt = portugal();
  snaps.push(Alerts.snapshot({ pt, countries: countries(), euribor: cache.euribor, narrativeTilt: Math.round(pt.context.tilt * 1000) / 10 }));
  writeJson(SNAPS, snaps.slice(-60)); log('retrato semanal guardado (' + wk + ')');
}
function alertsNow() {
  const snaps = readJson(SNAPS, []), wk = Alerts.isoWeek();
  const prev = snaps.filter((x) => x.week < wk).pop() || null;
  const pt = portugal(), s = settings();
  const cs = countries();
  const res = Alerts.compute({ pt, countries: cs, euribor: cache.euribor, costs: Faturas.summarise(cache.faturas, s.obras), narrativeTilt: Math.round(pt.context.tilt * 1000) / 10, prev, settings: s });
  const ev = scenarioNow();
  res.alerts = Scenario.alerts(ev).concat(res.alerts);
  return { res, pt, cs, s, ev };
}

/* ---------- Autenticação simples (só o dono) ---------- */
const sign = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
const makeToken = (email) => { const exp = Date.now() + 30 * 864e5; const v = `${email}|${exp}`; return Buffer.from(v).toString('base64url') + '.' + sign(v); };
function authed(req) {
  if (!APP_EMAIL || !APP_PASSWORD) return true; // sem credenciais configuradas: modo local
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)radar=([^;]+)/);
  if (!m) return false;
  const [b, sig] = m[1].split('.'); if (!b || !sig) return false;
  const v = Buffer.from(b, 'base64url').toString();
  const good = sign(v);
  if (good.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(good), Buffer.from(sig))) return false;
  const [em, ex] = v.split('|'); if (!isUser(em) || !(Number(ex) > Date.now())) return false;
  req.userEmail = em; return true;
}
const fails = new Map();
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '200kb' }));

app.post('/api/login', (req, res) => {
  const ip = req.ip, now = Date.now(), arr = (fails.get(ip) || []).filter((t) => now - t < 15 * 60e3);
  if (arr.length >= 8) return res.status(429).json({ error: 'Demasiadas tentativas. Tente daqui a 15 minutos.' });
  const e = String((req.body || {}).email || '').trim().toLowerCase(), p = String((req.body || {}).password || '');
  const ok = checkPassword(e, p);
  if (!ok) { arr.push(now); fails.set(ip, arr); return res.status(401).json({ error: 'Email ou palavra-passe errados.' }); }
  res.setHeader('Set-Cookie', `radar=${makeToken(e)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 86400}`);
  res.json({ ok: true });
});
app.post('/api/logout', (req, res) => { res.setHeader('Set-Cookie', 'radar=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0'); res.json({ ok: true }); });
/* Resumo semanal para a tarefa agendada (token próprio, só leitura). */
const digestHits = [];
app.get('/api/digest', (req, res) => {
  const now = Date.now(); while (digestHits.length && now - digestHits[0] > 3600e3) digestHits.shift();
  if (digestHits.length >= 30) return res.status(429).json({ error: 'limite' });
  digestHits.push(now);
  const t = String(req.headers['x-digest-token'] || req.query.token || '');
  if (!DIGEST_TOKEN || t.length !== DIGEST_TOKEN.length || !crypto.timingSafeEqual(Buffer.from(t), Buffer.from(DIGEST_TOKEN))) return res.status(401).json({ error: 'token' });
  if (!cache.bis || !cache.ine) return res.status(503).json({ error: 'dados ainda a carregar' });
  const { res: al, pt, cs, s, ev } = alertsNow();
  const d = Alerts.digest({ pt, countries: cs, euribor: cache.euribor, alerts: al, settings: s, nationalities: seeds().nationalities, appUrl: APP_URL });
  d.text = d.text.replace('\n\nALERTAS', '\n\n' + Scenario.digestText(ev) + '\n\nALERTAS');
  d.scenario = ev ? { probs: ev.scenarios.map((x) => ({ id: x.id, p: x.p })), fired: ev.triggers.filter((t) => t.fired).map((t) => t.id), budget: ev.budget } : null;
  const bt = readJson(BT_FILE, null), cy = bt && bt.cycle;
  if (cy && cy.now) {
    const N = cy.narrative, p = N && N.pWeighted != null ? N.pWeighted : cy.now.pEnd;
    d.cycle = { pEnd: p, pModel: cy.now.pEnd, pIfRatesUp: N && N.rise.pEnd, pIfFlat: N && N.flat.pEnd, wRise: N && N.wRise, signals: cy.now.signals, at: bt.at };
    d.text = d.text.replace('\n\nALERTAS', `\n\nFIM DE CICLO (2–3 anos): ${Math.round(p)}%${N ? ` (juros a subir ≥1 p.p.: ${Math.round(N.rise.pEnd)}%; parados: ${Math.round(N.flat.pEnd)}%; peso dos juros a subir ${N.wRise}%)` : ''}. Sinais: ${cy.now.signals.filter((x) => x.on).map((x) => x.label).join('; ') || 'nenhum'}.\n\nALERTAS`);
  }
  res.json(d);
});

/* Mercado para a app dos investidores NEAR (só leitura, token próprio). Só resumo + mapa: nada de custos, margens ou faturas. */
const INVESTOR_TOKEN = process.env.INVESTOR_TOKEN || '';
app.get('/api/investor/market', (req, res) => {
  const t = String(req.headers['x-market-token'] || '');
  if (!INVESTOR_TOKEN || t.length !== INVESTOR_TOKEN.length || !crypto.timingSafeEqual(Buffer.from(t), Buffer.from(INVESTOR_TOKEN))) return res.status(401).json({ error: 'token' });
  if (!cache.hist || !cache.ine || !cache.bis) return res.status(503).json({ error: 'loading' });
  try {
    const pt = portugal(), N = pt.national || {};
    const R = Regime.analyse({ hist: cache.hist, ine: cache.ine, euribor: cache.euribor, bis: cache.bis, narrative: seeds().narrative });
    const bt = readJson(BT_FILE, null), cy = bt && bt.cycle, nar = cy && cy.narrative;
    const ms = (pt.municipalities || []).filter((m) => m.dico);
    const nat = N.priceM2 || 0;
    const liqOf = (m) => {
      const cl = (x) => Math.max(0, Math.min(1, x));
      return m.sales12m == null ? null : Math.round(
        (m.cashShare != null ? m.cashShare : 35) * 0.30 + (m.signals && m.signals.foreign != null ? m.signals.foreign : 40) * 0.25 +
        cl((Math.log10(Math.max(10, m.sales12m)) - 2) / 2) * 30 + (nat && m.priceM2 ? cl((m.priceM2 / nat - 0.6) / 1.0) * 15 : 0));
    };
    const enr = ms.map((m) => Object.assign({}, m, { liq: liqOf(m) }));
    const st = settings(), fz = Faturas.summarise(cache.faturas, st.obras), realC = fz.byTipo && fz.byTipo.profunda;
    const costM2 = (realC && realC.costM2) || st.rehabCosts.profunda;
    const cycP = cy && cy.now ? (nar && nar.pWeighted != null ? nar.pWeighted : cy.now.pEnd) : 40;
    const OPP = Opportunity.run({ rows: enr, ruins: readJson(path.join(SEED_DIR, 'ruins.json'), {}), casafari: seeds().casafari.municipalities, cycleP: cycP, costM2 });
    const muni = enr.map((m) => {
      const liq = m.liq;
      const tour = /Algarve|Lisboa|Porto|Madeira|Açores|Alentejo Litoral|Oeste/i.test(m.nuts3 || '');
      const fs_ = m.signals && m.signals.foreign != null ? m.signals.foreign : 0;
      const lz = liq != null && m.sales12m >= 300 && liq >= 52 && tour && fs_ >= 50;
      const o = OPP[m.key], c = Opportunity.classify(o, m);
      return { d: m.dico, n: m.name, ds: m.district, f: m.funding || null, cs: m.cashShare, pm2: m.priceM2, py: m.priceYoy, sy: m.salesYoy, adj: m.adjPriceYoy, s12: m.sales12m, fp: m.foreignPremium, up: m.prob ? m.prob.up : null, lz, dist: !!(m.mix && m.mix.segment === 'medio-alto' && m.sales12m >= 150), liq,
        opp: !!(c && c.opp), os: c ? c.score : null, rp: o && o.measured ? o.ruinPsqm : null, rn: o && o.measured ? o.ruinN : null, sp: o ? o.salePsqm : null };
    });
    res.json({
      updated: new Date().toISOString().slice(0, 10), period: N.period,
      regime: { key: R.regime && R.regime.key, index: R.index, direction: R.direction, probs12: R.regimeProb },
      cycle: cy && cy.now ? { p: Math.round(nar && nar.pWeighted != null ? nar.pWeighted : cy.now.pEnd), pModel: Math.round(cy.now.pEnd), pRatesUp: nar ? Math.round(nar.rise.pEnd) : null, pFlat: nar ? Math.round(nar.flat.pEnd) : null, nom3: nar ? nar.era80.nom3 : null, real3: nar ? nar.era80.real3 : null, signals: cy.now.signals.map((x) => ({ id: x.id, on: x.on })) } : null,
      national: { pm2: N.priceM2, py: N.priceYoy, sy: N.salesYoy, adj: N.mix ? N.mix.adjYoy : null, dist: !!(N.mix && N.mix.segment === 'medio-alto'), distCount: muni.filter((m) => m.dist && m.s12 >= 300).length },
      municipalities: muni,
    });
  } catch (e) { res.status(500).json({ error: 'erro' }); }
});
const tokenOk = (req) => { const t = String(req.headers['x-digest-token'] || ''); return !!DIGEST_TOKEN && t.length === DIGEST_TOKEN.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(DIGEST_TOKEN)); };
app.use('/api', (req, res, next) => (authed(req) || (req.method === 'GET' && req.path === '/backtest' && tokenOk(req)) ? next() : res.status(401).json({ error: 'login' })));

app.get('/api/me', (req, res) => res.json({ ok: true, email: req.userEmail || APP_EMAIL || null }));

app.get('/api/world', (req, res) => {
  const b = cache.bis, sd = seeds();
  if (!b) return res.json({ ready: false });
  const imf = cache.imf && cache.imf.countries;
  res.json({ ready: true, fetchedAt: b.fetchedAt, world: Object.assign({}, b.world, { imf: imf && imf.XW }), euroArea: Object.assign({}, b.euroArea, { imf: imf && imf.XM }), countries: countries(), imfYear: cache.imf ? cache.imf.year : null, euribor: cache.euribor, buzzWeek: sd.buzz.week || null, narrativeUpdated: sd.narrative.updated || null });
});

app.get('/api/portugal', (req, res) => res.json(portugal()));
app.get('/api/regime', (req, res) => {
  if (!cache.hist) return res.json({ loading: true });
  res.json(Regime.analyse({ hist: cache.hist, ine: cache.ine, euribor: cache.euribor, bis: cache.bis, narrative: seeds().narrative }));
});
app.get('/api/scenario', (req, res) => {
  const ev = scenarioNow(); if (!ev) return res.json({ ready: false });
  const mk = markets();
  res.json(Object.assign({ ready: true, markets: { quotes: mk.quotes, construction: mk.eurostat ? mk.eurostat.construction : null, seededAt: mk.seededAt, fetchedAt: mk.fetchedAt } }, ev));
});
app.get('/api/backtest', (req, res) => { const b = readJson(BT_FILE, null); if (!b) { runBacktest(); return res.json({ loading: true }); } res.json(b); });
app.get('/api/nationalities', (req, res) => res.json(seeds().nationalities || {}));
app.get('/api/alerts', (req, res) => {
  if (!cache.bis || !cache.ine) return res.json({ alerts: [], loading: true });
  res.json(alertsNow().res);
});

app.get('/api/rehab', (req, res) => {
  const s = settings(), f = Faturas.summarise(cache.faturas, s.obras);
  const ev = scenarioNow(), fwd = ev ? ev.budget[2].total : 0;
  res.json({ fwdPct: fwd, rows: rehab(portugal().municipalities, s, f.byTipo, fwd), faturas: { connected: f.connected, byTipo: f.byTipo }, settings: { rehab: s.rehab, rehabCosts: s.rehabCosts } });
});

app.get('/api/costs', (req, res) => res.json(Faturas.summarise(cache.faturas, settings().obras)));

app.get('/api/settings', (req, res) => res.json(Object.assign(settings(), { ineDefaults: INE.DEFAULT_CODES })));
app.put('/api/settings', (req, res) => {
  const b = req.body || {}, cur = readJson(SETTINGS, {});
  const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
  if (b.cashThreshold != null) cur.cashThreshold = num(b.cashThreshold, 50, 95, 60);
  if (b.creditThreshold != null) cur.creditThreshold = num(b.creditThreshold, 50, 95, 60);
  if (b.nationalCreditShare != null) cur.nationalCreditShare = num(b.nationalCreditShare, 20, 95, 60);
  if (b.weights) cur.weights = Object.fromEntries(['price', 'sales', 'foreign', 'buzz'].map((k) => [k, num(b.weights[k], 0, 100, DEFAULT_SETTINGS.weights[k])]));
  if (b.rehab) cur.rehab = { ruinPct: num(b.rehab.ruinPct, 5, 90, 35), extrasPct: num(b.rehab.extrasPct, 0, 50, 12), area: num(b.rehab.area, 20, 2000, 120), tipo: ['ligeira', 'media', 'profunda'].includes(b.rehab.tipo) ? b.rehab.tipo : 'profunda', saleBasis: b.rehab.saleBasis === 'foreign' ? 'foreign' : 'total' };
  if (b.rehabCosts) cur.rehabCosts = Object.fromEntries(['ligeira', 'media', 'profunda'].map((k) => [k, num(b.rehabCosts[k], 50, 10000, DEFAULT_SETTINGS.rehabCosts[k])]));
  if (b.obras && typeof b.obras === 'object') cur.obras = Object.fromEntries(Object.entries(b.obras).slice(0, 100).map(([k, v]) => [String(k).slice(0, 60), { area: num(v && v.area, 0, 100000, 0), tipo: ['ligeira', 'media', 'profunda'].includes(v && v.tipo) ? v.tipo : null }]));
  if (b.ineCodes && typeof b.ineCodes === 'object') cur.ineCodes = Object.fromEntries(Object.entries(b.ineCodes).filter(([k, v]) => k in INE.DEFAULT_CODES && /^\d{7}$/.test(String(v))).map(([k, v]) => [k, String(v)]));
  if (Array.isArray(b.watchlist)) cur.watchlist = b.watchlist.slice(0, 20).map((x) => INE.norm(x)).filter(Boolean);
  writeJson(SETTINGS, cur);
  res.json(settings());
});

app.post('/api/refresh', async (req, res) => { await refresh(true); res.json({ ok: true, log: cache.log.slice(0, 20) }); });
app.get('/api/status', (req, res) => res.json({
  log: cache.log, bis: cache.bis ? cache.bis.fetchedAt : null, ine: cache.ine ? { fetchedAt: cache.ine.fetchedAt, meta: cache.ine.meta, errors: cache.ine.errors, sampleKeys: Object.keys(cache.ine.price || {}).slice(0, 15), counts: { price: Object.keys(cache.ine.price || {}).length, sales: Object.keys(cache.ine.sales || {}).length, appraisals: Object.keys(cache.ine.appraisals || {}).length } } : null,
  euribor: cache.euribor ? { value: cache.euribor.value, period: cache.euribor.period } : null, imf: cache.imf ? { fetchedAt: cache.imf.fetchedAt, year: cache.imf.year, countries: Object.keys(cache.imf.countries || {}).length } : null, snapshots: readJson(SNAPS, []).map((x) => x.week), markets: cache.markets ? { fetchedAt: cache.markets.fetchedAt, live: Object.keys(cache.markets.live || {}), eurostat: !!cache.markets.eurostat } : null, faturas: cache.faturas ? { connected: cache.faturas.connected, reason: cache.faturas.reason, invoicesRead: cache.faturas.invoicesRead } : null,
}));

app.use(express.static(path.join(__dirname, 'public'), { setHeaders: (res, f) => { if (/sw\.js$|index\.html$/.test(f)) res.setHeader('Cache-Control', 'no-cache'); } }));

app.listen(PORT, () => {
  console.log(`Near Radar em http://localhost:${PORT}`);
  if (!APP_EMAIL || !APP_PASSWORD) console.warn('AVISO: APP_EMAIL / APP_PASSWORD não definidos — a app está aberta.');
  refresh(false).catch((e) => log('refresh: ' + e.message));
  setInterval(() => refresh(false).catch(() => {}), 60 * 60e3);
});
