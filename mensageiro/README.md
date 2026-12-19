# Mensageiro

Programa pequeno (Node ≥ 22, sem dependências) que fica aberto no Mac e envia para o Habblaud do escritório, em tempo
quase real, os arquivos que ele lê: `~/.claude/projects/**/*.jsonl`, `~/.claude/sessions/*.json` e
`~/.habblaud/usage/**`. Só manda o que mudou (transcripts por acréscimo, os outros inteiros).

- Config: `~/.habblaud/mensageiro.json` → `{ "servidor": "https://...", "maquina": "nome", "token": "segredo" }`
- Opcionais: `"pastas": ["ecom-bodysculpt", "~/resulta"]` (só sobem conversas e sessões cuja pasta de trabalho é uma
  dessas ou fica dentro delas; o uso sobe sempre; o que ficou de fora e já estava no servidor é apagado lá) e
  `"recados": false` (o proxy responde a caixa de recados vazia, sem consultar o servidor: ninguém digita nas sessões
  deste Mac pelo painel; aprovações seguem) e `"aprovacoes": false` (nenhum pedido de permissão sai do Mac). Com
  `pastas`, pedido de permissão de fora da lista também não sai: o proxy responde 404 e o Claude pergunta na tela local.
- Ligar sempre: `npm run mensageiro:install` (launchd); `npm run mensageiro:status`; `npm run mensageiro:uninstall`
- Rodar à mão: `npm run mensageiro`
- Logs: `~/.habblaud/mensageiro.log` (e `mensageiro.out.log`/`mensageiro.err.log` do launchd)
- Estado: `~/.habblaud/mensageiro-estado.json` (o que já foi enviado; pode apagar, ele refaz)

Na primeira vez sobem só arquivos mexidos nos últimos 7 dias. A cada 30 s ele confere tudo de novo (e esse contato é o
que mantém a máquina "online" no painel). Servidor fora do ar: tenta de novo com espera crescente (1 s → 60 s).

Arquivos: `lib.mjs` (peças puras), `index.mjs` (programa), `instalar.mjs` (launchd), `proxy.mjs` (Fase 2: repassa os
hooks locais do Claude Code para o servidor). Testes: `*.test.ts` (vitest).

## Aprovar permissões e mandar recados pelo painel (Fase 2)

O Mensageiro também abre `http://127.0.0.1:4747` no Mac (a porta que os hooks do Claude Code já usam) e repassa só as
rotas dos hooks para o servidor. Para isso funcionar, os hooks precisam estar instalados no Mac:
`npm run hooks:install` (permissões) e o plugin `habblaud-mensagens` (recados). Se você também roda um Habblaud local
nesse Mac, mude a porta dele (`HABBLAUD_PORT=4749`) ou desligue o proxy com `"proxy": false` em `mensageiro.json`.
