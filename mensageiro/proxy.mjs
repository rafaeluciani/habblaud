// mensageiro/proxy.mjs
// Abre no Mac a porta que os hooks do Claude Code já usam (127.0.0.1:4747) e repassa só as rotas deles para o servidor
// do escritório, com o token da máquina. Assim um pedido de permissão nascido aqui aparece no painel na nuvem.
import http from 'node:http';

export const ROTAS = [/^\/api\/permissions$/, /^\/api\/permissions\/[^/]+\/wait$/, /^\/api\/mod\/inbox$/, /^\/api\/mod\/inbox\/ack$/, /^\/api\/mod\/summary$/];
/** O /wait do hook de permissão fica pendurado esperando a resposta humana: precisa de folga. */
export const TIMEOUT_MS = 60_000;

export function rotaPermitida(pathname) {
  return ROTAS.some((re) => re.test(pathname));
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
export function criarProxy({ config, porta = config.porta, fetchImpl = fetch, log = console.log }) {
  const auth = `Bearer ${config.maquina}:${config.token}`;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (!rotaPermitida(url.pathname)) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'o Mensageiro só repassa as rotas dos hooks (permissões, inbox, summary)' }));
      return;
    }
    try {
      const corpo = await lerCorpo(req);
      const headers = { Authorization: auth };
      if (req.headers['content-type']) headers['Content-Type'] = req.headers['content-type'];
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
      let resp;
      try {
        resp = await fetchImpl(`${config.servidor}${url.pathname}${url.search}`, {
          method: req.method,
          headers,
          body: req.method === 'GET' || req.method === 'HEAD' ? undefined : corpo,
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
          resolve(server.address().port);
        });
      });
    },
    parar() {
      server.close();
    },
  };
}
