/**
 * T-0.5.6 · действие фазы строительства: `BuildAction` и `applyBuildAction` (§17.5, D119).
 *
 * Что здесь проверяется и почему именно так.
 *
 * 1. **Отказ «путь перекрыт» живёт в ядре, а не в кнопке** (H07, §5.2). Проверка стоит на биоме с
 *    единственным проходом: на `bloodstream` её не поставить вовсе — коридор там `tissue`, то есть
 *    не строим, и ни одна постройка пути не рвёт (§5.2 прямо говорит, что правило нужно для
 *    `buildable`-перемычек). Поэтому биом теста свой: мост из двух строимых клеток, первая из
 *    которых уже занята. Занята она **в самой расстановке**, а не вторым вызовом: так тест падает и
 *    в том случае, когда `applyBuildAction` забывает наложить `Layout` на сетку (`applyLayout`) —
 *    без наложения `canPlace` не видит уже стоящих построек и пропускает постройку, которая рвёт
 *    путь. Перемычка запирается по очереди **башней и барьером**: наложение расстановки — два
 *    цикла, и код, кладущий на сетку одни башни, прошёл бы проверку с башней целиком (барьеров во
 *    всех прочих расстановках теста нет вовсе). Рядом с отказом стоит **положительный контроль на
 *    той же клетке** и пустой расстановке: ключ отказа один на обе причины («не строима» и «рвёт
 *    путь»), поэтому один лишь отрицательный случай прошёл бы и на подменённом биоме, где эта
 *    клетка — стенка, не доказав ни правила §5.2, ни того, что биом берётся из `layout.biome`.
 *    Построенная башня сверяется целиком, и прежде всего координатами: ширина биома-моста 7 —
 *    единственное место теста, где она отличается от 24, поэтому зашитый знаменатель декодирования
 *    `i = y × width + x` (C3) виден только здесь.
 * 2. **Отказ — ключ локализации, а не текст** (§14.6, D128, D252). Ключ выписан строкой: он
 *    контракт для T-0.5.7, которая заводит пространство `ui.*` в словарях.
 * 3. **Успешная постройка кладёт `TowerInstance` в `layout.towers`** — с полями из данных типа
 *    башни и нулевыми ветками (§17.5, §6.2, C8). Эталоны выписаны числами (300 HP, 100 АТФ,
 *    приоритет `first` — C4), а не прочитаны из `content.towers`: число ловит перепутанные местами
 *    поля, а сверка с тем же источником, из которого их берёт код, — нет. Сверяются **обе** башни
 *    целиком и **разных типов**: у `tower:macrophage` приоритет `first` и цена 100, у
 *    `tower:neutrophil` — `most_grouped` и 120. По `hp` типы не различаются вовсе: у всех четырёх
 *    башен прототипа он равен 300 (C4), то есть `hp` — константа контента, а не признак типа, и
 *    ядро, штампующее `hp` по данным одной фиксированной башни, обе сверки проходит. Поэтому третья
 *    постройка идёт на оснастке — индексе контента, у которого `hp` одной башни изменён, — и только
 *    она доказывает, что `hp` читается из данных ПОСТРОЕННОГО типа. Клетка взята в строке 3, а не
 *    1: при `x ≥ 1` и `y ≥ 2` знаменатели 24 и 16 расходятся, то есть декодирование
 *    `i = y × width + x` (C3) проверяется, а не совпадает случайно.
 * 4. **Ветви фазы 0** (контракт карточки): `ready` проходит, четыре неисполняемые ветви
 *    возвращают `ok: false` с ключом-заглушкой и расстановку не трогают. Обе проверки стоят на
 *    НЕПУСТОЙ расстановке и сверяют её с глубокой копией целиком: на пустой расстановке утверждать
 *    о безвредности нечего — `layout.towers.length = 0` в ветви `ready` и `splice` в ветви `sell`
 *    оставили бы такую проверку зелёной, а игроку стёрли бы поле нажатием «Готово» и снесли бы
 *    башню под отказ «недоступно». Копия сверяется целиком ещё и потому, что `barriers` и `zones`
 *    иначе не сверяет ни одно утверждение карточки.
 * 5. **Границы и испорченный вход.** Отказ проверяется на всех четырёх нестроимых типах клетки
 *    (§5.2 — стенка, ткань, вход, ядро), а не на одной стенке: ткань проходима, но не строима, и
 *    ядро, спрашивающее `canPlace` не для всех типов, ставит башню посреди коридора. Рядом — три
 *    адреса, которых в поле нет вовсе: индекс, сдвинутый на целое поле (`74 ± 384`), дробный
 *    `74,5` и `NaN`. Первые два свёрткой `((cell % n) + n) % n` попали бы ровно на строимую клетку
 *    74, дробный — на неё же усечением, и рядом с ними стоит положительный контроль: на той же
 *    расстановке клетка 74 строится. То есть нормализация адреса наблюдаема, и зелёным остаётся
 *    только ядро, берущее `cell` как есть. Неизвестные биом и тип башни роняют `Error`, включая
 *    имена, унаследованные от `Object.prototype` (`constructor`, `toString`): оба индекса контента
 *    — обычные объекты, и сторож по `undefined` пропустил бы такую строку в расстановку. У биома
 *    сверяется **текст** ошибки, а не только класс: стёртый сторож роняет тот же вызов сырым
 *    `TypeError` из `makeGrid`, и проверка по классу засчитала бы это падение за срабатывание
 *    сторожа. Источники всех входов реальны: пиксель, переведённый в клетку панелью T-0.5.7, и
 *    чужой `ReplayFile.actions` (T-0.10.4).
 * 6. **`id` башни — не длина массива и не слот.** Проверяется на расстановке с дырой в нумерации:
 *    продажа (T-1.14) вынет башню из середины, и `length` выдал бы занятый `id`.
 *
 * Режим детерминизма §17.2 действует и на тест: эталоны — числа, `Math.*` кроме разрешённых не
 * зовётся.
 */
import { describe, expect, it } from 'vitest';

import type { BiomeJson } from '../src/content/biome';
import { loadBiome } from '../src/content/biome';
import type { ContentIndex } from '../src/content/index';
import type { Layout, TowerInstance } from '../src/sim/layout';
import { applyBuildAction } from '../src/sim/build-actions';
import { TEST_BIOME, testContent } from './fixtures/wave';

/**
 * Биом с единственным проходом: мост из двух строимых клеток `(3, 1)` и `(3, 2)` — всё, что
 * связывает вход `(0, 1)` с ядром `(4, 1)`. Легенда карты — §5.4: `#` стенка, `.` ткань, `+`
 * строимая ткань, `S` вход, `C` ядро.
 *
 * Биом собирается `loadBiome`, а не кладётся в `packages/content/data/biomes.json`: он оснастка
 * теста, а не контент игры — биом прототипа один (C2), и второй в данных сломал бы и §18.5, и
 * снапшоты дня 1.
 */
const BRIDGE_BIOME_JSON: BiomeJson = {
  id: 'biome:test_bridge',
  width: 7,
  height: 4,
  map: ['#######', 'S..+CC#', '#..+CC#', '#######'],
  spawns: [{ x: 0, y: 1 }],
  core: { x: 4, y: 1 },
  routeTagRules: [],
  waveCapTicks: 2400,
  lockedGenes: [],
  landmarks: [],
};

/** Индекс контента с биомом-мостом: башни, гены и ручки — те же, что у фикстуры волны. */
const bridgeContent: ContentIndex = {
  ...testContent,
  biomes: { ...testContent.biomes, [BRIDGE_BIOME_JSON.id]: loadBiome(BRIDGE_BIOME_JSON) },
};

/**
 * HP башни-оснастки. У всех четырёх башен прототипа `hp` равен 300 (C4), поэтому в контенте фазы 0
 * нет ни одной пары типов, различимой по этому полю, — а значит, нет и случая, в котором видно,
 * что `hp` взят из данных построенного типа, а не из данных какой-то одной башни. Число отличается
 * и от 300, и от всех цен (90, 100, 120, 140): перепутанные местами поля тогда видны.
 */
const FIXTURE_TOWER_HP = 450;

/**
 * Индекс контента, в котором у `tower:complement` собственный `hp`. Оснастка теста, а не правка
 * `packages/content/data/towers.json`: числа игры живут в контенте (§18.5), и подгонять их под
 * тест нельзя — можно только подменить индекс на входе функции, ровно как это сделает чужой
 * контент в реплее.
 */
const hardyContent: ContentIndex = {
  ...testContent,
  towers: {
    ...testContent.towers,
    'tower:complement': { ...testContent.towers['tower:complement'], hp: FIXTURE_TOWER_HP },
  },
};

/** Клетка `(x, y)` биома-моста в адресации `i = y × width + x` (C3). */
function bridgeCell(x: number, y: number): number {
  return y * BRIDGE_BIOME_JSON.width + x;
}

/** Башня на первой клетке моста: расстановка допустимая — вторая клетка моста ещё свободна. */
function bridgeTower(): TowerInstance {
  return {
    id: 0,
    type: 'tower:macrophage',
    x: 3,
    y: 1,
    a: 0,
    b: 0,
    priority: 'first',
    hp: 300,
    disabledTicks: 0,
    invested: 100,
  };
}

/**
 * Клеток в `bloodstream` — 24 × 16 (C2, §5.4), то есть индексы 0…383. Число нужно двум адресам
 * отказа: индекс, сдвинутый на целое поле, свёрткой `((cell % n) + n) % n` попал бы на строимую
 * клетку, и без такого входа нормализация адреса ненаблюдаема.
 */
const CELL_COUNT = 24 * 16;

/**
 * Строимая клетка `(2, 3)` биома прототипа — единственный адрес, на котором постройка обязана
 * пройти. Строка именно третья: `bloodstream` — 24 × 16, и при `y ≥ 2` частные по ширине и по
 * высоте расходятся (74 / 24 = 3, 74 / 16 = 4), а `x ≥ 1` отличает частное от остатка; в строке 1
 * обе ошибки декодирования `i = y × width + x` (C3) давали бы верный ответ случайно.
 *
 * Тот же адрес служит мишенью подмены: `74 + 384`, `74 − 384` и `74,5` — три записи ЭТОЙ клетки,
 * которых в поле нет, и каждая из них обязана получить отказ.
 */
const BUILDABLE_CELL = 3 * 24 + 2;

/**
 * Непустая расстановка биома прототипа: башня, барьер и зона — по записи в каждом из трёх массивов
 * `Layout`. Нужна везде, где проверяется БЕЗВРЕДНОСТЬ: на пустой расстановке «действие ничего не
 * испортило» — утверждение ни о чём, и его проходит и ветвь, стирающая поле целиком.
 *
 * Башня и барьер стоят на клетках `(4, 3)` и `(6, 3)` — не на `BUILDABLE_CELL`: адрес отказа,
 * свёрнутый по модулю, обязан попадать на клетку, которая СВОБОДНА и строима, иначе свёртка
 * получит отказ по другой причине и останется незамеченной. Положительный контроль в том же тесте
 * это и доказывает.
 */
function occupiedLayout(): Layout {
  return {
    biome: TEST_BIOME,
    towers: [
      {
        id: 3,
        type: 'tower:macrophage',
        x: 4,
        y: 3,
        a: 0,
        b: 0,
        priority: 'first',
        hp: 300,
        disabledTicks: 0,
        invested: 100,
      },
    ],
    barriers: [{ id: 1, x: 6, y: 3, hp: 400, a: 0, b: 0 }],
    zones: [{ id: 'zone:edema', x: 8, y: 3, wavesLeft: 2 }],
  };
}

/**
 * Глубокая копия расстановки: эталон для сверки «действие её не тронуло». Копия именно глубокая —
 * `{ ...layout }` разделил бы с оригиналом все три массива, и `toEqual` сравнивал бы расстановку
 * саму с собой.
 */
function snapshot(layout: Layout): Layout {
  return {
    biome: layout.biome,
    towers: layout.towers.map((tower) => ({ ...tower })),
    barriers: layout.barriers.map((barrier) => ({ ...barrier })),
    zones: layout.zones.map((zone) => ({ ...zone })),
  };
}

describe('T-0.5.6 · applyBuildAction', () => {
  it('постройка в единственный проход возвращает ok: false и ключ отказа', () => {
    // Положительный контроль: та же клетка моста и та же башня, но расстановка ПУСТАЯ — первая
    // клетка моста свободна, путь от входа к ядру остаётся, и ядро обязано согласиться. Без этой
    // половины отказ ниже ничего не доказывает: он получился бы и на любом другом биоме, где клетка
    // 17 — стенка, то есть и у кода, который `layout.biome` вовсе не читает.
    const free: Layout = { biome: BRIDGE_BIOME_JSON.id, towers: [], barriers: [], zones: [] };
    const allowed = applyBuildAction(bridgeContent, free, {
      type: 'build',
      tower: 'tower:neutrophil',
      cell: bridgeCell(3, 2),
    });
    expect(allowed).toEqual({ ok: true });
    expect(free.towers).toHaveLength(1);
    // Башня сверяется целиком, и прежде всего координатами: ширина биома-моста 7, а не 24, поэтому
    // декодирование с зашитым знаменателем даёт здесь `(17, 0)` — координаты вне поля 7 × 4. Такая
    // башня не отказ и не ошибка: она молча ложится в расстановку и роняет `applyLayout` уже на
    // старте волны (а при меньшем промахе — тихо разводит реплей).
    expect(free.towers[0]).toEqual({
      id: 0,
      type: 'tower:neutrophil',
      x: 3,
      y: 2,
      a: 0,
      b: 0,
      priority: 'most_grouped',
      hp: 300,
      disabledTicks: 0,
      invested: 120,
    });

    const layout: Layout = {
      biome: BRIDGE_BIOME_JSON.id,
      towers: [bridgeTower()],
      barriers: [],
      zones: [],
    };

    const result = applyBuildAction(bridgeContent, layout, {
      type: 'build',
      tower: 'tower:neutrophil',
      cell: bridgeCell(3, 2),
    });

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('ui.build.path_blocked');
    // Расстановка не тронута: отказ не оставляет полубашни.
    expect(layout.towers).toHaveLength(1);
    expect(layout.towers[0].id).toBe(0);

    // Та же перемычка, запертая БАРЬЕРОМ, а не башней. Наложение расстановки на сетку — два цикла
    // (`towers` и `barriers`), и без этого случая второй не проверен ничем: во всех остальных
    // расстановках теста `barriers` пуст. Барьер не проходим для класса без `burrow` (C3,
    // `walkable`), поэтому постройка на второй клетке моста запирает вход ровно так же.
    const walled: Layout = {
      biome: BRIDGE_BIOME_JSON.id,
      towers: [],
      barriers: [{ id: 0, x: 3, y: 1, hp: 400, a: 0, b: 0 }],
      zones: [],
    };

    const blockedByBarrier = applyBuildAction(bridgeContent, walled, {
      type: 'build',
      tower: 'tower:neutrophil',
      cell: bridgeCell(3, 2),
    });

    expect(blockedByBarrier).toEqual({ ok: false, reason: 'ui.build.path_blocked' });
    expect(walled.towers).toHaveLength(0);
  });

  it('успешная постройка добавляет TowerInstance в layout.towers', () => {
    const layout: Layout = { biome: TEST_BIOME, towers: [], barriers: [], zones: [] };
    // Клетка (2, 3) `bloodstream` — строимая полоса вдоль северного коридора: путь она не рвёт.
    // Почему строка третья, а не первая, — в комментарии `BUILDABLE_CELL`: там же названы три её
    // записи, которых в поле нет и которые обязаны получить отказ.
    const cell = BUILDABLE_CELL;

    const result = applyBuildAction(testContent, layout, { type: 'build', tower: 'tower:macrophage', cell });

    expect(result.ok).toBe(true);
    expect(result.reason).toBeUndefined();
    expect(layout.towers).toHaveLength(1);
    expect(layout.towers[0]).toEqual({
      id: 0,
      type: 'tower:macrophage',
      x: 2,
      y: 3,
      a: 0,
      b: 0,
      priority: 'first',
      hp: 300,
      disabledTicks: 0,
      invested: 100,
    });

    // Вторая башня получает свой id и встаёт следом, а не поверх первой. Тип у неё ДРУГОЙ и
    // сверяется она целиком: `tower:neutrophil` отличается от `tower:macrophage` и приоритетом
    // (`most_grouped` против `first`, C4), и ценой (120 против 100, C8). Проверка по одному `id`
    // пропустила бы ядро, штампующее любую башню по данным первой.
    const second = applyBuildAction(testContent, layout, { type: 'build', tower: 'tower:neutrophil', cell: cell + 2 });
    expect(second.ok).toBe(true);
    expect(layout.towers).toHaveLength(2);
    expect(layout.towers[1]).toEqual({
      id: 1,
      type: 'tower:neutrophil',
      x: 4,
      y: 3,
      a: 0,
      b: 0,
      priority: 'most_grouped',
      hp: 300,
      disabledTicks: 0,
      invested: 120,
    });

    // Третья постройка — на оснастке, где `hp` башни отличается от 300. Обе сверки выше различают
    // типы приоритетом и ценой, но не HP: он одинаков у всех башен прототипа, и ядро, берущее
    // `hp` из данных одной фиксированной башни, проходит их обе. Здесь такое ядро вернёт 300 там,
    // где данные построенного типа дают другое число.
    const hardy = applyBuildAction(hardyContent, layout, {
      type: 'build',
      tower: 'tower:complement',
      cell: cell + 4,
    });
    expect(hardy.ok).toBe(true);
    expect(layout.towers).toHaveLength(3);
    expect(layout.towers[2]).toEqual({
      id: 2,
      type: 'tower:complement',
      x: 6,
      y: 3,
      a: 0,
      b: 0,
      priority: 'highest_hp',
      // Единственный эталон теста, выписанный не числом: это `hp` самой оснастки, которого в
      // контенте игры нет. Остальные поля — числа и строки C4.
      hp: FIXTURE_TOWER_HP,
      disabledTicks: 0,
      invested: 140,
    });
  });

  it('свободный id больше наибольшего занятого, а не равен длине расстановки', () => {
    // Дыра в нумерации: после продажи (T-1.14) в расстановке останется один слот с `id` 7, и
    // нумерация «от количества» выдала бы 1 — `id`, который в расстановке уже живёт (или будет жить
    // после следующей продажи). `id` — сквозной ключ телеметрии и реплея, слот — индекс в массиве.
    const layout: Layout = {
      biome: TEST_BIOME,
      towers: [
        {
          id: 7,
          type: 'tower:macrophage',
          x: 2,
          y: 3,
          a: 0,
          b: 0,
          priority: 'first',
          hp: 300,
          disabledTicks: 0,
          invested: 100,
        },
      ],
      barriers: [],
      zones: [],
    };

    const result = applyBuildAction(testContent, layout, {
      type: 'build',
      tower: 'tower:macrophage',
      cell: 3 * 24 + 4,
    });

    expect(result).toEqual({ ok: true });
    expect(layout.towers).toHaveLength(2);
    expect(layout.towers[1].id).toBe(8);
  });

  it('нестроимая клетка, промах мимо поля и дробный адрес отказывают одним ключом', () => {
    // Расстановка НЕПУСТАЯ: отказ обязан не тронуть ни один из трёх её массивов, а на пустой
    // расстановке «ничего не испортил» — утверждение ни о чём.
    const layout = occupiedLayout();
    const before = snapshot(layout);

    const refusals = [
      // Четыре типа клетки, на которых §5.2 строить не даёт. Стенка — угол рамки; ТКАНЬ проходима,
      // но не строима, и это единственный коридор `bloodstream`: ядро, спрашивающее `canPlace` не
      // для всех типов, ставит сюда башню и запирает поле. Вход и ядро — самые вероятные промахи
      // панели T-0.5.7: по ним игрок кликает чаще, чем по стенке. Те же четыре клетки проверяют
      // сам `canPlace` в `grid.test.ts`.
      0,
      2 * 24 + 5,
      48,
      189,
      // Адреса, которых в поле нет. Первые два — соседние с краем промахи: клик мимо поля в панели
      // T-0.5.7 и чужой `ReplayFile.actions` (T-0.10.4).
      -1,
      CELL_COUNT,
      // Те же промахи, но выбранные так, что подмена арифметики видна: свёртка
      // `((cell % n) + n) % n` переводит оба на `BUILDABLE_CELL`, то есть на клетку, куда постройка
      // ПРОХОДИТ (положительный контроль ниже). Ядро, приводящее индекс в диапазон, построит башню
      // не там, куда пришло действие, и разведёт реплей без единого отказа.
      CELL_COUNT + BUILDABLE_CELL,
      BUILDABLE_CELL - CELL_COUNT,
      // Дробный адрес той же клетки: `cell` приходит из перевода пикселя в клетку (T-0.5.7) и из
      // JSON реплея, где `74.5` ничем не хуже `74`. Усечение `Math.trunc(cell)` дало бы здесь
      // строимую 74 — то есть молчаливое попадание в соседнюю клетку вместо отказа.
      BUILDABLE_CELL + 0.5,
      Number.NaN,
    ];

    // Адрес уходит подписью утверждения, а не полем сверяемого объекта: подпись называет вход в
    // отчёте о падении, а полем он сверялся бы сам с собой.
    for (const cell of refusals) {
      const refusal = applyBuildAction(testContent, layout, { type: 'build', tower: 'tower:macrophage', cell });
      expect(refusal, `клетка ${cell}`).toEqual({ ok: false, reason: 'ui.build.path_blocked' });
    }
    expect(layout).toEqual(before);

    // Положительный контроль ТОЙ ЖЕ расстановки: клетка `BUILDABLE_CELL` свободна, строима и пути
    // не рвёт. Без него два свёрнутых адреса и дробный ничего не доказывали бы — отказ по ним мог
    // бы получиться и оттого, что на этой расстановке не строится сама клетка 74.
    const placed = applyBuildAction(testContent, layout, {
      type: 'build',
      tower: 'tower:macrophage',
      cell: BUILDABLE_CELL,
    });

    expect(placed).toEqual({ ok: true });
    expect(layout.towers).toHaveLength(2);
    expect(layout.towers[1].x).toBe(2);
    expect(layout.towers[1].y).toBe(3);
  });

  it('действие с tower: "constructor" бросает, а не строит', () => {
    const layout: Layout = { biome: TEST_BIOME, towers: [], barriers: [], zones: [] };
    // `content.towers` и `content.biomes` — обычные объекты-литералы, поэтому `towers['constructor']`
    // и `towers['toString']` возвращают функции `Object.prototype`, а не `undefined`. Сторож по
    // `undefined` пропускал бы их дальше: в расстановку легла бы башня с `priority`, `hp` и
    // `invested` равными `undefined` (в JSON реплея эти поля просто исчезают), а неизвестный биом
    // падал бы не объявленным `Error`, а сырым `TypeError` из `makeGrid`.
    for (const tower of ['constructor', 'toString', 'valueOf', 'hasOwnProperty']) {
      expect(() => applyBuildAction(testContent, layout, { type: 'build', tower, cell: 3 * 24 + 2 })).toThrow(Error);
    }

    // У биома сверяется сообщение, а не класс: без сторожа `makeGrid` получает функцию
    // `Object.prototype.constructor` (или `undefined`) и роняет сырой `TypeError`, который прошёл
    // бы проверку по классу `Error` — то есть стёртый сторож остался бы незамеченным.
    const inherited: Layout = { biome: 'constructor', towers: [], barriers: [], zones: [] };
    expect(() =>
      applyBuildAction(testContent, inherited, { type: 'build', tower: 'tower:macrophage', cell: 3 * 24 + 2 }),
    ).toThrow(/биом «constructor» не найден/);

    const unknown: Layout = { biome: 'biome:missing', towers: [], barriers: [], zones: [] };
    expect(() =>
      applyBuildAction(testContent, unknown, { type: 'build', tower: 'tower:macrophage', cell: 3 * 24 + 2 }),
    ).toThrow(/биом «biome:missing» не найден/);

    expect(layout.towers).toHaveLength(0);
    expect(inherited.towers).toHaveLength(0);
    expect(unknown.towers).toHaveLength(0);
  });

  it('ready проходит, а четыре ветви фаз 1 отказывают ключом-заглушкой', () => {
    // Расстановка непустая, и сверяется она целиком: обе проверки этого теста — о БЕЗВРЕДНОСТИ, а
    // безвредность на пустой расстановке ненаблюдаема. Ветвь `ready` зовёт панель перед каждым
    // стартом волны (T-0.5.5, T-0.6.4), и `layout.towers.length = 0` в ней стёрло бы игроку поле
    // нажатием «Готово», честно ответив `{ ok: true }`.
    const layout = occupiedLayout();
    const before = snapshot(layout);

    expect(applyBuildAction(testContent, layout, { type: 'ready' })).toEqual({ ok: true });
    expect(layout).toEqual(before);

    // `slot: 0` указывает на СУЩЕСТВУЮЩУЮ башню: наполовину дописанная ветвь (T-1.14 доделывает
    // `sell` и `relocate`) снесла бы её и одновременно отчиталась отказом — панель показала бы
    // «недоступно», а башня исчезла бы. На пустой расстановке такой `splice` не делает ничего.
    const later = [
      applyBuildAction(testContent, layout, { type: 'sell', slot: 0 }),
      applyBuildAction(testContent, layout, { type: 'relocate', slot: 0, cell: BUILDABLE_CELL }),
      applyBuildAction(testContent, layout, { type: 'upgrade', slot: 0, branch: 'a', level: 1 }),
      applyBuildAction(testContent, layout, { type: 'priority', slot: 0, mode: 'last' }),
    ];
    for (const result of later) expect(result).toEqual({ ok: false, reason: 'ui.build.unavailable' });

    expect(layout).toEqual(before);
  });
});
