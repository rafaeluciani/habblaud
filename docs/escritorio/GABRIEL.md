# Para o Gabriel: ligar o seu Mac ao escritório

Cole isto no Claude Code (na pasta inicial, `cd ~`), trocando SEU-DOMINIO e SEGREDO pelo que o Rafael mandar.
Antes, o repositório `rafaeluciani/habblaud` precisa estar público no GitHub; sem isso o clone do passo 1 falha.

---

Preciso ligar meu Mac ao painel do escritório da agência (um Habblaud na nuvem). Faça, nesta ordem, e me explique
cada passo em português simples:

1. `git clone -b escritorio https://github.com/rafaeluciani/habblaud.git ~/agencia-escritorio/habblaud` e
   `cd ~/agencia-escritorio/habblaud && npm ci`.
2. Crie `~/.habblaud/mensageiro.json` com `{ "servidor": "https://SEU-DOMINIO", "maquina": "gabriel", "token": "SEGREDO" }`
   e `chmod 600` nele. Opcional, no mesmo arquivo:
   - `"pastas": ["ecom-bodysculpt", "resulta"]`: só sobem as conversas do Claude abertas nessas pastas (ou em
     subpastas delas). Vale o nome da pasta ou o caminho completo (`~/ecom-bodysculpt`). Sem a linha, sobem todas.
     Se alguma conversa de fora já tinha subido, o Mensageiro apaga do servidor no ciclo seguinte.
   - O filtro de pastas vale também para os pedidos de permissão: pedido de uma pasta fora da lista não sai do Mac, e o
     Claude pergunta na sua tela, como sempre.
   - `"recados": false`: ninguém no painel consegue digitar nas suas sessões; as aprovações de permissão continuam.
   - `"aprovacoes": false`: nenhum pedido de permissão vai para o painel; tudo é respondido na sua tela.
   Exemplo: `{ "servidor": "...", "maquina": "gabriel", "token": "...", "pastas": ["ecom-bodysculpt"], "recados": false }`
3. Rode `npm run mensageiro:install` e depois `npm run mensageiro:status`; me mostre a saída.
4. Rode `npm run usage:install` (barra de uso do plano no painel).
5. Confira `tail -20 ~/.habblaud/mensageiro.log`: deve dizer "Mensageiro ligado". Se aparecer 401, o token está errado.
6. Rode `npm run hooks:install` e depois `npm run mensageiro:install` de novo (isso deixa o Rafael aprovar permissões
   do seu Claude pelo painel).

Requisito: Node 22.12 ou mais novo (`node -v`). Se for mais velho, instale pelo site nodejs.org antes.

Bom saber (me avise se algo disto me afetar):

- Arquivos ou pastas com acento ou símbolos no nome (fora de letras sem acento, números, espaço e `. _ ~ @ + -`) não
  vão para o painel; o Mensageiro pula esse arquivo e deixa uma linha no log para cada um.
- Na primeira vez, só vão as conversas mexidas nos últimos 7 dias; o histórico mais antigo fica só no Mac.
- O Mensageiro que liga sozinho com o Mac só enxerga a pasta padrão `~/.claude`; `CLAUDE_CONFIG_DIR` do terminal não
  vale para ele.
- Depois de atualizar o Node ou mudar a pasta `~/agencia-escritorio/habblaud` de lugar, rode
  `npm run mensageiro:install` de novo.

---

Depois abra https://SEU-DOMINIO no navegador, entre com usuário `gabriel` e a senha que o Rafael te passou.
