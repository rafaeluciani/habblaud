#!/usr/bin/env node
// mensageiro/index.mjs
// O Mensageiro: fica aberto no Mac e manda para o servidor do escritório os arquivos que o Habblaud lê
// (~/.claude/projects/**/*.jsonl, ~/.claude/sessions/*.json, ~/.habblaud/usage/**). Só acrescenta o que mudou.
// Uso: node mensageiro/index.mjs   (config em ~/.habblaud/mensageiro.json; ver mensageiro/README.md)
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, watch, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHUNK, appendBody, chunks, cwdDoTexto, nextBackoff, pastaPermitida, planUpload, relPathOf, validateConfig, wantedInitially, wholeFile } from './lib.mjs';
import { criarProxy } from './proxy.mjs';

/** Reconciliação completa a cada 30 s (também mantém o "visto por último" do servidor fresco; nunca passar de 10 min). */
export const HEARTBEAT_MS = 30_000;
export const DEBOUNCE_MS = 300;
/** Maior arquivo "inteiro" (sessão, uso) que dá para mandar de uma vez: o servidor aceita até 4 MiB por envio. */
export const MAX_INTEIRO = 4 * 1024 * 1024;
/** Tempo máximo de cada pedido ao servidor: conexão pendurada (Mac dormiu, trocou de Wi-Fi) não pode travar o Mensageiro. */
export const TEMPO_LIMITE_MS = 30_000;
/** Quanto do começo de um transcript ler para achar a pasta de trabalho (cwd) da conversa. */
export const LEITURA_CWD = 256 * 1024;

export function caminhosPadrao(home = homedir(), env = process.env) {
  const habblaud = join(home, '.habblaud');
  return {
    configFile: join(habblaud, 'mensageiro.json'),
    raizClaude: env.CLAUDE_CONFIG_DIR?.trim() || join(home, '.claude'),
    raizUsage: env.HABBLAUD_USAGE_DIR?.trim() || join(habblaud, 'usage'),
    arquivoEstado: join(habblaud, 'mensageiro-estado.json'),
    arquivoLog: join(habblaud, 'mensageiro.log'),
  };
}

export function lerConfig(file) {
  if (!existsSync(file)) {
    throw new Error(`não encontrei ${file}. Crie com: {"servidor":"https://SEU-DOMINIO","maquina":"seu-nome","token":"segredo"}`);
  }
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`${file} não é JSON válido: ${err instanceof Error ? err.message : String(err)}`);
  }
  const v = validateConfig(raw);
  if ('errors' in v) throw new Error(`${file} com problemas:\n  - ${v.errors.join('\n  - ')}`);
  return v.config;
}

/** Lista todos os arquivos (recursivo) de uma pasta; pasta ausente = []. */
function listar(dir) {
  const out = [];
  const pilha = [dir];
  while (pilha.length) {
    const atual = pilha.pop();
    let entradas;
    try {
      entradas = readdirSync(atual, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entradas) {
      const p = join(atual, e.name);
      if (e.isDirectory()) pilha.push(p);
      else if (e.isFile()) out.push(p);
    }
  }
  return out;
}

function lerTrecho(file, offset, length) {
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(length);
    const n = readSync(fd, buf, 0, length, offset);
    return n === length ? buf : buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

function msgErro(err) {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Monta o Mensageiro. Tudo injetável para teste: fetchImpl, log, now. `ciclo()` faz uma reconciliação completa;
 * `iniciar()` liga o fs.watch + heartbeat e `parar()` desliga.
 */
export function criarMensageiro({ config, raizClaude, raizUsage, arquivoEstado, fetchImpl = fetch, log = console.log, now = Date.now, tempoLimiteMs = TEMPO_LIMITE_MS, home = homedir() }) {
  const roots = { claude: raizClaude, usage: raizUsage };
  const headers = { Authorization: `Bearer ${config.maquina}:${config.token}`, 'Content-Type': 'application/json' };
  /** rel -> tamanho que o servidor confirmou ter. */
  const remoto = new Map();
  /** rel -> { file, mtimeMs } do último envio bem-sucedido (ou do arquivo que já estava igual no servidor). Serve para
   *  detectar apagados e para reenviar arquivos inteiros reescritos com o mesmo tamanho (o mtime muda). */
  const enviados = new Map(carregarEstado());
  /** Caminhos que o servidor recusou com 400 (nome que ele não aceita etc.): não insistimos até reiniciar. */
  const ignorados = new Set();
  /** Avisos já dados (413, arquivo grande demais) para não encher o log a cada ciclo. */
  const avisados = new Set();
  const sujos = new Set();
  /** Filtro de pastas: nome da pasta em ~/.claude/projects -> a conversa é de uma pasta liberada? (só com resposta certa) */
  const decisaoProjeto = new Map();
  let primeiraVez = true;
  let backoff = 0;
  let timer;
  let heartbeat;
  let watchers = [];
  let rodando = false;
  let pedirOutro = false;
  let pedirCiclo = false;

  function carregarEstado() {
    try {
      const j = JSON.parse(readFileSync(arquivoEstado, 'utf8'));
      if (!Array.isArray(j.enviados)) return [];
      const out = [];
      for (const item of j.enviados) {
        if (!Array.isArray(item) || typeof item[0] !== 'string') continue;
        const v = item[1];
        // formato antigo: só o caminho local; sem mtime, o arquivo inteiro sobe de novo uma vez (é pequeno).
        if (typeof v === 'string') out.push([item[0], { file: v, mtimeMs: undefined }]);
        else if (v && typeof v.file === 'string') out.push([item[0], { file: v.file, mtimeMs: typeof v.mtimeMs === 'number' ? v.mtimeMs : undefined }]);
      }
      return out;
    } catch {
      return [];
    }
  }
  function salvarEstado() {
    try {
      mkdirSync(dirname(arquivoEstado), { recursive: true });
      writeFileSync(arquivoEstado, JSON.stringify({ enviados: [...enviados] }));
    } catch (err) {
      log(`não consegui salvar ${arquivoEstado}: ${msgErro(err)}`);
    }
  }

  async function chamar(method, path, body) {
    // o tempo limite vale para o pedido inteiro, inclusive a leitura da resposta; ao estourar, cai no catch → backoff
    const res = await fetchImpl(`${config.servidor}${path}`, { method, headers, body, signal: AbortSignal.timeout(tempoLimiteMs) });
    let json = {};
    try {
      json = await res.json();
    } catch {
      /* corpo vazio */
    }
    if (res.status === 401) throw new Error(`o servidor recusou o token da máquina "${config.maquina}" (401): confira "token" em mensageiro.json e HABBLAUD_MIRROR_TOKENS no servidor`);
    return { status: res.status, json: json ?? {} };
  }

  async function estadoRemoto() {
    const r = await chamar('GET', '/api/mirror/state');
    if (r.status !== 200) throw new Error(`GET /api/mirror/state devolveu ${r.status}: ${r.json?.error ?? ''}`);
    remoto.clear();
    for (const [rel, size] of Object.entries(r.json.files ?? {})) remoto.set(rel, size);
  }

  function avisarUmaVez(chave, msg) {
    if (avisados.has(chave)) return;
    avisados.add(chave);
    log(msg);
  }

  /** 400 = o servidor nunca vai aceitar este caminho: avisa uma vez e para de tentar (sem backoff). */
  function ignorar(rel, r, acao) {
    ignorados.add(rel);
    enviados.delete(rel);
    log(`o servidor recusou ${acao} ${rel} (400: ${r.json?.error ?? 'pedido inválido'}); vou ignorar este arquivo até o Mensageiro reiniciar`);
  }

  /** 413 = grande demais ou máquina sem espaço no servidor: pula o arquivo neste ciclo (sem backoff). */
  function pularGrande(rel, r) {
    avisarUmaVez(`413:${rel}`, `o servidor não aceitou ${rel} (413: ${r.json?.error ?? 'grande demais'}); pulo por enquanto e tento de novo no próximo ciclo`);
  }

  /** Arquivo inteiro (sessão, uso, contexto): um só envio do byte 0, sempre que o mtime mudar desde o último envio. */
  async function enviarInteiro(file, rel, size, mtimeMs) {
    const anterior = enviados.get(rel);
    if (size === 0) return; // vazio: espera o próximo conteúdo (mesma regra de planUpload)
    const mesmoMtime = anterior !== undefined && anterior.mtimeMs === mtimeMs;
    // o /api/mirror/state do servidor só lista .claude/: para usage/ o registro local (mtime) é a única referência
    if (rel.startsWith('usage/') ? mesmoMtime : mesmoMtime && remoto.get(rel) === size) return;
    if (size > MAX_INTEIRO) {
      avisarUmaVez(`grande:${rel}`, `${rel} tem ${size} bytes, acima do limite de ${MAX_INTEIRO} para arquivos inteiros; não vou enviar`);
      return;
    }
    let bytes;
    try {
      bytes = readFileSync(file);
    } catch {
      return; // sumiu entre a listagem e o envio
    }
    if (bytes.length === 0 || bytes.length > MAX_INTEIRO) return; // mudou no meio do caminho: o próximo ciclo resolve
    const r = await chamar('POST', '/api/mirror/append', appendBody(rel, 0, bytes));
    if (r.status === 200) {
      remoto.set(rel, r.json.size);
      // guarda o mtime lido ANTES de ler o conteúdo: se o arquivo mudar depois, o próximo ciclo reenvia
      enviados.set(rel, { file, mtimeMs });
      avisados.delete(`413:${rel}`);
      return;
    }
    if (r.status === 400) return ignorar(rel, r, 'o envio de');
    if (r.status === 413) return pularGrande(rel, r);
    throw new Error(`POST /api/mirror/append ${rel} devolveu ${r.status}: ${r.json?.error ?? ''}`);
  }

  /** Transcript (.jsonl): só cresce, então manda só o pedaço novo (por tamanho). */
  async function enviarTranscript(file, rel, size, mtimeMs) {
    let plan = planUpload(rel, size, remoto.get(rel));
    if (!plan) {
      if (size > 0 && remoto.get(rel) === size) enviados.set(rel, { file, mtimeMs });
      return;
    }
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      let conflito = false;
      for (const c of chunks(plan.from, size, CHUNK)) {
        const bytes = lerTrecho(file, c.offset, c.length);
        if (bytes.length === 0) break;
        const r = await chamar('POST', '/api/mirror/append', appendBody(rel, c.offset, bytes));
        if (r.status === 200) {
          remoto.set(rel, r.json.size);
          continue;
        }
        if (r.status === 409 && typeof r.json.size === 'number') {
          // o servidor tem outro tamanho: recomeça de onde ele está (ou do zero, se ele tem mais que nós)
          remoto.set(rel, r.json.size);
          conflito = true;
          break;
        }
        if (r.status === 400) return ignorar(rel, r, 'o envio de');
        if (r.status === 413) return pularGrande(rel, r);
        throw new Error(`POST /api/mirror/append ${rel} devolveu ${r.status}: ${r.json?.error ?? ''}`);
      }
      if (!conflito) {
        enviados.set(rel, { file, mtimeMs });
        avisados.delete(`413:${rel}`);
        return;
      }
      plan = planUpload(rel, size, remoto.get(rel));
      if (!plan) {
        enviados.set(rel, { file, mtimeMs });
        return;
      }
    }
    log(`${rel}: o servidor mudou de tamanho duas vezes seguidas; tento de novo no próximo ciclo`);
  }

  async function enviarArquivo(file, rel) {
    if (ignorados.has(rel)) return;
    let st;
    try {
      st = statSync(file);
    } catch {
      return; // sumiu entre a listagem e o envio
    }
    if (!st.isFile()) return;
    if (wholeFile(rel)) await enviarInteiro(file, rel, st.size, st.mtimeMs);
    else await enviarTranscript(file, rel, st.size, st.mtimeMs);
  }

  function cwdDoArquivo(file) {
    try {
      const st = statSync(file);
      return cwdDoTexto(lerTrecho(file, 0, Math.min(st.size, LEITURA_CWD)).toString('utf8'));
    } catch {
      return undefined;
    }
  }

  /**
   * O arquivo pode subir, pelo filtro "pastas" de mensageiro.json? true/false; undefined = ainda não dá para saber (a
   * conversa não gravou a pasta de trabalho): não sobe e não apaga, tenta de novo na próxima mudança ou ciclo.
   * Sem filtro, tudo sobe. Uso (usage/) só tem números, sobe sempre.
   */
  function permitido(rel, file) {
    if (!config.pastas || rel.startsWith('usage/')) return true;
    if (rel.startsWith('.claude/sessions/')) {
      const cwd = cwdDoArquivo(file);
      return cwd === undefined ? undefined : pastaPermitida(cwd, config.pastas, home);
    }
    const projeto = rel.split('/')[2];
    if (!projeto) return false;
    if (decisaoProjeto.has(projeto)) return decisaoProjeto.get(projeto);
    // todas as conversas de uma pasta de ~/.claude/projects têm a mesma pasta de trabalho: basta achar uma
    const candidatos = [file, ...listar(join(raizClaude, 'projects', projeto)).filter((f) => f.endsWith('.jsonl') && f !== file)];
    for (const f of candidatos) {
      const cwd = cwdDoArquivo(f);
      if (cwd === undefined) continue;
      const ok = pastaPermitida(cwd, config.pastas, home);
      decisaoProjeto.set(projeto, ok);
      return ok;
    }
    return undefined;
  }

  /** Vale apagar no servidor? Transcripts e sessões: se ele tem. usage/ (que o /state não lista): se já enviamos. */
  function servidorTem(rel) {
    return remoto.has(rel) || (wholeFile(rel) && enviados.has(rel));
  }

  /** Arquivo parado há mais de 7 dias que o servidor não tem: é histórico, não sobe (vale em todo ciclo, não só no
   *  primeiro; senão o histórico inteiro subiria no 2º ciclo, e o que o servidor podar em 30 dias voltaria a subir). */
  function velhoDemais(rel, mtimeMs, agora) {
    const conhecido = remoto.has(rel) || (rel.startsWith('usage/') && enviados.has(rel));
    return !wantedInitially(mtimeMs, agora, conhecido);
  }

  async function apagar(rel) {
    if (ignorados.has(rel)) return;
    const r = await chamar('POST', '/api/mirror/delete', JSON.stringify({ path: rel }));
    if (r.status === 400) return ignorar(rel, r, 'apagar');
    if (r.status !== 200) throw new Error(`POST /api/mirror/delete ${rel} devolveu ${r.status}: ${r.json?.error ?? ''}`);
    remoto.delete(rel);
    enviados.delete(rel);
  }

  /** Reconciliação completa: compara o disco com o servidor e manda o que falta. */
  async function ciclo() {
    try {
      // o que o fs.watch marcar daqui em diante entra no próximo dreno; o que já estava marcado esta varredura cobre
      sujos.clear();
      await estadoRemoto();
      const agora = now();
      const locais = new Map();
      const paraEnviar = [];
      for (const file of [...listar(raizClaude), ...listar(raizUsage)]) {
        const rel = relPathOf(file, roots);
        if (!rel || ignorados.has(rel)) continue;
        let mtime;
        try {
          mtime = statSync(file).mtimeMs;
        } catch {
          continue;
        }
        locais.set(rel, file); // existe no Mac: não é para apagar no servidor, mesmo que não suba
        const ok = permitido(rel, file);
        if (ok === false) {
          // fora das pastas escolhidas: não sobe, e se subiu antes do filtro, sai do servidor
          if (servidorTem(rel)) await apagar(rel);
          continue;
        }
        if (ok === undefined) continue;
        if (!velhoDemais(rel, mtime, agora)) paraEnviar.push([rel, file]);
      }
      for (const [rel, file] of paraEnviar) await enviarArquivo(file, rel);
      for (const rel of [...enviados.keys()]) if (!locais.has(rel) && !ignorados.has(rel) && servidorTem(rel)) await apagar(rel);
      for (const rel of [...enviados.keys()]) if (!locais.has(rel)) enviados.delete(rel);
      primeiraVez = false;
      backoff = 0;
      salvarEstado();
    } catch (err) {
      backoff = nextBackoff(backoff);
      log(`falha ao sincronizar: ${msgErro(err)}. Tento de novo em ${Math.round(backoff / 1000)}s`);
    }
  }

  /**
   * Único lugar que trabalha (nunca dois ao mesmo tempo): faz a reconciliação completa quando é a primeira vez, quando
   * está em backoff ou quando o heartbeat pediu; senão manda só os arquivos que o fs.watch marcou como mexidos.
   */
  async function drenar() {
    if (rodando) {
      pedirOutro = true;
      return;
    }
    rodando = true;
    try {
      if (primeiraVez || backoff || pedirCiclo) {
        pedirCiclo = false;
        await ciclo();
      } else {
        const lista = [...sujos];
        sujos.clear();
        for (const file of lista) {
          const rel = relPathOf(file, roots);
          if (!rel || ignorados.has(rel)) continue;
          let mtime;
          try {
            mtime = statSync(file).mtimeMs;
          } catch {
            mtime = undefined;
          }
          if (mtime === undefined) {
            if (servidorTem(rel)) await apagar(rel);
          } else if (permitido(rel, file) === true && !velhoDemais(rel, mtime, now())) await enviarArquivo(file, rel);
        }
        salvarEstado();
      }
    } catch (err) {
      backoff = nextBackoff(backoff);
      log(`falha ao enviar: ${msgErro(err)}. Tento de novo em ${Math.round(backoff / 1000)}s`);
    } finally {
      rodando = false;
      // em backoff o atraso do backoff manda (substitui um timer curto armado por eventos); senão, o de sempre
      if (backoff) {
        pedirOutro = false;
        agendar(backoff, true);
      } else if (pedirOutro) {
        pedirOutro = false;
        agendar(DEBOUNCE_MS);
      }
    }
  }

  /** Arma o timer só se não houver um pendente (limita o ritmo sem adiar para sempre); `trocar` força o novo atraso. */
  function agendar(ms, trocar = false) {
    if (timer !== undefined) {
      if (!trocar) return;
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = undefined;
      void drenar();
    }, ms);
  }

  function marcar(dir, nome) {
    if (!nome) return;
    const file = join(dir, nome.toString());
    // ~/.claude tem muito mais coisa (debug/, todos/, statsig/...): só os arquivos que interessam acordam o dreno
    if (!relPathOf(file, roots)) return;
    sujos.add(file);
    agendar(backoff || DEBOUNCE_MS);
  }

  function iniciar() {
    for (const dir of [raizClaude, raizUsage]) {
      try {
        mkdirSync(dir, { recursive: true });
        watchers.push(watch(dir, { recursive: true }, (_ev, nome) => marcar(dir, nome)));
      } catch (err) {
        log(`não consegui observar ${dir}: ${msgErro(err)}`);
      }
    }
    heartbeat = setInterval(() => {
      // não chama ciclo() direto: pede ao drenar(), que nunca roda dois trabalhos ao mesmo tempo
      pedirCiclo = true;
      void drenar();
    }, HEARTBEAT_MS);
    agendar(0);
    log(`Mensageiro ligado: máquina "${config.maquina}" → ${config.servidor}`);
    log(config.pastas ? `filtro de pastas ligado: só sobem conversas de ${config.pastas.join(', ')}` : 'sem filtro de pastas: sobem as conversas de todas as pastas');
    if (config.aprovacoes === false) log('aprovações pelo painel desligadas: todo pedido de permissão é respondido na tela deste Mac');
    else if (config.pastas) log('aprovações pelo painel só para pedidos dessas pastas; os outros são respondidos na tela deste Mac');
    if (config.recados === false) log('recados desligados: o painel não consegue digitar nas sessões deste Mac (aprovações continuam)');
  }

  function parar() {
    clearTimeout(timer);
    timer = undefined;
    clearInterval(heartbeat);
    for (const w of watchers) w.close();
    watchers = [];
  }

  return { ciclo, drenar, iniciar, parar, remoto, ignorados };
}

async function main() {
  const p = caminhosPadrao();
  mkdirSync(dirname(p.arquivoLog), { recursive: true });
  const log = (msg) => {
    const linha = `${new Date().toISOString()} ${msg}`;
    console.log(linha);
    try {
      appendFileSync(p.arquivoLog, linha + '\n');
    } catch {
      /* sem log em disco */
    }
  };
  let config;
  try {
    config = lerConfig(p.configFile);
  } catch (err) {
    console.error(msgErro(err));
    process.exit(2);
  }
  const m = criarMensageiro({ config, raizClaude: p.raizClaude, raizUsage: p.raizUsage, arquivoEstado: p.arquivoEstado, log });
  m.iniciar();
  let proxy;
  if (config.proxy !== false) {
    proxy = criarProxy({ config, porta: config.porta, log });
    try {
      const porta = await proxy.iniciar();
      log(`proxy dos hooks ligado em http://127.0.0.1:${porta} → ${config.servidor}`);
    } catch (err) {
      proxy = undefined;
      if (err && err.code === 'EADDRINUSE') {
        log(`a porta ${config.porta} já está em uso (um Habblaud local?). Ou feche-o, ou mude a porta dele com HABBLAUD_PORT=4749, ou ponha "proxy": false em mensageiro.json. Seguindo só com o envio de arquivos.`);
      } else {
        log(`proxy não subiu: ${err instanceof Error ? err.message : err}`);
      }
    }
  }
  const sair = () => {
    proxy?.parar();
    m.parar();
    process.exit(0);
  };
  process.on('SIGINT', sair);
  process.on('SIGTERM', sair);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) void main();
