// mensageiro/proxy.mjs
// Abre no Mac a porta que os hooks do Claude Code já usam (127.0.0.1:4747) e repassa só as rotas deles para o servidor
// do escritório, com o token da máquina. Assim um pedido de permissão nascido aqui aparece no painel na nuvem.
import http from 'node:http';
import { isIP } from 'node:net';
import { homedir } from 'node:os';
import { pastaPermitida } from './lib.mjs';

export const ROTAS = [/^\/api\/permissions$/, /^\/api\/permissions\/[^/]+\/wait$/, /^\/api\/mod\/inbox$/, /^\/api\/mod\/inbox\/ack$/, /^\/api\/mod\/summary$/];
/** O /wait do hook de permissão fica pendurado esperando a resposta humana: precisa de folga. */
export const TIMEOUT_MS = 60_000;

export function rotaPermitida(pathname) {
  return ROTAS.some((re) => re.test(pathname));
}

// Mesmas regras de Host do guarda do servidor local (server/http/guard.ts: hostnameOf + isLoopbackHost), que este
// proxy substitui na porta 4747: como ele acrescenta o token da máquina, só atende quem fala pelo loopback.
function hostnameOf(value) {
  if (!value) return undefined;
  const v = value.trim().toLowerCase();
  if (!v) return undefined;
  if (v.startsWith('[')) {
    const end = v.indexOf(']');
    if (end < 0) return undefined;
    const rest = v.slice(end + 1);
    if (rest && !portaValida(rest)) return undefined;
    return v.slice(1, end);
  }
  const m = /^([a-z0-9._-]+)(:\d{1,5})?$/.exec(v);
  if (m?.[2] && !portaValida(m[2])) return undefined;
  return m ? m[1].replace(/\.$/, '') : undefined;
}

function portaValida(sufixo) {
  if (!/^:\d{1,5}$/.test(sufixo)) return false;
  const n = Number(sufixo.slice(1));
  return n >= 1 && n <= 65_535;
}

/** Host do loopback (`localhost`, `*.localhost`, 127.x, `[::1]`; porta ignorada)? Sem Host (HTTP/1.0, curl antigo): aceito. */
export function hostLocal(host) {
  if (host === undefined) return true;
  const nome = hostnameOf(host);
  if (!nome) return false;
  if (nome === 'localhost' || nome.endsWith('.localhost') || nome === '::1') return true;
  return isIP(nome) === 4 && nome.startsWith('127.');
}

function recusar(res, status, error) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error }));
}

function lerCorpo(req) {
  return new Promise((resolve, reject) => {
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', () => resolve(Buffer.concat(partes)));
    req.on('error', reject);
  });
}

/**
 * criarProxy({ config, porta = config.porta, fetchImpl = fetch, log }) → { iniciar(): Promise<porta>, parar() }.
 * porta 0 = qualquer livre (testes). Erros de porta ocupada (EADDRINUSE) rejeitam a promessa de iniciar().
 */
export function criarProxy({ config, porta = config.porta, fetchImpl = fetch, log = console.log, home = homedir() }) {
  const auth = `Bearer ${config.maquina}:${config.token}`;
  const server = http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      return recusar(res, 400, 'endereço inválido');
    }
    // DNS rebinding e CSRF: os hooks são curl/node pelo loopback e nunca mandam Origin; um navegador sempre manda.
    if (!hostLocal(req.headers.host)) return recusar(res, 403, 'Host não permitido: o Mensageiro só atende pelo loopback');
    if (req.headers.origin !== undefined) return recusar(res, 403, 'Origem não permitida');
    const metodo = req.method ?? 'GET';
    if (!['GET', 'HEAD', 'OPTIONS'].includes(metodo) && !/^application\/json\s*(;|$)/i.test((req.headers['content-type'] ?? '').trim())) {
      return recusar(res, 415, 'envie o corpo como JSON (Content-Type: application/json)');
    }
    if (!rotaPermitida(url.pathname)) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'o Mensageiro só repassa as rotas dos hooks (permissões, inbox, summary)' }));
      return;
    }
    // "recados": false em mensageiro.json: a caixa de recados responde vazia aqui mesmo, sem perguntar ao servidor.
    // Assim ninguém no painel consegue digitar nas sessões deste Mac; as aprovações de permissão seguem normais.
    if (config.recados === false && /^\/api\/mod\/inbox(\/ack)?$/.test(url.pathname)) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(url.pathname.endsWith('/ack') ? { ok: true } : { messages: [] }));
      return;
    }
    // Pedidos de permissão que não vão para o painel: "aprovacoes": false (nenhum) ou fora das "pastas" escolhidas.
    // Respondemos 404 aqui mesmo, sem nada sair do Mac: o hook entende "sem desvio" e o Claude pergunta na tela local.
    if (/^\/api\/permissions(\/|$)/.test(url.pathname)) {
      const semPainel = (motivo) => recusar(res, 404, motivo);
      if (config.aprovacoes === false) return semPainel('aprovações pelo painel desligadas neste Mac');
      if (config.pastas && metodo === 'POST' && url.pathname === '/api/permissions') {
        let cwd;
        try {
          const lido = await lerCorpo(req);
          req.corpoLido = lido;
          cwd = JSON.parse(lido.toString('utf8'))?.cwd;
        } catch {
          cwd = undefined;
        }
        if (!pastaPermitida(cwd, config.pastas, home)) return semPainel('pasta fora do filtro: pergunte na tela local');
      }
    }
    // Hook desistiu (fechou a conexão): cancela a chamada ao servidor, que assim larga o /wait na hora.
    const ctrl = new AbortController();
    let clienteSaiu = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clienteSaiu = true;
        ctrl.abort();
      }
    });
    try {
      const corpo = req.corpoLido ?? (await lerCorpo(req));
      const headers = { Authorization: auth };
      if (req.headers['content-type']) headers['Content-Type'] = req.headers['content-type'];
      const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
      let resp;
      try {
        resp = await fetchImpl(`${config.servidor}${url.pathname}${url.search}`, {
          method: metodo,
          headers,
          body: metodo === 'GET' || metodo === 'HEAD' ? undefined : corpo,
          signal: ctrl.signal,
        });
      } finally {
        clearTimeout(t);
      }
      const out = {};
      for (const [k, v] of resp.headers) if (!['transfer-encoding', 'connection', 'content-encoding', 'content-length'].includes(k)) out[k] = v;
      const bytes = Buffer.from(await resp.arrayBuffer());
      res.writeHead(resp.status, out);
      res.end(bytes);
    } catch (err) {
      if (clienteSaiu) return;
      log(`proxy: não consegui falar com ${config.servidor} (${err instanceof Error ? err.message : err})`);
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'servidor do escritório fora de alcance' }));
      } else res.destroy();
    }
  });
  return {
    iniciar() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(porta, '127.0.0.1', () => {
          server.off('error', reject);
          server.on('error', (e) => log(`proxy: ${e.message}`));
          resolve(server.address().port);
        });
      });
    },
    parar() {
      server.close();
    },
  };
}
