# Escritório da agência: Habblaud multi-máquina com login (desenho)

Data: 18/12/2026. Autores: Rafael (decisões) + Claude (desenho). Base: Habblaud v1.0.11 (MIT), fork em `~/agencia-escritorio/habblaud`, ramo `escritorio`.

## 1. Objetivo

Rafael e Gabriel, cada um no seu computador, abrem um endereço na internet, fazem login e veem a "agência" deles: as salas dos projetos (Ultrafit, Resulta, Waters Edge) com os agentes de IA que estão trabalhando em cada computador, o que cada um está fazendo, o que já foi feito e quanto da cota foi gasto. Quando um agente pede permissão ou precisa de um recado, qualquer um dos dois responde pelo painel, de onde estiver.

Hoje o Habblaud só enxerga o computador onde está instalado, porque lê arquivos locais (`~/.claude/projects/**.jsonl`, `~/.claude/sessions/*.json`, `~/.habblaud/usage/*.json`). Este desenho leva esses arquivos, em tempo real, para um servidor central, e aponta o Habblaud do servidor para eles.

## 2. Decisões já tomadas (com o Rafael)

| Tema | Decisão | Por quê |
|---|---|---|
| Onde fica o painel | Servidor alugado Hostinger KVM 2 (2 vCPU, 8 GB, Ubuntu 24.04, datacenter São Paulo), ~R$ 70/mês na renovação | Fica no ar sem depender de energia/internet de casa. Hetzner estava sem vagas para clientes novos em dez/2026 |
| Onde rodam os agentes do dia a dia | Continuam no Mac do Rafael e no Mac mini do Gabriel | É onde eles trabalham; o uso já está pago pela assinatura Max |
| Robôs de rotina 24h | Continuam nas tarefas agendadas na nuvem do Claude Code (plano Max). Rodar robôs no servidor fica como Fase 3 opcional | Já funciona hoje sem PC ligado e sem custo extra |
| Combustível | Assinatura Max (conta rafaga), como hoje. Nenhuma chave de API nesta entrega | Uso medido no Mac do Rafael: ~US$ 7.500/mês se fosse API; a assinatura custa US$ 200 |
| O que o painel permite fazer | Ver tudo + aprovar permissões + mandar recado. Terminal remoto e abrir sessões novas pelo painel: desligados | Equilíbrio entre utilidade e risco se a senha vazar |
| Login | Um usuário e senha por pessoa (Rafael, Gabriel) | Trocar a senha de um não derruba o outro |
| Fases | 1) ver, 2) agir, 3) robôs no servidor (opcional) | Usar cedo e ajustar |

Aviso registrado: os termos da Anthropic vedam compartilhar uma conta entre duas pessoas. Este projeto não altera a situação atual (a conta rafaga já é usada a dois); a saída, se quiserem regularizar, é uma conta Max própria para o Gabriel (US$ 100/mês). Decisão do Rafael.

## 3. Arquitetura

```
Mac do Rafael                         Servidor Hostinger (Ubuntu)                     Mac mini do Gabriel
~/.claude/{projects,sessions}  --->   /srv/escritorio/maquinas/rafael/.claude   <---  ~/.claude/{projects,sessions}
~/.habblaud/usage              --->   /srv/escritorio/maquinas/rafael/usage     <---  ~/.habblaud/usage
   [mensageiro]  HTTPS+token --->     [Habblaud fork, systemd]                  <--- HTTPS+token [mensageiro]
   mods do Claude Code -> 127.0.0.1:4747 (o mensageiro atende e repassa)
                                      [Caddy: HTTPS automático] <--- navegador do Rafael / Gabriel (login)
```

Três peças:

1. **Mensageiro** (novo, pasta `mensageiro/` no fork): programa Node pequeno que roda em cada Mac como serviço de usuário (LaunchAgent, inicia com o login). Vigia as pastas do Claude Code e manda as mudanças para o servidor. Também atende em `127.0.0.1:4747` no lugar do Habblaud local, para que os mods de permissão e mensagens do Claude Code funcionem sem alteração, repassando os pedidos ao servidor.
2. **Servidor do escritório** (Habblaud fork + módulo novo `server/mirror/`): recebe o que os mensageiros mandam, grava nas pastas-espelho e serve o painel com login. O Habblaud lê as pastas-espelho via `HABBLAUD_CLAUDE_DIRS` (recurso já existente para várias contas), uma "conta" por máquina.
3. **Caddy**: dá o endereço com cadeado (HTTPS) e repassa para a porta remota do Habblaud (4748, a que exige login). Habblaud roda com `HABBLAUD_REMOTE_TRUST_PROXY=127.0.0.1` e `HABBLAUD_REMOTE_INSECURE_HTTP=1` (o TLS é do Caddy, na mesma máquina).

### 3.1 Mensageiro (cada Mac)

- Node >= 22, sem dependências de runtime (mesmo padrão do Habblaud). Config em `~/.habblaud/mensageiro.json`: `{ "servidor": "https://escritorio.exemplo.com", "maquina": "rafael", "token": "..." }`. O token fica só neste arquivo (modo 600).
- Observa com `fs.watch` recursivo: `~/.claude/projects/` (transcripts `*.jsonl`, inclusive `subagents/**`), `~/.claude/sessions/` (registro das sessões abertas) e `~/.habblaud/usage/` (cotas gravadas pelo mod). Debounce de 300 ms por arquivo.
- Envio incremental: para cada arquivo guarda `bytesEnviados`; manda só o que foi acrescentado (`POST /api/mirror/append` com `{path, offset, bytes}` em base64 ou corpo binário). Arquivo truncado/reescrito (tamanho menor que o offset): reenvia inteiro. Arquivo apagado: `POST /api/mirror/delete`. `sessions/<pid>.json` muda sem crescer: tratado como "reenvia inteiro" sempre (é pequeno).
- Carga inicial: na primeira conexão, envia os arquivos alterados nos últimos 7 dias (o resto do histórico não interessa ao escritório). Depois disso, só deltas.
- Fila em memória com reenvio exponencial (1 s a 60 s) quando o servidor está fora do ar; a fila não cresce sem limite: por arquivo guarda só "precisa sincronizar a partir do offset X", então ao reconectar lê do disco e manda o que falta.
- Proxy local dos mods: escuta `127.0.0.1:4747` e repassa ao servidor, com o token, exatamente estas rotas: `POST /api/permissions*`, `GET/POST /api/mod/inbox*`, `GET /api/mod/summary*`, `POST /api/messages/*ack*`. Qualquer outra rota: 404. Como o mod de permissão espera a resposta na mesma conexão (até 5 min), o proxy mantém a conexão aberta e repassa a resposta do servidor. Se o servidor não responder, devolve o mesmo erro que o Habblaud local devolveria fora do ar (o mod então deixa valer o terminal).
- Instalação: `npm run mensageiro:install` grava o LaunchAgent `com.agencia.mensageiro.plist` em `~/Library/LaunchAgents` (mesmo espírito do `service:install` do Habblaud, que é para systemd). `mensageiro:status` e `mensageiro:uninstall`.
- Privacidade: manda o conteúdo inteiro das conversas (é isso que o painel mostra). Não manda nada fora das três pastas acima. Não manda `~/.claude.json` (tem token de login da conta); o nome/plano da conta vai por `HABBLAUD_ACCOUNTS` configurado no servidor.

### 3.2 Servidor: módulo `server/mirror/`

- Rotas novas (fora do gate de login, com autenticação própria por token): `POST /api/mirror/append`, `POST /api/mirror/delete`, `GET /api/mirror/state` (offsets que o servidor tem, para o mensageiro retomar). Token no cabeçalho `Authorization: Bearer <token>`; tokens em `HABBLAUD_MIRROR_TOKENS=rafael:<hash>,gabriel:<hash>` (scrypt, mesmo utilitário de `remote/password.ts`). Comparação em tempo constante.
- Escrita: só dentro de `/srv/escritorio/maquinas/<maquina>/`; caminho recebido é relativo e normalizado; qualquer `..`, caminho absoluto, ou fora das subpastas permitidas (`.claude/projects`, `.claude/sessions`, `usage`) é recusado com 400. Append com `fs.appendFile` no offset conferido (se o offset recebido difere do tamanho atual, responde 409 com o tamanho, e o mensageiro reenvia a partir dali). Limite de 4 MB por requisição e 2 GB por máquina (acima disso, apaga os arquivos mais antigos de `projects/`).
- Limpeza: tarefa diária apaga, nas pastas-espelho, transcripts sem alteração há mais de 30 dias.
- Sessões "vivas": o `registry.ts` hoje confere `process.kill(pid, 0)` para saber se a sessão ainda existe; esse pid é de outra máquina. Alteração: a opção `checkPid` já existe; para pastas-espelho fica `false`, e a vida da sessão passa a ser "arquivo `sessions/<pid>.json` existe" (o Claude Code apaga ao sair e o mensageiro propaga a remoção) com um teto de 10 min sem o mensageiro dar sinal (heartbeat `GET /api/mirror/state` a cada 30 s; sem heartbeat, a máquina aparece como "desconectada" e seus agentes como offline).
- Permissões e mensagens vindas pelo mensageiro: `app.ts` hoje só aceita essas rotas de mod pelo loopback. Alteração: também aceita quando a requisição traz um token de máquina válido; a resposta (aprovado/negado, recado) vem da sessão logada no painel, como já acontece na porta remota com `HABBLAUD_REMOTE_ALLOW=permissions,messages`.
- Vários usuários no login remoto: `remote.ts` hoje tem um usuário (`HABBLAUD_REMOTE_USER` + hash). Alteração: `HABBLAUD_REMOTE_USERS=rafael:<hash>,gabriel:<hash>` (mantendo compatibilidade com a variável antiga). O cookie de sessão passa a incluir o usuário; trocar a senha de um só derruba as sessões dele. `remote:setup` ganha a pergunta "quantos usuários".
- Salas por projeto: `HABBLAUD_PROJECT_MAP="Ultrafit=ecom-bodysculpt,ultrafit*;Resulta=resulta*,meu-assistente*;Waters Edge=waters-edge*,alyssa*,kristel*"`. Cada sala (pasta) ganha o prefixo do projeto no título ("Waters Edge · lps") e a cor do projeto; pastas sem casamento ficam como hoje. Agrupar várias pastas numa sala só não entra nesta versão (mexe no layout do prédio).
- Configuração do Habblaud no servidor (arquivo `/etc/habblaud/escritorio.env`, lido pela unit do systemd):
  `HABBLAUD_CLAUDE_DIRS=/srv/escritorio/maquinas/rafael/.claude,/srv/escritorio/maquinas/gabriel/.claude`;
  `HABBLAUD_ACCOUNTS=[{"configDir":".../rafael/.claude","short":"RAF","name":"Rafael","color":"#f08a3c"},{"configDir":".../gabriel/.claude","short":"GAB","name":"Gabriel","color":"#4aa8e8"}]`;
  `HABBLAUD_USAGE_DIR=/srv/escritorio/maquinas/rafael/usage` (o Habblaud lê uma pasta de uso; a do Gabriel entra via a mesma pasta, com o mensageiro gravando `usage/<conta>.json` com nome distinto por máquina);
  `HABBLAUD_REMOTE_USERS`, `HABBLAUD_REMOTE_ALLOW=permissions,messages`, `HABBLAUD_REMOTE_TRUST_PROXY=127.0.0.1`, `HABBLAUD_REMOTE_INSECURE_HTTP=1`, `HABBLAUD_REMOTE_HOST=127.0.0.1`, `HABBLAUD_TERMINAL=0`, `HABBLAUD_WORLD=0`, `HABBLAUD_MIRROR_TOKENS`, `HABBLAUD_PROJECT_MAP`.
  A porta local 4747 fica só no loopback do servidor (ninguém de fora chega nela).

### 3.3 Servidor: sistema

- Ubuntu 24.04, usuário `escritorio` sem sudo para rodar o Habblaud; SSH só por chave; `ufw` liberando 22, 80, 443; `fail2ban`; atualizações automáticas de segurança.
- Node 22 LTS via NodeSource; Habblaud instalado em `/opt/habblaud` (clone do fork, `npm ci`, `npm run build`), serviço systemd (`npm run service:install` adaptado para unit de sistema, não de usuário, com `EnvironmentFile`).
- Caddy com `escritorio.<domínio>` apontando (registro A) para o IP do servidor; certificado automático. Sem domínio, usa `<ip>.sslip.io` (grátis, também com certificado).
- Monitoramento: Better Stack (já usado no Resulta) ou UptimeRobot batendo em `https://escritorio.../api/health` a cada 5 min, alerta no celular do Rafael.
- Backup: as pastas-espelho são cópias; o original fica nos Macs. Só `/etc/habblaud/escritorio.env` e `<dataDir>/remote-secret` precisam de cópia (guardadas no 1Password/arquivo de chaves do Rafael).

## 4. Fluxos

**Ver (Fase 1).** Claude Code no Mac do Rafael grava uma linha em `projects/<cwd>/<id>.jsonl` → mensageiro detecta em até 300 ms → `POST /api/mirror/append` → servidor grava no espelho → o watcher do Habblaud (já existente) vê o arquivo crescer → SSE para o navegador do Gabriel → o boneco do agente mexe na sala "Ultrafit · ecom-bodysculpt". Latência esperada: 1 a 2 s.

**Aprovar (Fase 2).** Agente no Mac do Rafael pede permissão → mod `habblaud-permissoes` faz `POST 127.0.0.1:4747/api/permissions` → mensageiro repassa ao servidor com o token → painel mostra o pedido → Gabriel clica "permitir" → servidor responde → mensageiro devolve ao mod → Claude Code segue. Se ninguém responder em 5 min, vale o terminal do Rafael (comportamento já existente do mod).

**Recado (Fase 2).** Gabriel escreve no painel → servidor guarda na caixa de entrada da sessão → o mod `habblaud-mensagens` do Mac do Rafael consulta `/api/mod/inbox` (via mensageiro) → entrega ao agente.

**Servidor fora do ar.** Mensageiros guardam os offsets e reenviam ao voltar; nada se perde porque o original está no Mac. Mods recebem erro de conexão e deixam valer o terminal.

**Mac desligado.** A máquina aparece "desconectada" no painel após 10 min sem heartbeat; o histórico do dia continua visível.

## 5. Segurança e privacidade

- Toda comunicação por HTTPS (Caddy). Tokens de máquina com 32 bytes aleatórios, guardados como hash no servidor. Senhas de login com scrypt (já do Habblaud). Cookies HttpOnly, SameSite=Strict, Secure.
- O servidor guarda conversas inteiras (código, textos, dados de clientes que passarem pelas conversas). Mitigação: retenção de 30 dias; disco do servidor só acessível por SSH com chave; sem terminal remoto nem criação de sessões pelo painel.
- Habblaud World desligado (`HABBLAUD_WORLD=0`): nada sai para `server.habblaud.com`.
- O mensageiro nunca executa nada que venha do servidor: só manda arquivos e repassa respostas de permissão para o mod, que já valida o formato.

## 6. Testes

- `server/mirror/*.test.ts` (vitest): autenticação (token certo/errado/ausente), caminhos maliciosos (`..`, absoluto, fora das subpastas), append com offset certo/errado (409), tamanho acima do limite, delete, state.
- `mensageiro/*.test.ts`: cálculo de deltas (cresceu, truncou, apagou), fila e retomada por offset, proxy repassando só as rotas permitidas.
- `server/http/remote.test.ts`: vários usuários, troca de senha derruba só as sessões daquele usuário.
- `server/sources/registry.test.ts`: `checkPid=false` + heartbeat vencido marca sessões como fora.
- Aceite manual (checklist no plano): abrir sessão no Mac do Rafael e ver no navegador do Gabriel em até 2 s; aprovar permissão pelo painel; mandar recado; derrubar o servidor 2 min e ver tudo voltar; desligar o Mac e ver "desconectada".

## 7. Fora do escopo (por enquanto)

- Robôs rodando no servidor (Fase 3): `claude -p` agendado no servidor, logado na conta rafaga, visível num andar "Robôs". Decidir depois da Fase 2.
- Agrupar várias pastas numa única sala por projeto.
- Codex, Grok, OpenCode (podem entrar depois, mesmos mecanismos).
- Ver as tarefas agendadas da nuvem do Claude Code no painel (não ficam em disco em lugar nenhum).

## 8. O que o Rafael faz (ações em contas dele)

1. Contratar Hostinger KVM 2, Ubuntu 24.04, São Paulo. Na criação, colar a chave pública SSH que eu gero no seu Mac (eu te passo o texto).
2. Escolher o endereço: subdomínio de um domínio que vocês já tenham (ex.: `escritorio.ultrafit.com.br`) e criar o registro A apontando para o IP do servidor; ou aceitar o endereço `<ip>.sslip.io` sem comprar nada.
3. Escolher as duas senhas de login (Rafael e Gabriel). Eu gero os hashes.
4. Mandar ao Gabriel o prompt colável de instalação do mensageiro no Mac mini (eu escrevo).

## 9. Custos

| Item | Valor |
|---|---|
| Hostinger KVM 2 | ~R$ 70/mês na renovação (R$ 35 a 43/mês pagando 1 a 2 anos adiantado) |
| Domínio | opcional, ~R$ 40/ano |
| Combustível dos agentes | R$ 0 extra (assinatura Max atual) |
| Monitoramento | R$ 0 (plano grátis) |
