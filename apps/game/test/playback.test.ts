/**
 * T-0.5.4 · воспроизведение потока `events`: связка «запись журнала → вид патогена» и правило D130.
 *
 * Чем проверяется. Поток собирается здесь ВРУЧНУЮ, записями по шесть Int32 в раскладке §17.5
 * (`[tick, type, subjectId, objectId, a, b]`), а не берётся у `stepWave`. Причин две. Первая —
 * наблюдаемость: числа позиций в потоке раннера зависят от генома, поля потоков и расстановки, и
 * ошибка в интерполяции утонула бы в них. Вторая названа «Граблями» карточки: `STATE_CHANGE` в фазе
 * 0 не приходит НИ РАЗУ (состояние `waiting` недостижимо, пункт 42 реестра), и его ветку можно
 * исполнить только синтетическим потоком — что второй тест и делает.
 *
 * Позиции взяты правдоподобными, а не круглыми: вход прототипа `{x: 0, y: 13}` даёт центр клетки
 * 512/13824 в единицах ядра, и первая запись `MOVE` приходит уже сдвинутой шагом тика. Единицы —
 * §17.2 (1 клетка = 1024), пиксели поля — §14.3 (1 клетка = 32 px), то есть 32 единицы на пиксель;
 * эталоны ниже выписаны числами, а не пересчитаны формулой проверяемого модуля.
 *
 * `Application` тесты не поднимают: под jsdom он падает на `CanvasRenderer` (те же «Грабли», что у
 * T-0.5.1 и T-0.5.3). `Playback` смотрит только на слой `creatures`, и стуб слоёв это показывает —
 * поля `app` в нём нет вовсе.
 *
 * Три величины разбора наружу не выходят вовсе, и каждая тихо ломает картинку: код состояния,
 * направление движения и связь «существо → группа». Читаются они там же, где их читает настоящий
 * кадр, — в аргументе `PathogenView.tick` (шпион `watch`), в повороте узла `appendages`
 * (`appendagesDeg`) и в поле `PathogenView.key`. Поэтому числа в записях РАЗВЕДЕНЫ: в спеке две
 * группы с разными геномами, у записи `SPAWN` ненулевые `objectId` и `b`, у `STATE_CHANGE` разные
 * коды в `a` и `b`, у движения два взаимно перпендикулярных вектора с РАЗНЫМИ приращениями по осям
 * (36 против 48 единиц). На нулях, на одинаковых значениях и на равной диагонали неразличимы и
 * соседние поля записи, и две координаты, и чтение чужого совпало бы с верным случайно.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import paletteJson from '@antigen/content/data/palette.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import type { BiomeJson, GeneJson, Genome, TowerJson, TuningJson, WaveSpec } from '@antigen/core';
import { CreatureState, EVENT_STRIDE, EventType, GENE, loadContent, visualKey, wildTypeGenome } from '@antigen/core';
import { Container } from 'pixi.js';
import { describe, expect, it, vi } from 'vitest';

import type { RenderApp } from '../src/render/app';
import { loadPalette } from '../src/render/palette';
import type { CreatureViewState, PathogenView } from '../src/render/pathogen';
import { applyEvents, createPlayback, interpolate } from '../src/render/playback';

const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});
const pal = loadPalette(paletteJson);

/**
 * Геном второй группы: дикий тип с другой корзиной `speed` (1,3 против 1,0 — порог ART §4.1 лежит
 * между ними, `SPEED_EDGES` ядра).
 *
 * Отличие нужно ровно затем, чтобы у двух групп были РАЗНЫЕ ключи внешности. На одинаковых геномах
 * запись `SPAWN`, прочитавшая вместо поля `a` соседнее поле, дала бы тот же самый вид, и связь
 * «геном группы ← поле `a`» (D117, §17.5) не проверялась бы ничем.
 */
function fasterGenome(): Genome {
  const g = wildTypeGenome(content);
  g[GENE.speed] = 1300;
  return g;
}

/** Спека волны из двух групп: `Playback` берёт из неё только геном по `groupIndex` записи `SPAWN`. */
const SPEC: WaveSpec = {
  wave: 1,
  biomassBudget: 300,
  groups: [
    { genome: wildTypeGenome(content), count: 2, spawnIndex: 0, delayTicks: 0 },
    { genome: fasterGenome(), count: 1, spawnIndex: 0, delayTicks: 8 },
  ],
  fallback: false,
};

/**
 * Ключи внешности групп спеки.
 *
 * Считаются `visualKey` ЯДРА, а не проверяемым модулем: ключ — это контракт T-0.2.2, по которому
 * тело на поле и мини-фенотип карты обязаны совпасть (ART §4.3).
 */
const GROUP_KEYS = SPEC.groups.map((group) => visualKey(group.genome));

/** Единиц ядра в одном пикселе поля: 1024 единицы клетки (§17.2) против 32 px клетки (§14.3). */
const UNITS_PER_PX = 32;

/** id существа в потоке: числа произвольные — важно лишь, что записи ссылаются на них. */
const FIRST = 7;
const SECOND = 9;

/**
 * Слои представления для `Playback`.
 *
 * Поле `app` отсутствует физически, а не заполнено заглушкой: `Application.init()` под jsdom не
 * встаёт, и обращение `Playback` к приложению обязано падать тестом, а не проходить молча.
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

/**
 * Собрать плоский журнал из записей по шесть Int32 (§17.5, D94).
 *
 * @param records записи `[tick, type, subjectId, objectId, a, b]`
 */
function stream(records: readonly (readonly number[])[]): Int32Array {
  const words = new Int32Array(records.length * EVENT_STRIDE);
  for (const [i, record] of records.entries()) {
    expect(record, 'запись журнала — ровно шесть Int32').toHaveLength(EVENT_STRIDE);
    words.set(record, i * EVENT_STRIDE);
  }
  return words;
}

/**
 * Подсмотреть состояние, которое воспроизведение подаёт виду каждый кадр.
 *
 * `CreatureViewState` наружу `Playback` не отдаёт — контракт карточки называет ровно две вещи,
 * `tick` и `view`. Поэтому состояние читается там же, где его читает настоящий кадр: в аргументе
 * `PathogenView.tick`. Шпион зовёт исходный `tick`, то есть позиция и поворот продолжают ставиться.
 *
 * @param view вид существа
 * @returns функция, отдающая состояние последнего кадра
 */
function watch(view: PathogenView | undefined): () => CreatureViewState {
  expect(view, 'вид существа заведён').toBeDefined();
  const spy = vi.spyOn(view as PathogenView, 'tick');
  return () => {
    const last = spy.mock.calls.at(-1);
    expect(last, 'вид получил хотя бы один кадр').toBeDefined();
    return (last as [number, CreatureViewState])[1];
  };
}

/**
 * Поворот узла `appendages` в градусах [0, 360): `atan2` отдаёт отрицательные, ART считает от нуля.
 *
 * Направление движения наружу не выходит вовсе, и читатель у него ровно один — разворот жгутиков
 * против движения (`PathogenView.tick`, T-0.5.3). Значит и проверяется оно там, где его видит
 * игрок. Метка узла выписана строкой, а не импортирована: то же соглашение, что в тесте T-0.5.3.
 *
 * @param view вид существа
 */
function appendagesDeg(view: PathogenView | undefined): number {
  const node = view?.root.getChildByLabel('appendages');
  expect(node, 'в дереве вида есть узел «appendages»').not.toBeNull();
  const deg = ((node?.rotation ?? 0) * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}

describe('T-0.5.4 · воспроизведение events', () => {
  it('спавн показывается без интерполяции с позиции спавна', () => {
    const layers = layersStub();
    const pb = createPlayback({ spec: SPEC, layers, pal });

    // Тик 0 разбирается в два приёма: сначала начало волны со спавном, потом первая запись `MOVE`
    // того же тика (H05, вариант «а»: `MOVE` пишется на каждое живое существо каждый тик, поэтому
    // позиция приходит сразу). Гранулярность вызова документами не задана, а разрыв показывает
    // промежуток, в котором существо уже заведено, но позиции у него ещё нет.
    const spawn0 = stream([
      [0, EventType.WAVE_START, SPEC.wave, 0, SPEC.groups.length, SPEC.biomassBudget],
      [0, EventType.SPAWN, FIRST, 0, 0, 0],
    ]);
    applyEvents(pb, spawn0, spawn0.length / EVENT_STRIDE);

    const view = pb.view(FIRST);
    expect(view, 'запись SPAWN завела вид существа').toBeDefined();
    expect(layers.creatures.children).toContain(view?.root);
    // До первой записи `MOVE` позиции не существует вовсе, и вид скрыт: показать существо в точке
    // (0, 0) — в левом верхнем углу поля — хуже, чем не показать вовсе. Наблюдается это только
    // самим флагом: координаты Pixi ставит и невидимому узлу, и сверка позиций зелена на обоих.
    expect(view?.root.visible, 'до первой записи MOVE вид скрыт').toBe(false);

    const move0 = stream([[0, EventType.MOVE, FIRST, 0, 573, 13824]]);
    applyEvents(pb, move0, move0.length / EVENT_STRIDE);
    expect(view?.root.visible, 'первая запись MOVE показывает вид').toBe(true);

    // D130: «спавн без интерполяции с позиции спавна». Прочтение принято умолчанием разведки дня:
    // первый кадр существа не интерполируется — вид стоит в позиции своей первой записи `MOVE`.
    // Наивная интерполяция «из ниоткуда» дала бы при малой alpha точку около нуля, то есть въезд
    // существа из левого верхнего угла поля; три alpha подряд ловят это, одна — нет.
    for (const alpha of [0, 0.5, 0.9, 1]) {
      interpolate(pb, alpha);
      expect(view?.root.position.x, `alpha ${alpha}`).toBe(573 / UNITS_PER_PX);
      expect(view?.root.position.y, `alpha ${alpha}`).toBe(13824 / UNITS_PER_PX);
    }
    // Позиция не осталась нулём: сверка «одинаково при всех alpha» зелена и на невыставленном виде.
    expect(view?.root.position.x).toBeGreaterThan(0);
  });

  it('позиция между двумя MOVE интерполируется по alpha', () => {
    const layers = layersStub();
    const pb = createPlayback({ spec: SPEC, layers, pal });

    const tick0 = stream([
      [0, EventType.WAVE_START, SPEC.wave, 0, SPEC.groups.length, SPEC.biomassBudget],
      [0, EventType.SPAWN, FIRST, 0, 0, 0],
      [0, EventType.MOVE, FIRST, 0, 573, 13824],
    ]);
    applyEvents(pb, tick0, tick0.length / EVENT_STRIDE);

    // Тик 1. Шаг идёт по ОБЕИМ осям, и приращения в нём разные: 36 единиц вправо, 48 вниз. Длина
    // шага при этом прежняя — 60 единиц против 61 у шага тика (треугольник 3-4-5 взят ради ровного
    // угла), — а развести оси пришлось потому, что равная диагональ того же шага дала бы 43 и 43,
    // и на равных приращениях x и y неразличимы. Ось, стоящая на месте, не проверяет по себе ничего:
    // на нулевой дельте верную формулу не отличить ни от потерянного множителя alpha, ни от
    // клампа, применённого к одной координате, ни от замороженного `prev`.
    // `STATE_CHANGE` здесь синтетический: в фазе 0 его не приходит ни разу, а ветка разбора
    // должна и существовать, и не сбивать позиции соседних записей.
    const tick1 = stream([
      [1, EventType.STATE_CHANGE, FIRST, 0, CreatureState.moving, CreatureState.underground],
      [1, EventType.MOVE, FIRST, 0, 609, 13872],
      [1, EventType.TOWER_SHOT, 0, FIRST, 0, 0],
      [1, EventType.HIT, FIRST, 0, 12, 0],
    ]);
    applyEvents(pb, tick1, tick1.length / EVENT_STRIDE);

    expect(pb.tick, 'тик воспроизведения — тик последней разобранной записи').toBe(1);

    const view = pb.view(FIRST);
    // Вид показан: позицию Pixi ставит и скрытому узлу, поэтому сверка координат ниже зелена и на
    // существе, которого на поле не видно.
    expect(view?.root.visible, 'существо с позицией показано на поле').toBe(true);
    // D130: кадр показывает момент между тиками N−1 и N. alpha 0 — позиция тика 0, alpha 1 —
    // позиция тика 1, между ними линейно и по КАЖДОЙ оси отдельно: 573 + 36 × alpha по x и
    // 13824 + 48 × alpha по y, поделить на 32 единицы пикселя.
    interpolate(pb, 0);
    expect(view?.root.position.x).toBe(573 / UNITS_PER_PX);
    expect(view?.root.position.y).toBe(13824 / UNITS_PER_PX);
    interpolate(pb, 0.25);
    expect(view?.root.position.x).toBeCloseTo(18.1875, 6);
    expect(view?.root.position.y).toBeCloseTo(432.375, 6);
    interpolate(pb, 0.5);
    expect(view?.root.position.x).toBeCloseTo(18.46875, 6);
    expect(view?.root.position.y).toBeCloseTo(432.75, 6);
    interpolate(pb, 1);
    expect(view?.root.position.x).toBe(609 / UNITS_PER_PX);
    expect(view?.root.position.y).toBe(13872 / UNITS_PER_PX);

    // Экстраполяции D130 не знает: кадр показывает момент МЕЖДУ тиками N−1 и N, и alpha за концами
    // отрезка прижимается к ним. Именно этот кламп держит картинку при просадке кадра (D109): без
    // него alpha > 1 вытолкнула бы существо дальше уже посчитанной симуляцией позиции (19,59375 и
    // 434,25 при alpha 1,5), а alpha < 0 отбросила бы назад. Держат кламп ОБЕ координаты: зажатый
    // на одной — это тот же рывок, только по вертикали.
    interpolate(pb, 1.5);
    expect(view?.root.position.x, 'alpha за правым концом отрезка — позиция тика N').toBe(609 / UNITS_PER_PX);
    expect(view?.root.position.y, 'и по второй оси тоже').toBe(13872 / UNITS_PER_PX);
    interpolate(pb, -0.5);
    expect(view?.root.position.x, 'alpha за левым концом отрезка — позиция тика N−1').toBe(573 / UNITS_PER_PX);
    expect(view?.root.position.y, 'и по второй оси тоже').toBe(13824 / UNITS_PER_PX);
    interpolate(pb, 1);

    // Направление — второй выход интерполяции, и наблюдаем он ровно одним числом: поворотом
    // жгутиков, которые тянутся ПРОТИВ движения (ART §4.1, T-0.5.3). Шаг (36, 48) — это 53,130°
    // вниз-вправо, отростки разворачиваются на 180° против него. Эталон градусами, как в тесте
    // T-0.5.3: перестановка осей дала бы здесь 216,870°, потерянный разворот против движения —
    // 53,130°.
    expect(appendagesDeg(view), 'жгутики развёрнуты против движения').toBeCloseTo(233.13010235, 6);

    // Тик 2: существо поворачивает — шаг (48, −36), вектор, перпендикулярный первому, и приращения
    // осей в нём меняются ролями. Один случай осей не разводит: при движении по одной оси
    // перестановка `dirX`/`dirY` красит ровно так же, как её отсутствие на втором векторе.
    const tick2 = stream([[2, EventType.MOVE, FIRST, 0, 657, 13836]]);
    applyEvents(pb, tick2, tick2.length / EVENT_STRIDE);
    // Позиция тика 1 перекатилась в `prev` по ОБЕИМ осям: при alpha 0 кадр обязан показать точку
    // ПРОШЛОГО тика. Замороженный `prev` совпадает с верным числами ровно один сегмент — а на
    // втором он оттягивал бы существо к точке спавна каждый кадр.
    interpolate(pb, 0);
    expect(view?.root.position.x, 'alpha 0 — точка тика 1, а не точка спавна').toBe(609 / UNITS_PER_PX);
    expect(view?.root.position.y, 'alpha 0 — точка тика 1, а не точка спавна').toBe(13872 / UNITS_PER_PX);
    interpolate(pb, 0.5);
    expect(view?.root.position.x).toBeCloseTo(19.78125, 6);
    expect(view?.root.position.y).toBeCloseTo(432.9375, 6);
    interpolate(pb, 1);
    expect(view?.root.position.x).toBe(657 / UNITS_PER_PX);
    expect(view?.root.position.y).toBe(13836 / UNITS_PER_PX);
    expect(appendagesDeg(view), 'повернуло — повернулись и жгутики').toBeCloseTo(143.13010235, 6);
  });

  it('тик без записи MOVE оставляет существо на месте', () => {
    const layers = layersStub();
    const pb = createPlayback({ spec: SPEC, layers, pal });

    // Два существа идут рядом разными шагами: первое (36, 48), второе (48, −36). Разные шаги нужны
    // затем же, зачем разведены оси, — одинаковые сделали бы соседей неразличимыми.
    const tick0 = stream([
      [0, EventType.WAVE_START, SPEC.wave, 0, SPEC.groups.length, SPEC.biomassBudget],
      [0, EventType.SPAWN, FIRST, 0, 0, 0],
      [0, EventType.SPAWN, SECOND, 0, 1, 0],
      [0, EventType.MOVE, FIRST, 0, 573, 13824],
      [0, EventType.MOVE, SECOND, 0, 573, 12800],
    ]);
    applyEvents(pb, tick0, tick0.length / EVENT_STRIDE);
    const tick1 = stream([
      [1, EventType.MOVE, FIRST, 0, 609, 13872],
      [1, EventType.MOVE, SECOND, 0, 621, 12764],
    ]);
    applyEvents(pb, tick1, tick1.length / EVENT_STRIDE);

    // Тик 2: первое существо ушло под землю, и записи `MOVE` на него нет вовсе. Так же выглядит
    // дремлющее существо и переполненный журнал — `pushEvent` молча отбрасывает запись.
    const tick2 = stream([[2, EventType.MOVE, SECOND, 0, 669, 12728]]);
    applyEvents(pb, tick2, tick2.length / EVENT_STRIDE);

    const still = pb.view(FIRST);
    const moving = pb.view(SECOND);
    expect(still, 'пропуск MOVE смертью не считается').toBeDefined();
    expect(still?.root.visible, 'и с поля существо не снимает').toBe(true);

    // Существо БЕЗ записи стоит: все три alpha дают одну точку — позицию его последнего `MOVE`.
    // Без переката пары prev→cur на границе тика alpha снова шла бы 0→1 по ПРЕЖНЕМУ шагу, и
    // существо каждый кадр отыгрывало бы его заново: рывок назад на границе тика и скольжение
    // вперёд. Обе координаты — потому что шаг был по обеим.
    for (const alpha of [0, 0.5, 1]) {
      interpolate(pb, alpha);
      expect(still?.root.position.x, `alpha ${alpha}`).toBe(609 / UNITS_PER_PX);
      expect(still?.root.position.y, `alpha ${alpha}`).toBe(13872 / UNITS_PER_PX);
    }

    // А соседу, чья запись пришла, перекат ничего не сломал: он идёт своим шагом тика 2. Без этой
    // пары «стоит» проходило бы и на воспроизведении, замороженном целиком.
    interpolate(pb, 0);
    expect(moving?.root.position.x).toBe(621 / UNITS_PER_PX);
    expect(moving?.root.position.y).toBe(12764 / UNITS_PER_PX);
    interpolate(pb, 0.5);
    expect(moving?.root.position.x).toBeCloseTo(20.15625, 6);
    expect(moving?.root.position.y).toBeCloseTo(398.3125, 6);
    interpolate(pb, 1);
    expect(moving?.root.position.x).toBe(669 / UNITS_PER_PX);
    expect(moving?.root.position.y).toBe(12728 / UNITS_PER_PX);
  });

  it('DEATH и LEAK снимают вид', () => {
    const layers = layersStub();
    const pb = createPlayback({ spec: SPEC, layers, pal });

    const tick0 = stream([
      [0, EventType.WAVE_START, SPEC.wave, 0, SPEC.groups.length, SPEC.biomassBudget],
      [0, EventType.SPAWN, FIRST, 0, 0, 0],
      [0, EventType.SPAWN, SECOND, 0, 0, 0],
      [0, EventType.MOVE, FIRST, 0, 573, 13824],
      [0, EventType.MOVE, SECOND, 0, 573, 12800],
    ]);
    applyEvents(pb, tick0, tick0.length / EVENT_STRIDE);

    const dying = pb.view(FIRST)?.root;
    const leaking = pb.view(SECOND)?.root;
    expect(layers.creatures.children).toHaveLength(2);
    // Порядок детей слоя `creatures` — это порядок отрисовки, и модуль обещает порядок спавна: кто
    // раньше вышел, тот ниже. Сверяются ССЫЛКИ поимённо, а не массив целиком: геном у обоих один,
    // деревья видов неразличимы, и структурное сравнение прошло бы и на перевёрнутом порядке.
    expect(layers.creatures.children[0], 'первый спавн — первый ребёнок слоя').toBe(dying);
    expect(layers.creatures.children[1], 'второй спавн — второй ребёнок слоя').toBe(leaking);

    // Тик 1: одного добила башня, второй дошёл до ядра. Отсутствие `MOVE` смертью не считается —
    // поэтому снимают вид ровно эти две записи, и проверяются они вместе.
    const tick1 = stream([
      [1, EventType.DEATH, FIRST, 0, 0, 0],
      [1, EventType.LEAK, SECOND, 0, 40, 960],
    ]);
    applyEvents(pb, tick1, tick1.length / EVENT_STRIDE);

    expect(pb.view(FIRST), 'убитое существо снято с воспроизведения').toBeUndefined();
    expect(pb.view(SECOND), 'утёкшее существо снято с воспроизведения').toBeUndefined();
    // Снят и корень вида: забытая запись в таблице оставляет существо на поле навсегда, а забытый
    // `removeFromParent` — его спрайт, и второе не видно по `view()` вовсе.
    expect(layers.creatures.children).toHaveLength(0);
    expect(dying?.parent).toBeNull();
    expect(leaking?.parent).toBeNull();

    // Кадр после снятия не должен ни падать, ни воскрешать снятых.
    interpolate(pb, 0.5);
    expect(layers.creatures.children).toHaveLength(0);

    // Записи про уже снятое существо — рабочий случай, а не расхождение потока со спекой: так
    // выглядит срез, поданный после разобранного `DEATH`. Бросок здесь уронил бы в лок-степе
    // (T-0.5.5) весь кадр, а тихое заведение вида вернуло бы мёртвого на поле.
    const tick2 = stream([
      [2, EventType.MOVE, FIRST, 0, 1597, 13824],
      [2, EventType.STATE_CHANGE, SECOND, 0, CreatureState.moving, CreatureState.underground],
    ]);
    expect(() => applyEvents(pb, tick2, tick2.length / EVENT_STRIDE)).not.toThrow();
    expect(pb.view(FIRST), 'запись MOVE снятое существо не воскрешает').toBeUndefined();
    expect(pb.view(SECOND), 'и STATE_CHANGE тоже').toBeUndefined();
    expect(layers.creatures.children, 'поле осталось пустым').toHaveLength(0);
  });

  it('count считается записями по шесть Int32, а не словами', () => {
    const layers = layersStub();
    const pb = createPlayback({ spec: SPEC, layers, pal });

    // Буфер ЗАВЕДОМО длиннее среза: пять записей в нём, значимы первые три. Так он и придёт на
    // T-0.6.1 — двойной буфер выделяется под ёмкость волны, а значимы первые `eventCount × 6` слов,
    // и разбор хвоста воскресил бы существ прошлого тика.
    const buffer = stream([
      [0, EventType.WAVE_START, SPEC.wave, 0, SPEC.groups.length, SPEC.biomassBudget],
      [0, EventType.SPAWN, FIRST, 0, 0, 0],
      [0, EventType.MOVE, FIRST, 0, 573, 13824],
      [1, EventType.MOVE, FIRST, 0, 1597, 13824],
      [1, EventType.DEATH, FIRST, 0, 0, 0],
    ]);
    applyEvents(pb, buffer, 3);

    expect(pb.tick, 'тик третьей записи, а не пятой').toBe(0);
    const view = pb.view(FIRST);
    expect(view, 'хвост буфера с DEATH не разобран — существо живо').toBeDefined();
    expect(layers.creatures.children).toHaveLength(1);
    interpolate(pb, 1);
    expect(view?.root.position.x, 'позиция третьей записи, а не четвёртой').toBe(573 / UNITS_PER_PX);

    // Та же ошибка на единицу с другой стороны: три записи — это 18 СЛОВ, и `count` в словах
    // потребовал бы 108 слов буфера против тридцати. Разбор обязан остановиться на границе: за
    // `events.length` типизированный массив отдаёт `undefined`, тик воспроизведения молча стал бы
    // нечислом, а хвост разобрался бы как мусорные записи.
    const fresh = createPlayback({ spec: SPEC, layers: layersStub(), pal });
    expect(() => applyEvents(fresh, buffer, 3 * EVENT_STRIDE)).toThrow(/записями/);
    expect(fresh.tick, 'ни одна запись не разобрана: срез применяется целиком или никак').toBe(0);
    expect(fresh.view(FIRST)).toBeUndefined();
  });

  it('SPAWN берёт геном группы из поля a', () => {
    const layers = layersStub();
    const pb = createPlayback({ spec: SPEC, layers, pal });

    // Поля записи разведены числами, и это не украшение: на записи `[0, SPAWN, id, 0, 0, 0]`
    // `objectId`, `a` и `b` равны нулю, и чтение любого из трёх даёт группу 0. Здесь `objectId` 99
    // и `b` 77 не равны ни одному индексу групп спеки — чужое поле краснеет, а не совпадает
    // случайно.
    const tick0 = stream([
      [0, EventType.SPAWN, FIRST, 0, 0, 0],
      [0, EventType.SPAWN, SECOND, 99, 1, 77],
    ]);
    applyEvents(pb, tick0, tick0.length / EVENT_STRIDE);

    expect(GROUP_KEYS[0], 'предпосылка теста: у групп разная внешность').not.toBe(GROUP_KEYS[1]);
    expect(pb.view(FIRST)?.key, 'группа 0 — свой геном').toBe(GROUP_KEYS[0]);
    expect(pb.view(SECOND)?.key, 'группа 1 — свой геном, а не нулевой').toBe(GROUP_KEYS[1]);

    // Ни одной записи `MOVE` в этом потоке нет, то есть позиции у существ не существует, и кадр её
    // не выдумывает: вид скрыт и `tick` ему не приходит вовсе. Без этой пары существо получало бы
    // кадры с (0, 0) и нулевым направлением, то есть стояло бы в левом верхнем углу поля.
    const waiting = pb.view(FIRST) as PathogenView;
    const frames = vi.spyOn(waiting, 'tick');
    interpolate(pb, 0.5);
    expect(frames, 'вид без единой записи MOVE кадров не получает').not.toHaveBeenCalled();
    expect(waiting.root.visible, 'и остаётся скрытым').toBe(false);

    // Индекс группы, которого в спеке нет: расхождение потока и спеки обязано падать, а не
    // прятаться — молча пропущенный спавн даёт невидимое существо, доносящее урон до ядра.
    const fresh = createPlayback({ spec: SPEC, layers: layersStub(), pal });
    const unknownGroup = stream([[0, EventType.SPAWN, FIRST, 0, SPEC.groups.length, 0]]);
    expect(() => applyEvents(fresh, unknownGroup, 1)).toThrow(/групп/);
    expect(fresh.view(FIRST), 'вид по несуществующей группе не заведён').toBeUndefined();
  });

  it('начальный код состояния ставит представление, STATE_CHANGE берёт новый код из поля b', () => {
    const layers = layersStub();
    const pb = createPlayback({ spec: SPEC, layers, pal });

    const tick0 = stream([
      [0, EventType.WAVE_START, SPEC.wave, 0, SPEC.groups.length, SPEC.biomassBudget],
      [0, EventType.SPAWN, FIRST, 0, 0, 0],
      [0, EventType.MOVE, FIRST, 0, 573, 13824],
    ]);
    applyEvents(pb, tick0, tick0.length / EVENT_STRIDE);

    const state = watch(pb.view(FIRST));
    interpolate(pb, 1);
    // Начальный код ставит ПРЕДСТАВЛЕНИЕ, а не поток (контракт T-0.5.3): на спавне ядро пишет
    // колонку состояния напрямую и эмитит только `SPAWN`. §7.4 даёт `[*] → moving` при нулевой
    // `latency`, а она заперта §7.7 — значит на первом кадре существо всегда `moving`, и никогда
    // не `dormant`, который означает существо под землёй.
    expect(state().state, 'существо на спавне — moving').toBe(CreatureState.moving);
    // Возраст — единственный канал времени жизни существа (ART §4.1 меряет им связи группы первую
    // секунду после спавна), и наружу он не выходит: читается там же, где его читает кадр.
    expect(state().ageTicks, 'на тике спавна возраст ноль').toBe(0);

    // Объект состояния ОДИН на существо и переписывается на месте: новый объект на каждое из
    // пятисот существ шестьдесят раз в секунду — мусор в бюджете кадра §17.8. Подмена копией не
    // меняет ни одного числа, поэтому проверяется ссылочное равенство, а не значения.
    const frame = state();
    interpolate(pb, 0.5);
    expect(state(), 'кадр за кадром вид получает тот же объект состояния').toBe(frame);

    // Синтетический `STATE_CHANGE`: в фазе 0 его не приходит ни разу. Коды в записи РАЗНЫЕ —
    // §17.5 кладёт в `a` прежнее состояние, в `b` новое, и одинаковые коды подмену полей скрыли бы.
    const tick1 = stream([
      [1, EventType.STATE_CHANGE, FIRST, 0, CreatureState.moving, CreatureState.underground],
      [1, EventType.MOVE, FIRST, 0, 634, 13824],
    ]);
    applyEvents(pb, tick1, tick1.length / EVENT_STRIDE);
    interpolate(pb, 1);

    expect(state().state, 'применился новый код из поля b, а не прежний из a').toBe(CreatureState.underground);
    expect(state().ageTicks, 'тик спустя после спавна — возраст один тик').toBe(1);

    // Спавн на НЕнулевом тике: возраст считается от тика записи `SPAWN`, а не от начала волны.
    // Перевёрнутый знак разницы дал бы здесь 13, а `spawnTick`, подменённый нулём, — 8.
    const spawn5 = stream([[5, EventType.SPAWN, SECOND, 0, 1, 0]]);
    applyEvents(pb, spawn5, spawn5.length / EVENT_STRIDE);
    const late = watch(pb.view(SECOND));
    const move8 = stream([[8, EventType.MOVE, SECOND, 0, 573, 12800]]);
    applyEvents(pb, move8, move8.length / EVENT_STRIDE);
    interpolate(pb, 1);
    expect(late().ageTicks, 'три тика с записи SPAWN, а не восемь с начала волны').toBe(3);
  });

  it('WAVE_START снимает с поля существ прошлой волны', () => {
    const layers = layersStub();
    const pb = createPlayback({ spec: SPEC, layers, pal });

    const wave1 = stream([
      [0, EventType.WAVE_START, SPEC.wave, 0, SPEC.groups.length, SPEC.biomassBudget],
      [0, EventType.SPAWN, FIRST, 0, 0, 0],
      [0, EventType.SPAWN, SECOND, 0, 1, 0],
      [0, EventType.MOVE, FIRST, 0, 573, 13824],
      [0, EventType.MOVE, SECOND, 0, 573, 12800],
    ]);
    applyEvents(pb, wave1, wave1.length / EVENT_STRIDE);
    expect(layers.creatures.children).toHaveLength(2);

    // Конец волны не снимает никого: в ветке `WAVE_END` нет ни одной строки про поле, и дожившие
    // существа стоят до начала следующей волны. Поля записи — §17.5: утечка в промилле и первые
    // 8 hex `hashWaveEnd`.
    const end = stream([[1, EventType.WAVE_END, SPEC.wave, 0, 120, 439041101]]);
    applyEvents(pb, end, end.length / EVENT_STRIDE);
    expect(layers.creatures.children, 'WAVE_END поле не чистит').toHaveLength(2);
    expect(pb.view(FIRST), 'доживший до конца волны остаётся на поле').toBeDefined();

    // А следующая волна начинается с пустого поля: без этого чужие существа копятся волна за
    // волной — и на поле, и в таблице живых.
    const wave2 = stream([[0, EventType.WAVE_START, SPEC.wave + 1, 0, SPEC.groups.length, SPEC.biomassBudget]]);
    applyEvents(pb, wave2, wave2.length / EVENT_STRIDE);

    expect(layers.creatures.children, 'WAVE_START снял всех с поля').toHaveLength(0);
    expect(pb.view(FIRST), 'и из таблицы живых тоже').toBeUndefined();
    expect(pb.view(SECOND)).toBeUndefined();
  });
});
