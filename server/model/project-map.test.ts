import { describe, expect, it } from 'vitest';
import { globToRegExp, matchProject, parseProjectMap, parseProjectTitles, PROJECT_ROOM_PREFIX, projectRoomName, titleProjects, titleRoom } from './project-map';
import { ROOM_NAME_MAX } from './room-aliases';

const RULES = parseProjectMap('Ultrafit=ecom-bodysculpt,ultrafit*; Resulta=resulta*,meu-assistente*;Waters Edge=waters-edge*,alyssa*');

describe('project-map', () => {
  it('PMP-01 parse lê Nome=glob,glob;Nome2=... e ignora lixo', () => {
    expect(RULES.map((r) => r.name)).toEqual(['Ultrafit', 'Resulta', 'Waters Edge']);
    expect(RULES[0].patterns).toHaveLength(2);
    expect(parseProjectMap(undefined)).toEqual([]);
    expect(parseProjectMap('semigual;=x;Nome=')).toEqual([]);
  });

  it('PMP-02 globToRegExp: * vira .*, ? vira ., o resto é literal, sem diferenciar maiúsculas', () => {
    expect(globToRegExp('resulta*').test('resulta-landing')).toBe(true);
    expect(globToRegExp('resulta*').test('Resulta')).toBe(true);
    expect(globToRegExp('resulta*').test('meu-resulta')).toBe(false);
    expect(globToRegExp('a.b').test('axb')).toBe(false);
    expect(globToRegExp('v?').test('v2')).toBe(true);
  });

  it('PMP-03 matchProject olha o nome da pasta (basename) e devolve o primeiro projeto que casa', () => {
    expect(matchProject(RULES, '/Users/rafinhadj/resulta-landing')).toBe('Resulta');
    expect(matchProject(RULES, '/Users/rafinhadj/ecom-bodysculpt')).toBe('Ultrafit');
    expect(matchProject(RULES, '/Users/gabriel/dev/waters-edge-gabriel/')).toBe('Waters Edge');
    expect(matchProject(RULES, '/Users/rafinhadj/outra-coisa')).toBeUndefined();
    expect(matchProject([], '/x/resulta')).toBeUndefined();
  });

  it('PMP-04 projectRoomName monta "Projeto · pasta" e corta no limite da sala', () => {
    expect(projectRoomName(RULES, '/Users/rafinhadj/resulta-landing')).toBe('Resulta · resulta-landing');
    expect(projectRoomName(RULES, '/Users/rafinhadj/outra-coisa')).toBeUndefined();
    const longo = projectRoomName(RULES, `/x/${'resulta-'.repeat(10)}`)!;
    expect(longo.length).toBe(ROOM_NAME_MAX);
    expect(longo.endsWith('…')).toBe(true);
  });
});

describe('project-map pelo título', () => {
  const TITLES = parseProjectTitles('Ultrafit=ultrafit,ultrafiit,bodysculpt; Resulta=resulta;Waters Edge=waters edge,wemc;;=x;Vazio=');

  it('PMT-01 parse lê Nome=palavra,palavra (minúsculas, sem acento) e ignora lixo', () => {
    expect(TITLES.map((r) => r.name)).toEqual(['Ultrafit', 'Resulta', 'Waters Edge']);
    expect(parseProjectTitles('Café=Açúcar')[0].words).toEqual(['acucar']);
    expect(parseProjectTitles(undefined)).toEqual([]);
  });

  it('PMT-02 titleProjects acha palavra inteira, sem diferenciar maiúsculas e acentos', () => {
    expect(titleProjects(TITLES, 'Otimização GEO Waters Edge')).toEqual(['Waters Edge']);
    expect(titleProjects(TITLES, 'Construção do UltraFIIT')).toEqual(['Ultrafit']);
    expect(titleProjects(TITLES, 'Painel Ultrafit, Resulta e Waters Edge')).toEqual(['Ultrafit', 'Resulta', 'Waters Edge']);
    expect(titleProjects(TITLES, 'resultados do mês')).toEqual([]);
    expect(titleProjects(TITLES, 'Viagem da Duda')).toEqual([]);
  });

  it('PMT-03 titleRoom: só para pasta sem projeto e título com um projeto só', () => {
    expect(titleRoom(RULES, TITLES, '/Users/rafinhadj', 'App de agendamento Waters Edge')).toBe(`${PROJECT_ROOM_PREFIX}Waters Edge`);
    expect(titleRoom(RULES, TITLES, '/Users/rafinhadj/resulta-landing', 'Waters Edge')).toBeUndefined();
    expect(titleRoom(RULES, TITLES, '/Users/rafinhadj', 'Ultrafit e Resulta')).toBeUndefined();
    expect(titleRoom(RULES, TITLES, '/Users/rafinhadj', 'Viagem')).toBeUndefined();
    expect(titleRoom(RULES, TITLES, '/Users/rafinhadj', undefined)).toBeUndefined();
    expect(titleRoom(RULES, [], '/Users/rafinhadj', 'Ultrafit')).toBeUndefined();
  });
});
