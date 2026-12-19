# Escritório da agência: instalação

O que é: um Habblaud rodando num servidor na nuvem (Hostinger) que mostra, num só painel com login, o que os agentes
do Claude Code estão fazendo no Mac do Rafael e no Mac do Gabriel. Cada Mac roda um programinha (o Mensageiro) que
manda para o servidor os arquivos que o Habblaud lê.

## 1. Servidor (uma vez)

1. Contrate o Hostinger KVM 2 com Ubuntu 24.04 (região São Paulo) e cole sua chave SSH pública.
2. (Opcional) Crie um registro A `escritorio.SEUDOMINIO` apontando para o IP do servidor. Sem domínio, o instalador
   usa `<ip-com-hifens>.sslip.io`, que já funciona com HTTPS.
3. Entre no servidor e rode (o fork `rafaeluciani/habblaud` precisa estar público no GitHub, ou troque o endereço
   abaixo pelo certo, senão o download falha):

    ```bash
    ssh root@IP_DO_SERVIDOR
    curl -fsSL https://raw.githubusercontent.com/rafaeluciani/habblaud/escritorio/deploy/escritorio/instalar.sh -o instalar.sh
    DOMINIO=escritorio.SEUDOMINIO bash instalar.sh
    ```

4. Gere os hashes (um por pessoa para o painel, um por máquina para o Mensageiro). No próprio servidor:

    ```bash
    cd /opt/habblaud
    npm run escritorio:hash -- --name rafael     # senha do painel do Rafael
    npm run escritorio:hash -- --name gabriel    # senha do painel do Gabriel
    npm run escritorio:hash -- --name rafael     # segredo da MÁQUINA do Rafael (outro segredo, não a senha)
    npm run escritorio:hash -- --name gabriel    # segredo da MÁQUINA do Gabriel
    ```

   Cada comando imprime uma linha `nome:scrypt:...`, já com o nome na frente. Abra o arquivo com
   `nano /etc/habblaud/escritorio.env` e troque cada marcador INTEIRO pela linha certa: `HASH_AQUI_PAINEL_RAFAEL` e
   `HASH_AQUI_PAINEL_GABRIEL` (em `HABBLAUD_REMOTE_USERS`) pelas duas primeiras; `HASH_AQUI_MAQUINA_RAFAEL` e
   `HASH_AQUI_MAQUINA_GABRIEL` (em `HABBLAUD_MIRROR_TOKENS`) pelas duas últimas. Não escreva o nome de novo antes da
   linha: `rafael:rafael:scrypt:...` é recusado e desliga o painel.
   Cada senha ou segredo precisa ter pelo menos 12 caracteres. Nome de máquina: só letras minúsculas, números e hífen
   (até 32, sem começar com hífen), igual ao `maquina` do `mensageiro.json` daquele Mac. O painel precisa das duas
   listas: se só `HABBLAUD_MIRROR_TOKENS` estiver preenchida, o servidor avisa no log, e sem a lista de login nem o
   painel abre nem os Mensageiros conseguem entregar nada.
5. `systemctl restart habblaud` e abra `https://SEU-DOMINIO` no navegador: tela de login.

## 2. Cada Mac (Rafael e Gabriel)

Precisa do Node 22.12 ou mais novo (`node -v`); se for mais velho, instale pelo site nodejs.org antes. Se a pasta
`~/agencia-escritorio/habblaud` já existe, pule o `git clone` e rode `git pull` dentro dela. No `mensageiro.json`,
troque `NOME-DA-MAQUINA` por `rafael` no Mac do Rafael e por `gabriel` no do Gabriel (o mesmo nome do hash da
máquina), e `SEGREDO-DA-MAQUINA` pelo segredo daquela máquina.

```bash
git clone -b escritorio https://github.com/rafaeluciani/habblaud.git ~/agencia-escritorio/habblaud
cd ~/agencia-escritorio/habblaud
npm ci
mkdir -p ~/.habblaud
cat > ~/.habblaud/mensageiro.json <<'EOF'
{ "servidor": "https://SEU-DOMINIO", "maquina": "NOME-DA-MAQUINA", "token": "SEGREDO-DA-MAQUINA" }
EOF
chmod 600 ~/.habblaud/mensageiro.json
npm run mensageiro:install
npm run mensageiro:status
npm run hooks:install        # permissões pelo painel
npm run mensageiro:install   # de novo, para o Mensageiro recarregar com o proxy
```

Com isso, quando o Claude Code pedir uma permissão ('Do you want to…') em qualquer um dos Macs, o pedido aparece no
painel e quem estiver logado pode aprovar ou recusar; o terminal continua mostrando o diálogo e vale quem responder
primeiro.

Para a barra de uso do plano (quanto da cota semanal já foi) aparecer no painel, rode também `npm run usage:install`
no Mac (grava `~/.habblaud/usage`, que o Mensageiro envia).

Bom saber:

- Arquivos ou pastas com acento ou símbolos no nome (fora de letras sem acento, números, espaço e `. _ ~ @ + -`) não
  aparecem no painel: o Mensageiro pula esse arquivo e deixa uma linha no log para cada um.
- Na primeira vez, só vão as conversas mexidas nos últimos 7 dias. O histórico mais antigo fica só no Mac.
- O Mensageiro que liga sozinho com o Mac só enxerga a pasta padrão `~/.claude`. Se alguém usa `CLAUDE_CONFIG_DIR`
  no terminal para apontar outra pasta, isso não vale para ele.

## 3. Atualizar

Servidor: `DOMINIO=... bash /opt/habblaud/deploy/escritorio/instalar.sh` de novo. Mac: `git pull` e
`npm run mensageiro:install` de novo (também depois de atualizar o Node ou de mudar a pasta do repositório de lugar).

## 4. Se algo der errado

- Painel não abre: `journalctl -u habblaud -n 50` e `journalctl -u caddy -n 50` no servidor.
- Máquina aparece "máquina sem contato há mais de 10 min": o Mensageiro parou. No Mac: `npm run mensageiro:status` e
  `tail -50 ~/.habblaud/mensageiro.log`.
- Token recusado (401 no log do Mensageiro): o segredo em `mensageiro.json` não bate com o hash em
  `HABBLAUD_MIRROR_TOKENS`.
- Trocar uma senha: gere um hash novo, troque no `.env`, `systemctl restart habblaud`. As sessões daquela pessoa
  caem; as da outra ficam.
