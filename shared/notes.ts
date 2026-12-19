// Quadro de recados por sala (lista compartilhada de pendências): tipos e limites comuns ao servidor (server/notes/) e à
// página (client/src/ui/notes.ts). Os recados chegam pelo SSE no evento `notes` (o quadro inteiro, a cada mudança).

/** Tamanho máximo de um recado, em caracteres (depois de limpo). */
export const NOTE_TEXT_MAX = 200;
/** Recados por sala (feitos contam: apague os velhos para abrir espaço). */
export const NOTES_PER_ROOM_MAX = 50;
/** Salas com recados guardados (teto do arquivo: uma sala que sumiu não deixa o arquivo crescer sem fim). */
export const NOTE_ROOMS_MAX = 100;

export interface Note {
  id: string;
  /** Texto já limpo (sem caracteres de controle, espaços juntados). Na tela, sempre como texto (nunca HTML). */
  text: string;
  /** Usuário do painel que criou (login da porta remota, ex.: "rafael"); ausente = pelo próprio computador. */
  by?: string;
  at: number;
  /** Marcado como feito: por quem e quando. */
  done?: { by?: string; at: number };
}

/** O quadro todo: id da sala → recados (do mais antigo para o mais novo). Sala sem recados não aparece. */
export type NotesBoard = Record<string, Note[]>;

/**
 * Limpa o texto de um recado: tira caracteres de controle e de direção do texto (que embaralham a leitura; o \u200d fica, ele monta emojis), junta
 * espaços e quebras de linha num espaço só e apara as pontas. Devolve '' quando não sobra nada.
 */
export function cleanNoteText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
