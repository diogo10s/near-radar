# Near Radar — notas para o Claude
- Node/Express + PWA (Leaflet, Chart.js). `npm install && npm start`, porta 3000. Sem credenciais = modo local aberto.
- Não peças chaves a ninguém: os dados são públicos (INE, BIS, BCE, Eurostat). Casafari/ruínas/cenário estão em `data/*.json`.
- Mostra sempre probabilidades, não certezas. Não inventes dados: se faltar, diz que falta.
- Para publicar online: define APP_EMAIL, APP_PASSWORD, SESSION_SECRET e DATA_DIR (volume). Nunca commits de segredos.
