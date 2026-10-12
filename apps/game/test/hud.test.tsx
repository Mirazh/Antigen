/**
 * HUD забега и панель угроз в раскладке «Препарата» v3 (D288; GDD §14.2, §14.3, §14.6; D249, D253,
 * D286, D289). Переписан с T-0.6.5 под D288: вайрфреймы §14.2 заменены раскладкой v3, и прежние
 * проверки полос «АТФ 118 | Волна 7/20 | …», «ПРЕВЬЮ МУТАЦИЙ» и кнопки «Дальше» проверяли то, чего на
 * экране больше нет.
 *
 * Ни одна проверка не поднимает Pixi: `Application.init()` под jsdom не встаёт. HUD и панель — DOM
 * поверх канваса, и видят игрока они целиком без него.
 *
 * Ожидаемые строки берутся из словаря тем же `t()`, что печатает интерфейс, — но с другим набором
 * плейсхолдеров там, где проверяется подстановка: строка, собранная склейкой в коде, с ними не
 * совпадёт.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import presentationJson from '@antigen/content/data/presentation.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import ruJson from '@antigen/content/i18n/ru.json';
import type {
  Arsenal,
  BiomeJson,
  GeneJson,
  Layout,
  MutationCard,
  Population,
  TowerJson,
  TuningJson,
  WaveSpec,
} from '@antigen/core';
import { GENE, PROTO_TOWER_IDS, emptyDiversity, loadContent, wildTypeGenome } from '@antigen/core';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { setLocale, t } from '../src/i18n/index';
import { CreatureRegistry } from '../src/render/creatures';
import type { RunModel, RunState } from '../src/state/run';
import type { Store, UiState } from '../src/state/store';
import { UI_DEFAULTS, createStore } from '../src/state/store';
import { mountBuildPanel } from '../src/ui/build-panel';
import { mountHud } from '../src/ui/hud';
import { computeLayout } from '../src/ui/layout';

const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});

const ru = ruJson as Record<string, string>;

/** Пороги состояний ядра — из файла представления, как у страницы (D286). */
const THRESHOLDS = (
  presentationJson as { coreStates: { damagedBelowPermille: number; criticalAtOrBelowPermille: number } }
).coreStates;

/** Волна образца: не первая, чтобы номер волны не совпадал с единицей по умолчанию. */
const SAMPLE_WAVE = 7;

/** Поколение образца. */
const SAMPLE_GENERATION = 4;

/** Сид образца — восемь hex с ведущим нулём (§12.6). */
const SAMPLE_SEED = 0x0a7f19c2;

/** Фазы, где «Готов» заперт. */
const NOT_BUILD: readonly RunState[] = ['wave', 'report', 'victory', 'defeat'];

/**
 * Популяция-заглушка: HUD и панель популяцию не читают.
 *
 * @param generation номер поколения
 */
function emptyPopulation(generation: number): Population {
  return {
    genomes: new Int32Array(0),
    size: 0,
    eliteCount: 0,
    generation,
    niches: new Uint8Array(0),
    parentIndex: new Int16Array(0),
    mutatedGenes: new Int8Array(0),
  };
}

/** Арсенал прототипа. */
function arsenal(): Arsenal {
  return { unlocked: PROTO_TOWER_IDS, placed: [] };
}

/**
 * Состав волны: две обещанные группы по носителю на карту (D289) и группа дикого типа.
 *
 * @param wave номер волны
 */
function waveSpec(wave: number): WaveSpec {
  const wild = wildTypeGenome(content);
  const hp = Int32Array.from(wild);
  // +0,8 живучести переводит дикий тип в другую корзину `hp` (1,0 → 1,8): облик меняется (D284).
  hp[GENE.hp] += 800;
  const res = Int32Array.from(wild);
  res[GENE.resist_oxidative] += 200;
  return {
    wave,
    biomassBudget: 0,
    groups: [
      { genome: hp, count: 3 } as WaveSpec['groups'][number],
      { genome: res, count: 5 } as WaveSpec['groups'][number],
      { genome: wild, count: 4 } as WaveSpec['groups'][number],
    ],
    fallback: false,
  };
}

/**
 * Снимок забега с правками.
 *
 * @param patch правки
 */
function runModel(patch: Partial<RunModel> = {}): RunModel {
  const wave = patch.wave ?? SAMPLE_WAVE;
  return {
    state: 'build',
    wave,
    generation: SAMPLE_GENERATION,
    coreHp: content.tuning.run.coreHp,
    evolving: false,
    masterSeed: SAMPLE_SEED,
    difficulty: 'outbreak',
    stepDown: { badWaves: 0, steppedAfterWave: 0 },
    mode: 'fallback',
    waveSpec: waveSpec(wave),
    population: emptyPopulation(SAMPLE_GENERATION),
    fitnessValues: [],
    cards: [],
    centroids: null,
    diversity: emptyDiversity(),
    arsenal: arsenal(),
    seenBehaviors: 0,
    missedDeadlines: 0,
    ...patch,
  };
}

/** Три карты поколения: живучесть с ответом, стойкость к огню с двумя ответами, закрепление. */
function sampleCards(): MutationCard[] {
  const gen = SAMPLE_GENERATION;
  return [
    {
      id: 'w7-e0',
      eliteIndex: 0,
      gen,
      niche: 1,
      gene: GENE.hp,
      delta: 800,
      template: 'T_HP',
      params: { gen, niche_name: 'niche:hp', delta_signed: 80, survive_share: 62, tower_name: 'tower:macrophage' },
      attribution: { tower: 'tower:macrophage', share: 620 },
      counterHints: [{ id: 'tower:complement', kind: 'tower', available: true }],
    },
    {
      id: 'w7-e1',
      eliteIndex: 1,
      gen,
      niche: 3,
      gene: GENE.resist_oxidative,
      delta: 200,
      template: 'T_STAT',
      params: {
        gen,
        niche_name: 'niche:resist_oxidative',
        gene_name: 'gene:resist_oxidative',
        delta_signed: 20,
        attribution: '',
      },
      attribution: { share: 0 },
      counterHints: [
        { id: 'tower:macrophage', kind: 'tower', available: true },
        { id: 'tower:complement', kind: 'tower', available: true },
      ],
    },
    {
      id: 'w7-e2',
      eliteIndex: 2,
      gen,
      niche: 0,
      gene: GENE.group_size,
      delta: 0,
      template: 'T_CONSOLIDATE',
      params: { gen, niche_name: 'niche:generic', gene_name: 'gene:resist_oxidative' },
      attribution: { share: 0 },
      counterHints: [{ id: 'tower:neutrophil', kind: 'tower', available: false, reason: 'locked' }],
    },
  ];
}

/** Разметка слоёв §14.3, которые монтируют HUD и панель. */
function markup(): void {
  document.body.innerHTML = '<div id="app"><div id="panel"></div><div id="hud"></div><div id="toast"></div></div>';
}

/**
 * Найти обязательный элемент.
 *
 * @param selector селектор
 */
function element(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector);
  expect(found, `в разметке теста нет ${selector}`).not.toBeNull();
  return found as HTMLElement;
}

/**
 * Текст узла HUD по имени `data-hud`.
 *
 * @param name имя узла
 */
function hudText(name: string): string {
  return element(`#hud [data-hud="${name}"]`).textContent ?? '';
}

let unmounts: (() => void)[] = [];
let readyClicks = 0;

/**
 * Поднять HUD и панель на одном сторе, как это делает точка входа.
 *
 * @param run снимок забега
 * @param patch правки стора
 */
function mountAll(
  run: RunModel | null,
  patch: Partial<UiState> = {},
): { store: Store<UiState>; registry: CreatureRegistry } {
  const store = createStore<UiState>({
    selectedTower: null,
    hoverCell: -1,
    refusal: null,
    atp: content.tuning.economy.startAtp,
    coreHpLive: null,
    run,
    ...UI_DEFAULTS,
    ...patch,
  });
  const registry = new CreatureRegistry();
  const layout: Layout = { biome: 'biome:bloodstream', towers: [], barriers: [], zones: [] };
  act(() => {
    const hud = mountHud(element('#hud'), {
      store,
      content,
      registry,
      layout,
      biome: content.biomes['biome:bloodstream'],
      waveSeconds: () => 0,
      thresholds: THRESHOLDS,
      toastRoot: element('#toast'),
      onReady: () => readyClicks++,
    });
    const panel = mountBuildPanel(element('#panel'), { store, content, registry, layout, painters: null });
    unmounts.push(hud.unmount, panel.unmount);
  });
  return { store, registry };
}

beforeEach(() => {
  markup();
  setLocale('ru', ru);
  readyClicks = 0;
});

afterEach(() => {
  act(() => {
    for (const off of unmounts) off();
  });
  unmounts = [];
});

describe('D288 · HUD забега', () => {
  it('верхняя полоса печатает значения своими ключами, подпись и число — разные узлы (§14.6)', () => {
    mountAll(runModel(), { atp: 118 });
    expect(hudText('atp')).toBe(t('ui.hud.value.atp', { atp: 118 }));
    expect(hudText('wave')).toBe(t('ui.hud.value.wave', { wave: SAMPLE_WAVE, waves: content.tuning.run.waves }));
    expect(hudText('core')).toBe(t('ui.hud.value.core', { hp: content.tuning.run.coreHp }));
    // Сид и поколение свёрнуты в «i» (D288): восемь hex с ведущим нулём, беззнаково (§12.6).
    expect(hudText('seed')).toBe(t('ui.hud.seed', { seed: '0A7F19C2' }));
    expect(hudText('generation')).toBe(t('ui.hud.generation', { generation: SAMPLE_GENERATION }));
    // Время волны вне боя — ноль, секунды двумя знаками.
    expect(hudText('time')).toBe(t('ui.hud.value.time', { minutes: '0', seconds: '00' }));
    // Подпись стоит отдельным узлом из своего ключа: число к слову в коде не приклеено.
    expect(element('#hud [data-hud="top"]').textContent).toContain(ru['ui.hud.label.atp']);
  });

  it('D321 · в фазе строительства за АТФ стоит доход прошлой волны, разбивка — в подсказке браузера', () => {
    // Чистая волна: все три слагаемых ненулевые, «+N» — сумма ядра `total`, а не своё сложение HUD.
    const income = { wave: 1, base: 48, kills: 15, perfect: 17, total: 80, leaked: 0 };
    const { store } = mountAll(runModel(), { atp: 90, income });
    // Число АТФ — своим узлом, как прежде: «+80» к нему не приклеено.
    expect(hudText('atp')).toBe(t('ui.hud.value.atp', { atp: 90 }));
    const plus = element('#hud [data-hud="atp-income"]');
    const stat = element('#hud [data-hud="top"] .stat');
    expect(plus.textContent).toBe(t('ui.hud.value.income', { income: 80 }));
    expect(plus.textContent).toBe('+80');
    expect(plus.title, 'подсказка браузера по наведению (D307: своей всплывающей нет)').toBe(
      t('ui.hud.income_title', income),
    );
    expect(stat.getAttribute('aria-label'), 'экранный чтец слышит разбивку').toBe(
      t('ui.hud.atp_income', { ...income, atp: 90, income: 80 }),
    );

    // Отчёт (после последней волны он висит до дедлайна) и победа: тратить некуда, прибавки нет.
    for (const state of ['report', 'victory'] as const) {
      act(() => store.set({ run: runModel({ state }) }));
      expect(plus.textContent, state).toBe('');
      expect(plus.hasAttribute('title'), state).toBe(false);
      expect(stat.getAttribute('aria-label'), state).toBe(t('ui.hud.atp', { atp: 90 }));
    }
    act(() => store.set({ run: runModel() }));
    expect(plus.textContent).toBe('+80');

    // Волна пошла — прошлый доход не показывается.
    act(() => store.set({ income: null }));
    expect(plus.textContent).toBe('');
    expect(plus.hasAttribute('title')).toBe(false);
    expect(stat.getAttribute('aria-label')).toBe(t('ui.hud.atp', { atp: 90 }));
  });

  it('HP ядра во время волны — живое число, полоса — доля стартового, метка — состояние D286', () => {
    const max = content.tuning.run.coreHp;
    const { store } = mountAll(runModel({ state: 'wave' }));
    const at = (permille: number): number => Math.floor((max * permille) / 1000);
    const cases: [number, string][] = [
      [max, 'healthy'],
      [at(THRESHOLDS.damagedBelowPermille) - 1, 'damaged'],
      [at(THRESHOLDS.criticalAtOrBelowPermille), 'critical'],
    ];
    for (const [hp, state] of cases) {
      act(() => store.set({ coreHpLive: hp }));
      expect(hudText('core'), `HP ${hp}`).toBe(t('ui.hud.value.core', { hp }));
      expect(hudText('core-state'), `метка при ${hp}`).toBe(t(`ui.core.state.${state}`));
      expect(element('#hud [data-hud="core-bar"]').dataset.state).toBe(state);
      const width = element('#hud [data-hud="core-bar-fill"]').style.width;
      expect(Number.parseFloat(width), 'заливка — доля стартового HP').toBeCloseTo(
        Math.trunc((hp * 1000) / max) / 10,
        5,
      );
    }
    // Вне волны живого числа нет: полоса возвращается к модели забега.
    act(() => store.set({ coreHpLive: null }));
    expect(hudText('core')).toBe(t('ui.hud.value.core', { hp: max }));
  });

  it('«Готов» зовёт забег ровно в фазе строительства, подпись говорит, когда он доступен', () => {
    const { store } = mountAll(runModel());
    const ready = element('#hud [data-hud="ready"]') as HTMLButtonElement;
    expect(ready.disabled).toBe(false);
    expect(ready.textContent).toContain(ru['ui.ready.sub.build']);
    act(() => ready.click());
    expect(readyClicks).toBe(1);
    for (const state of NOT_BUILD) {
      act(() => store.set({ run: runModel({ state }) }));
      expect(ready.disabled, `фаза ${state}`).toBe(true);
      const sub = state === 'victory' || state === 'defeat' ? 'ui.ready.sub.over' : 'ui.ready.sub.wave';
      expect(ready.textContent, `подпись в фазе ${state}`).toContain(ru[sub]);
    }
  });

  it('строка состояния: конец забега, отчёт, пауза и что выбрано', () => {
    const { store } = mountAll(runModel());
    expect(hudText('status')).toBe(ru['ui.status.idle']);
    act(() => store.set({ run: runModel({ state: 'report', evolving: true }) }));
    expect(hudText('status')).toBe(ru['ui.report.strain_pending']);
    act(() => store.set({ run: runModel({ state: 'defeat' }) }));
    expect(hudText('status')).toBe(t('ui.hud.defeat', { wave: SAMPLE_WAVE, waves: content.tuning.run.waves }));
    act(() => store.set({ run: runModel({ state: 'victory' }) }));
    expect(hudText('status')).toBe(t('ui.hud.victory', { waves: content.tuning.run.waves }));
    // Пауза — меткой перед текстом; строка живёт в `aria-live` (D288).
    act(() => store.set({ run: runModel(), paused: true, routes: true, stack: ['routes'] }));
    expect(hudText('status')).toBe(ru['ui.status.paused'] + ru['ui.status.routes']);
    expect(element('#hud [data-hud="status"]').getAttribute('aria-live')).toBe('polite');
    // Выбранная башня в строительстве по карману — размещение.
    act(() =>
      store.set({ paused: false, selectedTower: 'tower:macrophage', stack: ['routes', 'tower'], routes: true }),
    );
    expect(hudText('status')).toBe(t('ui.status.placing', { tower_name: 'tower:macrophage' }));
  });

  it('пауза и скорость — кнопками, нажатая скорость отмечена', () => {
    const { store } = mountAll(runModel({ state: 'wave' }));
    act(() => element('#hud [data-hud="play"]').click());
    expect(store.get().paused).toBe(true);
    expect(element('#hud [data-hud="play"]').textContent).toBe(ru['ui.button.play']);
    act(() => element('#hud [data-hud="speed-3"]').click());
    expect(store.get().speed).toBe(3);
    expect(element('#hud [data-hud="speed-3"]').getAttribute('aria-pressed')).toBe('true');
    expect(element('#hud [data-hud="speed-1"]').getAttribute('aria-pressed')).toBe('false');
    // Клавиши кнопок (D293–D295): пауза — Пробел и Esc, скорость — F, «Где строить» — G, не B.
    expect(element('#hud [data-hud="play"]').getAttribute('aria-keyshortcuts')).toBe('Space Escape');
    for (const k of [1, 2, 3]) {
      expect(element(`#hud [data-hud="speed-${k}"]`).getAttribute('aria-keyshortcuts')).toBe('F');
    }
    expect(element('#hud [data-hud="build"]').getAttribute('aria-keyshortcuts')).toBe('G');
    expect(element('#hud [data-hud="build"]').textContent).toContain(ru['ui.layer.build_key']);
  });

  it('полосы, подписи и карточки растут в масштабе интерфейса и ложатся в прямоугольники раскладки (D303)', () => {
    const { store } = mountAll(runModel(), { selectedTower: 'tower:macrophage', routes: true, stack: ['routes'] });
    act(() => store.set({ layout: computeLayout(2560, 1440, 24, 16) }));
    // Полоса стоит в окне на своём месте, а размер у неё — в пикселях раскладки: 2360 / 1,25 = 1888,
    // 70 / 1,25 = 56. На экране `scale(1.25)` возвращает ей ровно 2360×70.
    const top = element('#hud [data-hud="top"]').style;
    expect([top.left, top.top, top.width, top.height, top.transform]).toEqual([
      '100px',
      '20px',
      '1888px',
      '56px',
      'scale(1.25)',
    ]);
    const bottom = element('#hud [data-hud="bottom"]').style;
    expect([bottom.left, bottom.top, bottom.width, bottom.height, bottom.transform]).toEqual([
      '100px',
      '1350px',
      '1488px',
      '56px',
      'scale(1.25)',
    ]);
    // Подписи слоёв — у верхнего края поля, отступ 6 пикселей раскладки — 7,5 на экране.
    const chips = element('#hud [data-hud="chips"]').style;
    expect([chips.left, chips.width, chips.transform]).toEqual(['107.5px', '1476px', 'scale(1.25)']);
    // Карточка врага и сообщения — тем же масштабом.
    expect(element('#hud [data-hud="creature"]').style.transform).toBe('scale(1.25)');
  });
});

describe('D288 · панель угроз и магазин', () => {
  it('на первой волне карт нет — вместо них подсказка, заголовка поколения нет', () => {
    mountAll(runModel({ wave: 1, cards: [] }));
    expect(element('#panel').textContent).toContain(ru['ui.panel.no_cards']);
    expect(document.querySelectorAll('#panel .card')).toHaveLength(0);
  });

  it('карточка — три строки: линия и счётчик, изменение с поколением и последствие, ответ с ценой', () => {
    mountAll(runModel({ cards: sampleCards() }));
    const cards = [...document.querySelectorAll<HTMLElement>('#panel .card')];
    expect(cards).toHaveLength(3);
    expect(element('#panel').textContent).toContain(t('ui.panel.threats', { gen: SAMPLE_GENERATION }));
    const [hp, fire, fixed] = cards;
    expect(hp.querySelector('.card__title')?.textContent).toBe(ru['niche.hp.name']);
    // Изменение — в единицах показа D238: промилле → процентные пункты.
    expect(hp.querySelector('.card__change b')?.textContent).toBe(
      t('ui.card.change.pp', { gene_name: 'gene:hp', delta_signed: 80 }),
    );
    expect(hp.querySelector('.card__gen')?.textContent).toBe(t('ui.card.change.gen', { gen: SAMPLE_GENERATION }));
    expect(hp.querySelector('.card__danger')?.textContent).toBe(ru['ui.card.danger.hp']);
    // Ответ в карточке — как строка магазина, «Комплемент 140» (D320): «Ответ: …» и вторая
    // контрмера — в подробностях.
    expect(hp.querySelector('.card__answer')?.textContent).toBe(
      t('ui.shop.item', { tower_name: 'tower:complement', price: content.towers['tower:complement'].cost }),
    );
    expect(fire.querySelector('.card__danger')?.textContent).toBe(ru['ui.card.danger.resist_oxidative']);
    expect(fire.querySelector('.card__answer')?.textContent).toContain(ru['tower.macrophage.name']);
    // Недоступный ответ печатается причиной, и «Показать» у карты нет (D232).
    expect(fixed.querySelector('.card__answer')?.textContent).toBe(ru['counter.locked']);
    expect(fixed.querySelectorAll('.card__r3 button')).toHaveLength(0);
  });

  it('счётчик носителей в строительстве — «N в волне» по обещанной группе, у закрепления — «нет в волне» (D289)', () => {
    mountAll(runModel({ cards: sampleCards() }));
    const counts = [...document.querySelectorAll('#panel .card__count-full')].map((n) => n.textContent);
    expect(counts).toEqual([
      t('ui.card.count.in_wave', { n: 3 }),
      t('ui.card.count.in_wave', { n: 5 }),
      ru['ui.card.count.none'],
    ]);
    // В строительстве носителей на поле нет — искать нечего.
    const find = [...document.querySelectorAll<HTMLButtonElement>('#panel .card__r1 button')];
    expect(find.every((b) => b.disabled)).toBe(true);
  });

  it('«Подробнее» открывает карту целиком в нижней зоне, «Показать» — подробности башни-ответа', () => {
    const { store } = mountAll(runModel({ cards: sampleCards() }));
    const [hp] = [...document.querySelectorAll<HTMLElement>('#panel .card')];
    act(() => (hp.querySelector('.card__more') as HTMLButtonElement).click());
    expect(store.get().detail).toBe('w7-e0');
    const detail = element('#panel .detail');
    expect(detail.textContent).toContain(t('ui.detail.title', { niche_name: 'niche:hp' }));
    expect(detail.textContent).toContain(ru['ui.detail.look.hp']);
    expect(detail.textContent).toContain(t('card.header', sampleCards()[0].params));
    expect(hp.dataset.open).toBe('true');
    act(() => (hp.querySelector('.card__r3 button') as HTMLButtonElement).click());
    expect(store.get().selectedTower).toBe('tower:complement');
    expect(element('#panel .detail').textContent).toContain(
      t('ui.detail.tower_title', { tower_name: 'tower:complement', price: content.towers['tower:complement'].cost }),
    );
    // Подробности карты закрыты подробностями башни, но не сняты: карта больше не «открыта».
    expect(hp.dataset.open).toBe('false');
    expect(store.get().detail).toBe('w7-e0');
  });

  it('вторая контрмера — только в подробностях: в карточке одна, с ценой, как в магазине (D320)', () => {
    mountAll(runModel({ cards: sampleCards() }));
    const [, fire] = [...document.querySelectorAll<HTMLElement>('#panel .card')];
    const price = content.towers['tower:macrophage'].cost;
    expect(fire.querySelector('.card__answer')?.textContent).toBe(
      t('ui.shop.item', { tower_name: 'tower:macrophage', price }),
    );
    act(() => (fire.querySelector('.card__more') as HTMLButtonElement).click());
    expect(element('#panel .detail').textContent).toContain(
      t('card.counter.two', {
        counter_name: 'tower:macrophage',
        price,
        counter_name_2: 'tower:complement',
      }),
    );
  });

  it('«Найти» другой угрозы снимает показанную башню, если та не её ответ; снятие «Найти» — не трогает (D296)', () => {
    const { store } = mountAll(runModel({ state: 'wave', cards: sampleCards() }));
    const [hp, fire] = [...document.querySelectorAll<HTMLElement>('#panel .card')];
    // Проверяется проводка панели — ответ карточки доходит до `toggleFind`, — а не запор «Найти» без
    // носителей на поле: кнопку отпирает сам тест.
    const find = (card: HTMLElement): void => {
      const b = card.querySelector('.card__r1 button') as HTMLButtonElement;
      b.disabled = false;
      act(() => b.click());
    };
    const show = (card: HTMLElement): void =>
      act(() => (card.querySelector('.card__r3 button') as HTMLButtonElement).click());
    show(hp);
    expect(store.get().selectedTower).toBe('tower:complement');
    // Ответ «живучести» — комплемент: показ остаётся.
    find(hp);
    expect([store.get().find, store.get().selectedTower]).toEqual(['w7-e0', 'tower:complement']);
    // Ответ стойкости к огню — макрофаг: показ комплемента снимается.
    find(fire);
    expect([store.get().find, store.get().selectedTower]).toEqual(['w7-e1', null]);
    expect(store.get().stack).not.toContain('tower');
    // Снятие «Найти» той же карточки — не переход: показанная башня остаётся.
    show(hp);
    find(fire);
    expect([store.get().find, store.get().selectedTower]).toEqual([null, 'tower:complement']);
  });

  it('магазин: имя, цена из контента и роль; дороже остатка — недоступен, но сведения открывает (D253)', () => {
    const { store } = mountAll(runModel(), { atp: 95 });
    const items = [...document.querySelectorAll<HTMLButtonElement>('#panel .shop__item')];
    expect(items.map((b) => b.dataset.tower)).toEqual([...PROTO_TOWER_IDS]);
    for (const b of items) {
      const tower = content.towers[b.dataset.tower as string];
      // Цена — поле `cost`, а не другое число башни.
      expect(b.querySelector('.shop__price')?.textContent).toBe(String(tower.cost));
      expect(b.getAttribute('aria-disabled'), b.dataset.tower).toBe(String(tower.cost > 95));
    }
    const expensive = items.find((b) => b.getAttribute('aria-disabled') === 'true') as HTMLButtonElement;
    act(() => expensive.click());
    expect(store.get().selectedTower).toBe(expensive.dataset.tower);
    // Размещения нет: подробности без строки «клик по клетке стромы — поставить».
    expect(element('#panel .detail').textContent).not.toContain(ru['ui.detail.tower_place']);
  });
});
