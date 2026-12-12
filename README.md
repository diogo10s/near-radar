# Radar Imobiliário

App pessoal de análise imobiliária: preços no mundo (25 países + índice mundial do BIS) e Portugal por concelho (INE), com:

- **Score 0–100 e probabilidades a 12 meses** por concelho (sobe > +3%, lateral, desce < −3%), com inclinação macro/narrativa.
- **Zonas cash / misto / crédito** (verde / amarelo / azul), estimadas por avaliações bancárias ÷ vendas (INE), calibradas à referência nacional.
- **Compradores estrangeiros**: preço pago por nacionais vs. estrangeiros (UE e restantes países) e sua evolução.
- **Desconto anúncio vs. escritura**: preço pedido (Casafari) vs. preço escriturado (INE).
- **Margem de reabilitação** por concelho, com custos reais da app Faturas Rápidas quando houver.

## Fontes
- BIS (stats.bis.org): preços da habitação, juros dos bancos centrais, inflação, câmbio.
- INE (json_indicador): 0012246 preço por domicílio do comprador, 0012234 por categoria, 0014363 vendas, 0012247 avaliações bancárias, 0012248 valor de avaliação.
- BCE: Euribor 12M.
- `data/casafari.json`, `data/buzz.json`, `data/narrative.json`: atualizados semanalmente pela tarefa agendada (commit neste repositório).
- App Faturas: `GET /api/export/costs` com o cabeçalho `x-export-token`.

## Variáveis de ambiente
`APP_EMAIL`, `APP_PASSWORD`, `SESSION_SECRET`, `DATA_DIR` (volume persistente, ex. `/data`), `FATURAS_URL`, `FATURAS_TOKEN`.

## Fase 2
- **Países**: score 0–100, fase do ciclo e probabilidades a 12 meses (BIS + FMI World Economic Outlook: PIB real, desemprego, inflação, com previsões + narrativa `countryTilts` + buzz).
- **Quem compra**: `data/nationalities.json` (INE nacional por nacionalidade, não residentes por região, notas regionais de mediadoras/portais) + preço UE vs. fora da UE por concelho (INE).
- **Alertas**: retrato semanal em `DATA_DIR/snapshots.json`; `/api/alerts` (sessão) e `/api/digest` (cabeçalho `x-digest-token` = `DIGEST_TOKEN`, só leitura) para o email semanal.

## Cenário global e teste de assertividade
- `data/scenario.json` — 3 cenários (somam 100%), cadeias causa→efeito, temas, sinais (triggers), tese do autor, decisões. Revisto semanalmente e em dia de choque.
- `lib/scenario.js` — avalia sinais com dados ao vivo, ajusta probabilidades, calcula inclinação dos concelhos, pressão crédito/cash, inclinação por país, previsão de materiais e ajuste de orçamentos de obra (3/6/12 meses).
- `lib/markets.js` — Eurostat (preços no produtor de materiais, custo de construção) + cotações (Brent, alumínio…) em `data/markets.json`.
- `lib/backtest.js` (corre num worker) — milhares de cortes walk-forward na história BIS desde 1975 (17 países), REITs (VNQ) e petróleo desde 1970; mede acerto, Brier e calibração. `/api/backtest`.
- Separador **Cenário** e resumo no Início.
- `lib/cycle.js` — distorção → fim de ciclo: 5000 simulações walk-forward (BIS, 17 países desde 1975) + reamostragem; corre no worker do teste histórico (`/api/backtest` → `cycle`). Aviso no Início e no topo do separador Portugal.
