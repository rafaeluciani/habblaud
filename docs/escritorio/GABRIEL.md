# Para o Gabriel: ligar o seu Mac ao escritório

Cole isto no Claude Code (na pasta inicial, `cd ~`), trocando SEU-DOMINIO e SEGREDO pelo que o Rafael mandar:

---

Preciso ligar meu Mac ao painel do escritório da agência (um Habblaud na nuvem). Faça, nesta ordem, e me explique
cada passo em português simples:

1. `git clone -b escritorio https://github.com/rafagaecommerce/habblaud.git ~/agencia-escritorio/habblaud` e
   `cd ~/agencia-escritorio/habblaud && npm ci`.
2. Crie `~/.habblaud/mensageiro.json` com `{ "servidor": "https://SEU-DOMINIO", "maquina": "gabriel", "token": "SEGREDO" }`
   e `chmod 600` nele.
3. Rode `npm run mensageiro:install` e depois `npm run mensageiro:status`; me mostre a saída.
4. Rode `npm run usage:install` (barra de uso do plano no painel).
5. Confira `tail -20 ~/.habblaud/mensageiro.log`: deve dizer "Mensageiro ligado". Se aparecer 401, o token está errado.

Requisito: Node 22.12 ou mais novo (`node -v`). Se for mais velho, instale pelo site nodejs.org antes.

Bom saber (me avise se algo disto me afetar):

- Pastas de projeto com acento ou símbolos no nome (fora de letras sem acento, números, espaço e `. _ ~ @ + -`) não
  vão para o painel; o Mensageiro pula a pasta e deixa uma linha no log.
- Na primeira vez, só vão as conversas mexidas nos últimos 7 dias; o histórico mais antigo fica só no Mac.
- O Mensageiro que liga sozinho com o Mac só enxerga a pasta padrão `~/.claude`; `CLAUDE_CONFIG_DIR` do terminal não
  vale para ele.
- Depois de atualizar o Node ou mudar a pasta `~/agencia-escritorio/habblaud` de lugar, rode
  `npm run mensageiro:install` de novo.

---

Depois abra https://SEU-DOMINIO no navegador, entre com usuário `gabriel` e a senha que o Rafael te passou.
