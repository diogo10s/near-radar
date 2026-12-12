'use strict';
/* Corre os testes históricos fora do processo principal (não bloqueia a app). */
const { parentPort, workerData } = require('worker_threads');
const B = require('./backtest');
const out = {};
for (const h of [4, 8, 20]) out['h' + h] = B.run(Object.assign({}, workerData, { horizon: h, cuts: 5000 }));
try { out.cycle = require('./cycle').run({ hist: workerData.hist, today: workerData.today, sims: 5000 }); } catch (e) { out.cycleError = e.message; }
parentPort.postMessage(out);
