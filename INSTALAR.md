# Near Radar — instalar com o Claude

App de análise imobiliária de Portugal (por concelho) e do mundo: época cash/crédito, fim de ciclo, distorção de mercado,
zonas de liquidez e de oportunidade (ruína → renovada), cenário macro e margem de reabilitação.
**Não leva chaves nem contas de ninguém.** Usa só dados públicos (INE, BIS, BCE, Eurostat), que a app vai buscar sozinha.

## Instalar (2 minutos)
1. Descarrega e extrai esta pasta.
2. Abre o **Claude Code** (ou o Claude com acesso a ficheiros) dentro da pasta e escreve:
   > Instala e arranca esta app (vê o INSTALAR.md e o README.md) e diz-me o endereço para abrir.
   
   Ou, à mão (precisa de Node 20+): `npm install && npm start` e abre http://localhost:3000
3. Na primeira abertura demora 1–2 minutos a recolher os dados. O teste histórico e as 5.000 simulações correm em segundo plano.

## Pôr online (opcional)
Qualquer alojamento Node serve (Railway, Render…): define `APP_EMAIL`, `APP_PASSWORD`, `SESSION_SECRET` e um volume em `DATA_DIR`
(ver `.env.example`). **Nunca** publiques sem login.

## Atualizar (opcional)
Os ficheiros em `data/` são análises que alguém atualiza de tempos a tempos. Pede ao Claude:
- `data/casafari.json` e `data/ruins.json`: preços pedidos e preços de ruínas por concelho (precisa de uma conta Casafari tua, ou preenches à mão).
- `data/scenario.json`: cenário macro e probabilidades. **É a visão do autor**: revê-a e ajusta a `thesis` e os pesos aos teus.
- `data/narrative.json` e `data/buzz.json`: inclinações regionais e notícias.
Sugestão de tarefa semanal: "Revê o data/scenario.json com notícias da semana e explica o que mudou."

## Privacidade
Os dados do INE/BIS são públicos. Os ficheiros `data/` são estimativas e opiniões, não aconselhamento financeiro; probabilidades, não certezas.
