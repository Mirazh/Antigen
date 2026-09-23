/**
 * T-0.6.5 · HUD забега, три карты мутаций и кнопка «Дальше» (GDD §14.1, §14.2, §14.3, §14.6, §12.6).
 *
 * Проверяется ровно то, что игрок видит в цикле дня 6, и ни одна проверка не поднимает Pixi:
 * `Application.init()` под jsdom не встаёт (те же «Грабли», что у T-0.5.1, T-0.5.4 и T-0.5.7),
 * поэтому слой поля — `Container` без рендерера, а HUD и панель проверяются как DOM.
 *
 * - **Подстановка, а не склейка.** §14.2 требует «АТФ 118», «Волна 7/20», «Поколение 7», «Ядро
 *   1000» и сид «#3A7F19C2», а §14.6 запрещает собирать такую строку в коде. Проверка стоит с ДВУХ
 *   сторон сразу: в словаре у ключа обязаны быть плейсхолдеры (иначе подставлять нечего и остаётся
 *   только склейка), а напечатанное обязано совпасть с `t(ключ, параметры)`. Одной второй половины
 *   мало: она зелена и на голом слове, дописанном в коде. Смена языка — третья сторона того же:
 *   текст приходит из словаря, а не из исходника, — и стоит она у ВСЕХ значений полосы, потому что
 *   у каждого свой вызов `t()`. Сид смену языка не различает (обе записи §12.6 равны «#{seed}»), и
 *   под него идёт словарь-шпион: реализация, дописавшая решётку кодом, печатает прежнюю строку.
 * - **Значения сверяются и ПОСЛЕ того, как изменились.** Первый снимок печатает любая реализация,
 *   в том числе пишущая в узел один раз, — поэтому у HP ядра, номера поколения, номера волны и
 *   остатка АТФ сверяется вторая отрисовка с другими числами. Цена высокая: перенос HP ядра между
 *   волнами (D260, D198) виден игроку только этой строкой.
 * - **Сид — восемь hex** (§12.6): `masterSeed` приходит из ядра целым Int32 и бывает отрицательным,
 *   поэтому печатается беззнаковой записью с ведущими нулями. `-1` на экране игрока — это не сид.
 * - **Карты живут в фазе `build`** (§14.1: `mutation_preview` — панель в `build`; §4.2: карты
 *   показываются при входе в `build`), и на первой волне их не бывает вовсе: состав волны 1
 *   собирает дикий тип, а карты рождаются шагом конвейера, который впервые отработает в `report`
 *   первой волны. Панель и магазин при этом — ОДНО дерево React: `#panel` уже принадлежит корню
 *   T-0.5.7, и второго `createRoot` на том же узле React не разрешает. Отдельной строкой стоит
 *   `build`, в который забег пришёл ПРОМАХОМ ДЕДЛАЙНА: по D258 карты там повторяются, а флаг
 *   `evolving` остаётся поднятым (§8.12) — панель, отбирающая карты по флагу, гасит превью ровно
 *   на запасной волне и остаётся зелёной на всяком снимке, выписанном полем `state` вручную.
 *   Поэтому этот снимок собирается настоящей `transition`.
 * - **«Дальше» отпирается по `evolved` ИЛИ по дедлайну**, а не по `evolving === false`. Это не
 *   придирка к формулировке: флаг снимается ТОЛЬКО приходом поколения (§4.4), а промах дедлайна
 *   уводит забег в `build` с поднятым флагом (§8.12) — буквальное чтение заперло бы кнопку на
 *   промахе навсегда. Поэтому обе ветви проверяются настоящей `transition`, и у второй отдельно
 *   сверяется, что `evolving` остался поднятым: без этой строки проверка не отличала бы одну
 *   реализацию от другой.
 * - **Строка отчёта принадлежит ровно `report`.** Перебор остальных состояний нужен по той же
 *   причине, по какой он нужен картам: признак «не `build`» зелен на обеих проверках `report`, но
 *   вешает «⟳ Штамм готовится…» на всю волну и навсегда оставляет её в `victory` и `defeat` —
 *   экрана конца забега в дне нет (D261), и висеть она будет поверх HUD до конца.
 * - **Строка отчёта и «Дальше» — тоже из словаря.** Смена языка стоит у них по тому же праву, что
 *   и у значений верхней полосы: сверка с `t(ключ)` одна зелена и на литерале, дописанном в коде,
 *   потому что ожидание берётся из того же русского словаря.
 *
 * Режим детерминизма ядра (§17.2) на этот файл не действует: `apps/game` — слой представления.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import enJson from '@antigen/content/i18n/en.json';
import ruJson from '@antigen/content/i18n/ru.json';
import type {
  Arsenal,
  BiomeJson,
  GeneJson,
  MutationCard,
  Population,
  TowerJson,
  TuningJson,
  WaveSpec,
} from '@antigen/core';
import { PROTO_TOWER_IDS, emptyDiversity, loadContent } from '@antigen/core';
import { Container } from 'pixi.js';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { setLocale, t } from '../src/i18n/index';
import type { RenderApp } from '../src/render/app';
import type { RunModel, RunState } from '../src/state/run';
import { transition } from '../src/state/run';
import type { Store, UiState } from '../src/state/store';
import { createStore } from '../src/state/store';
import { mountBuildPanel } from '../src/ui/build-panel';
import { mountHud, renderHud } from '../src/ui/hud';

const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});

/** Словари — те же файлы, что грузит игра: строки в тест вторым экземпляром не выписываются. */
const ru = ruJson as Record<string, string>;
const en = enJson as Record<string, string>;

/** Волна-образец: не первая и не последняя — на ней видно обе половины «Волна w/N». */
const SAMPLE_WAVE = 7;

/**
 * Число волн образца — ЗАВЕДОМО не `tuning.run.waves`.
 *
 * Подай в HUD то же число, что стоит в ручках, — и обе стороны сверки возьмут его из одного места:
 * ожидание совпадёт с любой реализацией, печатающей «15», включая зашитую литералом. Что в игру
 * приходит именно `tuning.run.waves`, проверяет точка входа (`bootstrap.test.ts`).
 */
const SAMPLE_WAVES = SAMPLE_WAVE + 3;

/** Остаток АТФ образца — «АТФ 118» вайрфрейма §14.2. Живёт в сторе интерфейса, а не в забеге. */
const SAMPLE_ATP = 118;

/** Он же после покупки: второе число нужно, чтобы увидеть ПЕРЕрисовку, а не первую отрисовку. */
const SAMPLE_ATP_SPENT = 78;

/**
 * Урон ядру за волну — ненулевой нарочно: на нуле остаток HP не меняется вовсе, и проверка не
 * отличает HUD, который печатает его каждый раз, от HUD, написавшего его однажды.
 */
const CORE_DAMAGE = 137;

/**
 * Все состояния забега, кроме `build`: в них карт не показывают (§14.1).
 *
 * Списком, а не одним `wave`: проверка одного состояния зелена и у реализации, пускающей карты в
 * `report`, — то есть ровно туда, куда забег входит сразу после волны.
 */
const NOT_BUILD: readonly RunState[] = ['wave', 'report', 'victory', 'defeat'];

/**
 * Все состояния забега, кроме `report`: в них нижняя полоса молчит, а «Дальше» отперта (§14.2).
 *
 * Тот же перебор, что `NOT_BUILD` у карт, и заведён он по той же причине. Строка «⟳ Штамм
 * готовится…» принадлежит ровно отчёту: признак «не `build`» проходит обе проверки отчёта, но
 * держит строку всю волну и навсегда оставляет её в `victory` и `defeat` — экрана конца забега в
 * дне нет (D261), поэтому HUD там и остаётся последним, что видит игрок.
 */
const NOT_REPORT: readonly RunState[] = ['build', 'wave', 'victory', 'defeat'];

/** Поколение-образец: своё число, отличное от номера волны (D202 — они не синонимы). */
const SAMPLE_GENERATION = 4;

/**
 * Сид-образец: буквы в записи и ведущий ноль.
 *
 * Оба нужны: без букв не видно регистра (§12.6 и §14.2 печатают `#3A7F19C2`), без ведущего нуля —
 * потерянного дополнения до восьми знаков.
 */
const SAMPLE_SEED = 0x0a7f19c2;

/** Отрицательный Int32 — тот же сид с поднятым старшим битом: на экране он не «−1» (§12.6). */
const NEGATIVE_SEED = -1;

/** Пустая популяция: HUD и карты читают из модели только числа, а `transition` популяцию копирует. */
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

/** Арсенал забега (D262): открытое — четыре прототипные башни §6.2, поставленного в тесте нет. */
function arsenal(): Arsenal {
  return { unlocked: PROTO_TOWER_IDS, placed: [] };
}

/** Состав волны в форме §17.5: HUD его не читает, но модель забега без него не собирается. */
function waveSpec(wave: number): WaveSpec {
  return { wave, biomassBudget: 0, groups: [], fallback: false };
}

/**
 * Снимок забега (T-0.6.4) — ровно тот объект, который автомат кладёт в стор.
 *
 * @param patch поля, которыми проверка отличается от образца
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

/**
 * Три карты поколения (§8.14) — разными шаблонами.
 *
 * Значения плейсхолдеров выписаны здесь, а не посчитаны настоящим `explain`: карту рождает шаг
 * поколения, то есть 64 симуляции волны, а проверке нужен только текст — `{ template, params }`,
 * который ядро отдаёт наружу (§17.1). Шаблоны взяты разные нарочно: панель, напечатавшая всем трём
 * один и тот же ключ, обязана краснеть.
 */
function sampleCards(): MutationCard[] {
  const gen = SAMPLE_GENERATION;
  return [
    {
      id: 'w7-e0',
      eliteIndex: 0,
      gen,
      niche: 1,
      gene: 3,
      delta: 40,
      template: 'T_HP',
      params: { gen, niche_name: 'niche:hp', delta_signed: 40, survive_share: 62, tower_name: 'tower:macrophage' },
      attribution: { tower: 'tower:macrophage', share: 620 },
      counterHints: [],
    },
    {
      id: 'w7-e1',
      eliteIndex: 1,
      gen,
      niche: 2,
      gene: 0,
      delta: 30,
      template: 'T_ROUTE',
      params: { gen, niche_name: 'niche:speed', route_name: 'landmark:north_channel', leak_share: 18 },
      attribution: { route: 0, share: 410 },
      counterHints: [],
    },
    {
      id: 'w7-e2',
      eliteIndex: 2,
      gen,
      niche: 0,
      gene: 5,
      delta: 0,
      template: 'T_CONSOLIDATE',
      params: { gen, niche_name: 'niche:generic', gene_name: 'gene:resist_oxidative' },
      attribution: { share: 0 },
      counterHints: [],
    },
  ];
}

/** Разметка §14.3, которую ищут HUD и панель: слой HUD, своя колонка панели и слой тостов. */
function markup(): void {
  document.body.innerHTML = '<div id="app"><div id="hud"></div><div id="panel"></div><div id="toast"></div></div>';
}

/**
 * Найти элемент разметки теста.
 *
 * @param selector селектор §14.3
 */
function element(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector);
  expect(found, `в разметке теста нет ${selector}`).not.toBeNull();
  return found as HTMLElement;
}

/**
 * Текст одного значения HUD.
 *
 * @param name имя значения в атрибуте `data-hud`
 */
function hudText(name: string): string {
  return element(`#hud [data-hud="${name}"]`).textContent ?? '';
}

/** Кнопка «Дальше» нижней полосы §14.2. */
function nextButton(): HTMLButtonElement {
  return element('#hud [data-hud="next"]') as HTMLButtonElement;
}

/**
 * Слои представления — стуб из контейнеров: `Application.init()` под jsdom не встаёт, а панели
 * нужен только слой поля, на который она вешает слушателей.
 */
function layersStub(): RenderApp {
  const stub = {
    field: new Container(),
    trails: new Container(),
    creatures: new Container(),
    icons: new Container(),
    resize: (): void => {},
  };
  return stub as unknown as RenderApp;
}

/** Состояние UI со снимком забега: остальные поля — стартовые (D9, D253). */
function uiState(run: RunModel | null): UiState {
  return {
    selectedTower: null,
    hoverCell: -1,
    refusal: null,
    atp: content.tuning.economy.startAtp,
    coreHpLive: null,
    run,
  };
}

/** Поднятые слои теста: снимаются после каждой проверки. */
let unmounts: (() => void)[] = [];

/**
 * Поднять HUD на разметке теста.
 *
 * Число волн приходит параметром (§18.5): модель забега несёт НОМЕР волны, а не их общее число, и
 * вторым местом, знающим «15», HUD быть не может. Умолчание — то же, что подаёт игра, но проверка
 * подстановки берёт своё: см. `SAMPLE_WAVES`.
 *
 * `act` — потому что разметку HUD собирает корень React (§14.3 в редакции D249): без обёртки React
 * 19 печатает «An update to Hud inside a test was not wrapped in act(...)».
 *
 * @param waves сколько волн в забеге
 * @param onReady кого звать по нажатию «Готов»; по умолчанию счётчик нажатий теста
 */
function mount(waves: number = content.tuning.run.waves, onReady: () => void = () => readyClicks++): void {
  act(() => {
    unmounts.push(mountHud(element('#hud'), { waves, coreHpMax: content.tuning.run.coreHp, onReady }));
  });
}

/** Сколько раз HUD позвал «Готов»: обнуляется перед каждым тестом. */
let readyClicks = 0;

/**
 * Поднять панель строительства со снимком забега в сторе.
 *
 * @param run снимок забега или `null`
 */
async function mountPanel(run: RunModel | null): Promise<Store<UiState>> {
  const store = createStore<UiState>(uiState(run));
  await act(async () => {
    unmounts.push(
      mountBuildPanel(element('#panel'), {
        store,
        content,
        app: layersStub(),
        dispatch: (): void => {},
      }),
    );
  });
  return store;
}

/** Заголовки карт, напечатанные панелью, в порядке колонки §14.2. */
function cardHeaders(): string[] {
  return [...document.querySelectorAll('#panel [data-card-header]')].map((node) => node.textContent ?? '');
}

/** Тексты карт, напечатанные панелью, в порядке колонки §14.2. */
function cardTexts(): string[] {
  return [...document.querySelectorAll('#panel [data-card-text]')].map((node) => node.textContent ?? '');
}

beforeEach(() => {
  markup();
  setLocale('ru', ru);
});

afterEach(async () => {
  await act(async () => {
    for (const off of unmounts) off();
  });
  unmounts = [];
  setLocale('ru', ru);
});

describe('T-0.6.5 · HUD, карты и минимальный report', () => {
  it('HUD печатает волну, поколение, HP ядра и сид подстановкой, а не склейкой', () => {
    const model = runModel();
    // Число волн подаётся СВОЁ, не из ручек: иначе обе стороны сверки берут его из одного места и
    // HUD, печатающий «15» литералом, остаётся зелёным (см. `SAMPLE_WAVES`).
    mount(SAMPLE_WAVES);
    renderHud(model, SAMPLE_ATP);

    // Первая половина: в словаре стоит ШАБЛОН. Голое слово в словаре означает, что число к нему
    // приписано кодом, а такую строку не переводит ни один второй язык (§14.6, D249).
    expect(ru['ui.hud.atp'], 'подпись АТФ — шаблон §14.2 «АТФ 118»').toContain('{atp}');
    expect(ru['ui.hud.wave'], 'подпись волны — шаблон §14.2 «Волна 7/20»').toContain('{wave}');
    expect(ru['ui.hud.wave']).toContain('{waves}');
    expect(ru['ui.hud.generation']).toContain('{generation}');
    expect(ru['ui.hud.core']).toContain('{hp}');
    expect(ru['ui.hud.seed']).toContain('{seed}');

    // И ПОРЯДОК полосы, а не только состав: §14.2 рисует «АТФ · Волна w/N · Поколение · Ядро · сид»,
    // а тесты ищут узлы по атрибуту `data-hud`, которому порядок безразличен. Перевёрнутая полоса
    // собирается, проходит всякую проверку на значение и доживает до e2e — игрок увидит её задом
    // наперёд раньше, чем любая машина.
    const order = [...document.querySelectorAll('#hud [data-hud]')].map((node) => node.getAttribute('data-hud'));
    expect(order, 'порядок значений полосы — вайрфрейм §14.2 дословно').toEqual([
      'atp',
      'wave',
      'generation',
      // Полоса ядра стоит ПЕРЕД числом, как в вайрфрейме: «Ядро [##########] 1000» (D280).
      'core-bar',
      'core-bar-fill',
      'core',
      'seed',
      'ready',
      'outcome',
      'strain',
      'next',
    ]);

    // Вторая половина: напечатано ровно то, что собирает `t()` из этого шаблона.
    expect(hudText('atp'), 'остаток АТФ — первое значение полосы §14.2').toBe(t('ui.hud.atp', { atp: SAMPLE_ATP }));
    expect(hudText('wave')).toBe(t('ui.hud.wave', { wave: SAMPLE_WAVE, waves: SAMPLE_WAVES }));
    expect(hudText('generation')).toBe(t('ui.hud.generation', { generation: SAMPLE_GENERATION }));
    expect(hudText('core')).toBe(t('ui.hud.core', { hp: content.tuning.run.coreHp }));
    // §12.6: `#` и восемь hex. Сид — не число языка: ни разрядов, ни знака у него нет.
    expect(hudText('seed')).toBe(t('ui.hud.seed', { seed: '0A7F19C2' }));

    // Отрицательный Int32 печатается беззнаковой записью: «−1» сидом не бывает.
    renderHud(runModel({ masterSeed: NEGATIVE_SEED }), SAMPLE_ATP);
    expect(hudText('seed')).toBe(t('ui.hud.seed', { seed: 'FFFFFFFF' }));

    // Третья сторона: текст приходит из словаря, а не из исходника. На склейке в коде смена языка
    // оставила бы русское слово рядом с числом. Сверяются ВСЕ значения полосы: у каждого свой
    // вызов `t()`, и проверка, стоящая у одного, про остальные ничего не знает.
    const inRussian = [hudText('atp'), hudText('wave'), hudText('generation'), hudText('core')];
    setLocale('en', en);
    renderHud(model, SAMPLE_ATP);
    expect(hudText('atp')).toBe(t('ui.hud.atp', { atp: SAMPLE_ATP }));
    expect(hudText('wave')).toBe(t('ui.hud.wave', { wave: SAMPLE_WAVE, waves: SAMPLE_WAVES }));
    expect(hudText('generation')).toBe(t('ui.hud.generation', { generation: SAMPLE_GENERATION }));
    expect(hudText('core')).toBe(t('ui.hud.core', { hp: content.tuning.run.coreHp }));
    expect(hudText('atp'), 'подпись АТФ пришла из английского словаря').not.toBe(inRussian[0]);
    expect(hudText('wave'), 'подпись волны пришла из английского словаря').not.toBe(inRussian[1]);
    expect(hudText('generation'), 'подпись поколения пришла из английского словаря').not.toBe(inRussian[2]);
    expect(hudText('core'), 'подпись ядра пришла из английского словаря').not.toBe(inRussian[3]);

    // Сид смену языка не различает: обе записи §12.6 равны «#{seed}», и решётка, приписанная в
    // коде мимо `t()`, печатает ту же строку. Поэтому под него подставляется словарь-шпион — тот
    // же английский, но с отличимой записью сида. Строкой интерфейса она не является и в словари
    // не едет: имя в `ui.*` без строки в §14.2 не заводится (D256).
    setLocale('en', { ...en, 'ui.hud.seed': 'seed={seed}' });
    renderHud(model, SAMPLE_ATP);
    expect(hudText('seed'), 'запись сида пришла из словаря, а не собрана в коде').toBe('seed=0A7F19C2');
  });

  it('конец забега объявлен строкой нижней полосы, и только в конечных фазах', () => {
    // D270. До этой строки в `victory` и `defeat` на экране менялись только «Ядро 0» и погасшая
    // «Готов»: экрана итогов в фазе 0 нет (D261), карты исчезают, поле замирает — и плейтестер дня
    // 7 не понимал ни что забег кончился, ни почему.
    mount();
    const waves = content.tuning.run.waves;
    const outcome = (): string => hudText('outcome');

    for (const state of ['build', 'wave', 'report'] as const) {
      renderHud(runModel({ state }), SAMPLE_ATP);
      expect(outcome(), `фаза ${state}: идущий забег итога не имеет`).toBe('');
    }

    // Поражение называет ВОЛНУ, на которой пало ядро: «Ядро пало на волне 12 из 15» §14.2.
    renderHud(runModel({ state: 'defeat', wave: 12 }), SAMPLE_ATP);
    expect(outcome()).toBe(t('ui.hud.defeat', { wave: 12, waves }));
    expect(outcome(), 'номер волны в строке настоящий').toContain('12');

    renderHud(runModel({ state: 'victory', wave: waves }), SAMPLE_ATP);
    expect(outcome()).toBe(t('ui.hud.victory', { waves }));
    // Обе строки — из словаря, а не из исходника: §14.6 и D252 запрещают собирать их в коде.
    expect(ru['ui.hud.defeat'], 'подпись поражения — шаблон §14.2').toContain('{wave}');
    expect(ru['ui.hud.victory'], 'подпись победы — шаблон §14.2').toContain('{waves}');
  });

  it('карта печатает блок ЧЕМ ОТВЕТИТЬ: доступную контрмеру с ценой, недоступную — причиной', async () => {
    // Третий блок §14.2 и есть то, что делает карту ходом, а не сводкой: без него она сообщает
    // факт и не даёт игроку ответа. Ядро считает контрмеры с дня 4, строки лежат в обоих словарях
    // с того же дня — и не печатались нигде.
    const price = content.towers['tower:complement'].cost;
    const cards: MutationCard[] = [
      { ...sampleCards()[0], id: 'c-open', counterHints: [{ id: 'tower:complement', kind: 'tower', available: true }] },
      {
        ...sampleCards()[0],
        id: 'c-two',
        counterHints: [
          { id: 'tower:complement', kind: 'tower', available: true },
          { id: 'tower:mast_cell', kind: 'tower', available: true },
        ],
      },
      {
        ...sampleCards()[0],
        id: 'c-locked',
        counterHints: [{ id: 'vaccine:antitoxin', kind: 'vaccine', available: false, reason: 'locked' }],
      },
    ];

    await mountPanel(runModel({ state: 'build', cards }));
    const text = (id: string): string => element(`[data-card-counter="${id}"]`).textContent ?? '';

    // Имя контрмеры едет ПЛЕЙСХОЛДЕРОМ-id, и разворачивает его словарь: строка, собранная в коде,
    // не переводится вторым языком (§14.6, D243).
    expect(text('c-open'), 'одна доступная — имя и цена').toBe(
      t('card.counter.one', { counter_name: 'tower:complement', price }),
    );
    expect(text('c-open')).toContain(String(price));
    expect(text('c-two'), 'две доступных — обе, цена первой').toBe(
      t('card.counter.two', { counter_name: 'tower:complement', price, counter_name_2: 'tower:mast_cell' }),
    );
    // Недоступная печатается СВОЕЙ причиной (D232): «откроется в исследованиях» и «уже стоит»
    // говорят игроку разное, и одна строка на обе врала бы в самом частом случае фазы 0.
    expect(text('c-locked'), 'недоступная — причиной, и без цены').toBe(t('counter.locked'));
    expect(text('c-locked')).not.toContain(String(price));
  });

  it('HP ядра во время волны печатается живым числом, а полоса — долей от стартового (D280)', () => {
    // До D280 число менялось дважды за волну, а при `coreHpRestore` вход в каждый `build` возвращал
    // полное: на экране стояло «Ядро 667» весь забег, и это читалось как «ядро неуязвимо» — ложная
    // обратная связь, а не её отсутствие.
    mount();
    const model = runModel({ state: 'wave' });
    const max = content.tuning.run.coreHp;
    const half = Math.trunc(max / 2);

    // Вне боя живого числа нет: печатается модель, полоса полная.
    renderHud(model, SAMPLE_ATP, null);
    expect(hudText('core'), 'без живого числа печатается модель').toBe(t('ui.hud.core', { hp: model.coreHp }));
    expect(element('[data-hud="core-bar-fill"]').style.width, 'целое ядро — полная полоса').toBe('100%');

    // Живое число во время волны вытесняет модель, и полоса едет вместе с ним.
    renderHud(model, SAMPLE_ATP, half);
    expect(hudText('core'), 'живое число во время волны').toBe(t('ui.hud.core', { hp: half }));
    expect(element('[data-hud="core-bar-fill"]').style.width, 'половина ядра — половина полосы').toBe('50%');

    // Ноль — законное значение (D97: волна доигрывается и при нулевом HP), и полоса пуста.
    renderHud(model, SAMPLE_ATP, 0);
    expect(hudText('core')).toBe(t('ui.hud.core', { hp: 0 }));
    expect(element('[data-hud="core-bar-fill"]').style.width).toBe('0%');
  });

  it('Готов зовёт забег и живёт ровно в фазе строительства', () => {
    // §4.2 знает один переход `build → wave`, и делает его ИГРОК. До этой кнопки волну было нечем
    // начать мышью вовсе: «Дальше» обработчика не имеет намеренно (из отчёта забег выходит сам), а
    // `ready()` жил только в хуке оснастки — то есть сыграть можно было лишь из консоли браузера.
    readyClicks = 0;
    mount();

    const button = (): HTMLButtonElement => element('#hud [data-hud="ready"]') as HTMLButtonElement;
    expect(button().disabled, 'до первого снимка фаза забега неизвестна — кнопка заперта').toBe(true);

    renderHud(runModel(), SAMPLE_ATP);
    expect(button().textContent, 'подпись — строка словаря §14.2, а не литерал').toBe(ru['ui.button.ready']);
    expect(button().disabled, 'в фазе строительства кнопка живая').toBe(false);

    act(() => {
      button().click();
    });
    expect(readyClicks, 'нажатие дошло до забега').toBe(1);

    // И только в `build`: в остальных четырёх фазах нажимать нечего. Охрана `ready()` такой вызов
    // отвергает и сама, но кнопка, живая там, где она ничего не сделает, — обещание впустую.
    for (const state of ['wave', 'report', 'victory', 'defeat'] as const) {
      renderHud({ ...runModel(), state }, SAMPLE_ATP);
      expect(button().disabled, `фаза ${state}: кнопка заперта`).toBe(true);
    }
  });

  it('карты появляются при входе в build и на первой волне их нет', async () => {
    const cards = sampleCards();
    const store = await mountPanel(runModel({ cards }));

    expect(cardHeaders()).toEqual(cards.map((card) => t('card.header', card.params)));
    expect(cardTexts()).toEqual(cards.map((card) => t(`card.${card.template}`, card.params)));
    // Заголовок колонки §14.2 — тот же ключ, которым панель называет превью мутаций.
    expect(element('#panel').textContent).toContain(t('ui.panel.mutations'));

    // Волна 1: состав собирает дикий тип, карт не бывает вовсе — и пустой панели превью тоже.
    await act(async () => {
      store.set({ run: runModel({ wave: 1, cards: [] }) });
    });
    expect(cardHeaders()).toEqual([]);
    expect(element('#panel').textContent).not.toContain(t('ui.panel.mutations'));

    // Вне `build` карт нет НИ В ОДНОМ состоянии: превью мутаций — панель фазы `build` (§14.1), а
    // не оверлей на всю игру. Перебираются все четыре, а не одно: опаснее прочих `report` — в него
    // забег входит сразу после волны, и карты прошлого поколения висели бы там поверх готовящегося
    // штамма, обещая состав, который уже отыгран.
    for (const state of NOT_BUILD) {
      await act(async () => {
        store.set({ run: runModel({ state, cards }) });
      });
      expect(cardHeaders(), `в состоянии ${state} карт не показывают`).toEqual([]);
    }

    // И обратно в `build` — карты возвращаются тем же снимком стора.
    await act(async () => {
      store.set({ run: runModel({ cards }) });
    });
    expect(cardHeaders()).toHaveLength(cards.length);

    // Вход в `build` ПРОМАХОМ ДЕДЛАЙНА — отдельная ветвь, и снимок для неё собирается настоящей
    // таблицей переходов §4.4, а не полем `state`: вместе с состоянием он приносит поднятый
    // `evolving` (§8.12), ради которого проверка и стоит. По D258 состав ближайшей волны собран на
    // прошлом поколении, а карты повторяются — панель, отбирающая их по флагу, гасит превью ровно
    // на запасной волне, самой хрупкой ветви дня, и на снимках, выписанных руками, остаётся
    // зелёной.
    const started = transition(runModel({ cards }), { type: 'ready', arsenal: arsenal() }, content.tuning);
    const ended = transition(started, { type: 'waveEnded', coreDamage: CORE_DAMAGE }, content.tuning);
    const missed = transition(ended, { type: 'deadline', waveSpec: waveSpec(ended.wave + 1) }, content.tuning);
    expect(missed.state, 'промах дедлайна уводит забег в `build` (§8.12)').toBe('build');
    expect(missed.evolving, 'флаг снимается только по `evolved` (§4.4)').toBe(true);
    await act(async () => {
      store.set({ run: { ...missed, cards } });
    });
    expect(cardHeaders(), 'на запасной волне карты повторяются (D258)').toHaveLength(cards.length);
    expect(cardHeaders()).toEqual(cards.map((card) => t('card.header', card.params)));

    // Взаимное положение в колонке: §14.2 ставит «ПРЕВЬЮ МУТАЦИЙ» НАД магазином. Карты — главный
    // носитель столпа P-B, и уехав под список башен, они уходят за нижний край колонки: игрок
    // входит в фазу строительства, не увидев, на что отвечать. Проверки состава этого не видят —
    // им безразлично, что выше.
    const preview = element('#panel .cards');
    const shop = element('#panel .build-panel__title');
    const relation = preview.compareDocumentPosition(shop);
    expect(relation & Node.DOCUMENT_POSITION_FOLLOWING, 'превью мутаций стоит НАД магазином (§14.2)').toBeGreaterThan(
      0,
    );
  });

  it('строка отчёта гаснет и по evolved, и по дедлайну, а Дальше заперта всегда', () => {
    // Отчёт собирается настоящей таблицей переходов §4.4, а не выписывается полем `state`: вместе
    // с состоянием он приносит и поднятый флаг `evolving`, ради которого вся проверка и стоит.
    // Урон ядру ненулевой: на нуле HP не меняется, и вторая отрисовка не отличалась бы от первой.
    const wave = transition(runModel(), { type: 'ready', arsenal: arsenal() }, content.tuning);
    const report = transition(wave, { type: 'waveEnded', coreDamage: CORE_DAMAGE }, content.tuning);
    mount();

    expect(report.state, 'волна кончилась отчётом (§4.4)').toBe('report');
    expect(report.evolving, 'вход в `report` поднимает флаг (§4.4)').toBe(true);
    expect(report.coreHp, 'урон волны снят с HP ядра (D97)').toBe(content.tuning.run.coreHp - CORE_DAMAGE);
    renderHud(report, SAMPLE_ATP);
    expect(nextButton().textContent).toBe(t('ui.button.next'));
    expect(nextButton().disabled, 'пока штамм готовится, «Дальше» неактивна (§14.2)').toBe(true);
    expect(hudText('strain')).toBe(t('ui.report.strain_pending'));
    expect(hudText('core'), 'остаток HP ядра после волны').toBe(t('ui.hud.core', { hp: report.coreHp }));

    // Третья сторона — та же, что у значений верхней полосы: текст приходит из словаря, а не из
    // исходника. Одной сверки с `t()` мало и здесь: ожидание берётся из того же русского словаря,
    // и на строке, выписанной в коде литералом, оно совпадает — а английский игрок увидел бы две
    // русские строки (§14.6). Отличаться после смены языка обязаны обе.
    const strainRu = hudText('strain');
    const nextRu = nextButton().textContent;
    setLocale('en', en);
    renderHud(report, SAMPLE_ATP);
    expect(hudText('strain'), 'строка отчёта пришла из английского словаря').not.toBe(strainRu);
    expect(hudText('strain')).toBe(t('ui.report.strain_pending'));
    expect(nextButton().textContent, 'подпись кнопки пришла из английского словаря').not.toBe(nextRu);
    expect(nextButton().textContent).toBe(t('ui.button.next'));
    setLocale('ru', ru);
    renderHud(report, SAMPLE_ATP);

    // Ветвь первая: поколение пришло в срок.
    const evolved = transition(
      report,
      {
        type: 'evolved',
        population: emptyPopulation(SAMPLE_GENERATION + 1),
        fitnessValues: [],
        cards: sampleCards(),
        centroids: new Int32Array(0),
        diversity: emptyDiversity(),
        waveSpec: waveSpec(report.wave + 1),
      },
      content.tuning,
    );
    expect(evolved.state).toBe('build');
    renderHud(evolved, SAMPLE_ATP_SPENT);
    expect(hudText('strain')).toBe('');

    // Значения ПЕРЕрисованы, а не написаны однажды. Каждое из четырёх изменилось этим переходом:
    // поколение пришло новым (§4.4), волна стала следующей, HP ядра решил `run.coreHpRestore`
    // (D198, D260), остаток АТФ сменила покупка.
    expect(evolved.generation, 'поколение пришло новым').toBe(SAMPLE_GENERATION + 1);
    expect(evolved.wave, 'вход в build — следующая волна').toBe(report.wave + 1);
    expect(evolved.coreHp, 'HP ядра на входе в build изменилось').not.toBe(report.coreHp);
    expect(hudText('generation')).toBe(t('ui.hud.generation', { generation: evolved.generation }));
    expect(hudText('wave')).toBe(t('ui.hud.wave', { wave: evolved.wave, waves: content.tuning.run.waves }));
    expect(hudText('core')).toBe(t('ui.hud.core', { hp: evolved.coreHp }));
    expect(hudText('atp')).toBe(t('ui.hud.atp', { atp: SAMPLE_ATP_SPENT }));

    // Ветвь вторая: дедлайн. Флаг `evolving` при этом ОСТАЁТСЯ поднятым (§8.12) — реализация,
    // читающая его буквально, заперла бы забег на промахе навсегда.
    const missed = transition(report, { type: 'deadline', waveSpec: waveSpec(report.wave + 1) }, content.tuning);
    expect(missed.state).toBe('build');
    expect(missed.evolving, 'флаг снимается только по `evolved` (§4.4)').toBe(true);
    renderHud(missed, SAMPLE_ATP);
    // Строка отчёта гаснет по признаку СОСТОЯНИЯ: реализация, читающая здесь
    // `evolving`, обещала бы готовящийся штамм до конца забега.
    expect(hudText('strain'), 'вышли из report — строка отчёта пуста даже при поднятом evolving').toBe('');

    // И перебор остальных состояний — тот же приём, что `NOT_BUILD` у карт. Двух снимков `build`
    // выше мало: признак «не `build`» проходит их оба, но вешает «⟳ Штамм готовится…» на всю
    // волну и оставляет её навсегда в `victory` и `defeat` — экрана конца забега в дне нет (D261),
    // и HUD там последнее, что видит игрок. Флаг `evolving` поднят нарочно: строка и замок
    // принадлежат состоянию, а не флагу.
    for (const state of NOT_REPORT) {
      renderHud(runModel({ state, evolving: true }), SAMPLE_ATP);
      expect(hudText('strain'), `в состоянии ${state} строка отчёта молчит (§14.2)`).toBe('');
    }

    // «Дальше» заперта во ВСЕХ пяти состояниях: действия у неё нет, а живая кнопка, которая ничего
    // не делает, — обещание, которого интерфейс не держит. §14.2 рисует её только в `wave_report`,
    // и только неактивной; самого экрана в фазе 0 нет (D261).
    for (const state of [...NOT_REPORT, 'report'] as const) {
      renderHud(runModel({ state, evolving: true }), SAMPLE_ATP);
      expect(nextButton().disabled, `в состоянии ${state} «Дальше» заперта`).toBe(true);
    }
  });
});
