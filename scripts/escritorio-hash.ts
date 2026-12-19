// scripts/escritorio-hash.ts
// npm run escritorio:hash — gera "nome:scrypt:..." para colar em HABBLAUD_MIRROR_TOKENS (máquinas) ou
// HABBLAUD_REMOTE_USERS (logins do painel) no .env do servidor. A senha nunca é gravada, só o hash.
//
//   npm run escritorio:hash                      pergunta nome e segredo (escondido)
//   npm run escritorio:hash -- --name rafael     pergunta só o segredo
//   npm run escritorio:hash -- --name x --password y   (automação; cuidado com o histórico do shell)
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MACHINE_RE } from '../server/mirror/tokens';
import { DEFAULT_LOG_N, hashPassword } from '../server/remote/password';
import { tr } from '../shared/i18n';

export const MIN_SECRET = 12;
/**
 * Superconjunto de MACHINE_RE que cobre os nomes de usuário do painel (aceita também ponto e sublinhado).
 * Nomes de máquina (HABBLAUD_MIRROR_TOKENS) precisam satisfazer também MACHINE_RE.
 */
export const NAME_RE = /^[a-z0-9][a-z0-9_.-]{0,31}$/;

export interface HashArgs {
  name?: string;
  password?: string;
  help: boolean;
}

export function parseArgs(argv: string[]): HashArgs {
  const out: HashArgs = { name: undefined, password: undefined, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--name') out.name = argv[++i];
    else if (a === '--password') out.password = argv[++i];
  }
  return out;
}

/** Aviso quando o nome serve para login do painel mas não para token de máquina; undefined se não há o que avisar. */
export function machineNameWarning(name: string): string | undefined {
  if (!NAME_RE.test(name) || MACHINE_RE.test(name)) return undefined;
  return tr(
    'aviso: "{0}" serve para login do painel (HABBLAUD_REMOTE_USERS), mas não para token de máquina (HABBLAUD_MIRROR_TOKENS), que aceita só letras minúsculas, números e hífen',
    [name],
  );
}

export function formatEntry(name: string, hash: string): string {
  return `${name}:${hash}`;
}

export async function generate(name: string, password: string, logN = DEFAULT_LOG_N): Promise<string> {
  if (!NAME_RE.test(name)) {
    throw new Error(tr('nome inválido: use só letras minúsculas, números, ponto, hífen ou sublinhado (até 32)'));
  }
  if (password.length < MIN_SECRET) {
    throw new Error(tr('o segredo precisa ter pelo menos {0} caracteres', [MIN_SECRET]));
  }
  return formatEntry(name, await hashPassword(password, logN));
}

function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((ok) => rl.question(`${question}: `, (a) => { rl.close(); ok(a.trim()); }));
}

/** Pergunta sem ecoar o que é digitado (só no terminal de verdade). Mesmo padrão de scripts/remote-setup.ts. */
function askHidden(question: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) throw new Error(tr('sem terminal para perguntar o segredo: use --password'));
  return new Promise((ok) => {
    process.stderr.write(`${question}: `);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let buf = '';
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stderr.write('\n');
          ok(buf);
          return;
        }
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          process.stderr.write('\n');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') buf = buf.slice(0, -1);
        else if (ch >= ' ') buf += ch;
      }
    };
    stdin.on('data', onData);
  });
}

const USAGE = tr(`Uso: npm run escritorio:hash [-- --name <nome>] [--password <segredo>]

Gera "nome:hash" para HABBLAUD_MIRROR_TOKENS (máquinas) ou HABBLAUD_REMOTE_USERS (logins do painel).
O segredo não é gravado em lugar nenhum: guarde-o você mesmo (vai no mensageiro.json do Mac ou é a senha do painel).
--password deixa o segredo no histórico do shell e visível no ps; prefira a pergunta interativa (sem --password).`);

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return;
  }
  const name = args.name ?? (await ask(tr('Nome (ex.: rafael)')));
  let password = args.password;
  if (password === undefined) {
    password = await askHidden(tr('Segredo ({0}+ caracteres; não aparece enquanto você digita)', [MIN_SECRET]));
    const again = await askHidden(tr('Repita o segredo'));
    if (again !== password) throw new Error(tr('os segredos não conferem'));
  }
  const entry = await generate(name, password);
  const warning = machineNameWarning(name);
  console.error('');
  if (warning) console.error(warning);
  console.error(tr('Cole esta linha (ou acrescente, separando por vírgula) no .env do servidor:'));
  console.log(entry);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
