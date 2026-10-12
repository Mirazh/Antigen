/**
 * T-0.5.5 · лок-степ волны в главном потоке: кто зовёт `stepWave` и чем кончается волна.
 *
 * Что здесь проверяется и почему именно так.
 *
 * 1. **D109 — просадка кадра не догоняется.** Долг длинного кадра отбрасывается целиком, поэтому
 *    длинный `dtMs` даёт ровно один тик. Проверяется это дважды: сразу (два длинных кадра — два
 *    тика, а не сорок) и на всей волне (длина волны от длины кадра не зависит вовсе). Наивный
 *    `while (acc >= MS_PER_TICK)` первую проверку валит, а вторую проходит — поэтому одной второй
 *    мало. Дробный остаток РОВНОГО кадра при этом переносится: иначе волна шла бы медленнее
 *    реального времени на любой частоте, где 50 мс не делятся на кадр.
 * 2. **D129 и D251 — раннер и представление дают один хэш и ПОБАЙТОВО один поток `events`.**
 *    Равенство хэшей ловит расхождение состояния, равенство потоков — расхождение журнала, и
 *    именно второе разъезжалось бы молча, пока конец волны писали два разных слоя. Сверка «кадр в
 *    кадр» в браузере (T-0.5.8) стоит на этом равенстве, но ловить его там дороже.
 * 3. **Условие §8.17 дословно.** Волна, дошедшая до конца, дальше не шагает ни на один тик, и
 *    повторный `finish()` не дописывает в журнал вторую запись `WAVE_END`.
 *
 * Волна берётся НАСТОЯЩАЯ — `wildTypeWave` на бюджете `biomass(tuning, 1)` против `protoLayout`, —
 * а не собранный руками поток, как у T-0.5.4: там проверялся разбор записей, здесь — совпадение с
 * раннером, и синтетика сравнивала бы модуль сам с собой. Числа игры (бюджет волны, потолок тиков,
 * состав) в тест не выписаны: они приходят из `packages/content` через те же публичные функции
 * ядра, которыми их берёт игра.
 *
 * `Application` тест не поднимает: под jsdom он падает на `CanvasRenderer` (те же «Грабли», что у
 * T-0.5.1, T-0.5.3 и T-0.5.4), поэтому слои — стуб из контейнеров, а `Playback` настоящий.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import paletteJson from '@antigen/content/data/palette.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import type { BiomeJson, GeneJson, RawContentFiles, TowerJson, TuningJson, WaveSpec } from '@antigen/core';
import {
  EVENT_STRIDE,
  EventType,
  MS_PER_TICK,
  biomass,
  loadContent,
  protoLayout,
  seedStream,
  simulateWave,
  wildTypeWave,
} from '@antigen/core';
import { Container } from 'pixi.js';
import { describe, expect, it } from 'vitest';

import type { RenderApp } from '../src/render/app';
import { loadPalette } from '../src/render/palette';
import type { Playback } from '../src/render/playback';
import { createPlayback } from '../src/render/playback';
import type { WaveLoop } from '../src/state/wave-loop';
import { createWaveLoop, runWaveToEnd } from '../src/state/wave-loop';
import type { CoreClient } from '../src/worker/client';
import { createClient } from '../src/worker/client';
import { attachDispatcher } from '../src/worker/dispatch';

const raw: RawContentFiles = {
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
};
const content = loadContent(raw);
const pal = loadPalette(paletteJson);

/** Биом прототипа (C2): единственный биом фазы 0. */
const biome = content.biomes['biome:bloodstream'];

/** Сид забега из примера реплея C13 (0x12345678) — тот же, что в тестах ядра. */
const SEED = 305419896;

/**
 * Волна 1 дикого типа на своём бюджете `B(1)` (§7.7, §11.4) — состав считают функции ядра, а не
 * этот файл: бюджет волны и стоимость дикого типа живут в `packages/content` (§18.5).
 */
const SPEC: WaveSpec = wildTypeWave(content, biome, biomass(content.tuning, 1), seedStream(SEED));

/** Кадр просадки: секунда на кадр — двадцатикратный долг по тикам (D109). */
const LONG_FRAME_MS = 1000;

/**
 * Кадр РОВНО в шаг тика, числом: 50 мс (§17.2), номинальный случай лок-степа и единственная точка,
 * где `acc >= MS_PER_TICK` отличается от `acc > MS_PER_TICK`.
 *
 * Число выписано, а не взято из `MS_PER_TICK`: кадр, построенный из той же константы, которой цикл
 * меряет накопитель, измеряет её самой собой и остаётся зелёным при любом её значении. Что сама
 * константа равна пятидесяти, проверяет ядро (`packages/core/test/time.test.ts`).
 */
const TICK_FRAME_MS = 50;

/** Половина тика: кадр между тиками, `alpha` = 0,5 (D130). */
const HALF_TICK_MS = 25;

/**
 * Кадр настоящего дисплея: 16 мс — это 60 Гц, на которых игра и идёт, и он ВТРОЕ короче шага тика.
 *
 * Число выписано, а не посчитано из `MS_PER_TICK`: кадр дисплея с шагом симуляции не связан ничем,
 * и в этом вся суть двух частот.
 */
const DISPLAY_FRAME_MS = 16;

/**
 * Кадров по 16 мс на два тика: первый тик на четвёртом кадре (64 ≥ 50, §17.2), второй — на седьмом,
 * потому что остаток 14 мс переносится. Восемь кадров — ровно два тика, и ни одним больше.
 */
const DISPLAY_FRAMES = 8;

/** Тиков, которые обязаны набраться из `DISPLAY_FRAMES` кадров по 16 мс. */
const DISPLAY_TICKS = 2;

/** Кадров по 16 мс до первого тика: 16 + 16 + 16 = 48 < 50, шага ещё нет. */
const DISPLAY_FRAMES_BEFORE_FIRST_TICK = 3;

/** Сколько id перебрать в поисках живого существа: слоты волны нумеруются с нуля. */
const SCAN_IDS = 64;

/** Кадров на разогрев: за это время первая группа успевает выйти и получить позицию. */
const WARMUP_FRAMES = 200;

/** Вывод поздней группы волны по потолку: за 100 тиков до него, чтобы её существа дожили. */
const LATE_GROUP_LEAD_TICKS = 100;

/** Запас кадров сверх потолка: цикл ограничен, потому что волна по потолку иначе зависала бы. */
const FRAME_MARGIN = 10;

/** Ширина 64-lite (§17.4, D107): 16 hex нижнего регистра, ведущие нули значимы. */
const HASH_64_LITE = /^[0-9a-f]{16}$/;

/**
 * Слои представления для `Playback`.
 *
 * Поле `app` отсутствует физически, а не заполнено заглушкой: `Application.init()` под jsdom не
 * встаёт, и обращение к приложению обязано падать тестом, а не проходить молча.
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
 * Свежий лок-степ на своей расстановке и своём воспроизведении.
 *
 * Расстановка строится заново на каждый прогон: `Layout` изменяем (D119), и общий экземпляр связал
 * бы прогоны друг с другом.
 */
function freshLoop(): { loop: WaveLoop; pb: Playback } {
  const pb = createPlayback({ spec: SPEC, layers: layersStub(), pal });
  return { loop: createWaveLoop(connect(), protoLayout(content, biome), SPEC, SEED, pb), pb };
}

/**
 * Ядро за каналом сообщений — то, чем лок-степ стал на дне 6 (T-0.6.2): волну ведёт `CoreClient`, а
 * не прямой вызов `startWave`.
 *
 * Диспетчер поднимается в этом же потоке через `MessageChannel`: настоящего `Worker` под jsdom не
 * существует вовсе, зато протокол настоящий — те же сообщения и тот же перенос буферов журнала, на
 * котором стоит D118/D266. Клиент новый на каждую волну: пара буферов принадлежит волне.
 */
function connect(): CoreClient {
  const channel = new MessageChannel();
  attachDispatcher(channel.port2);
  const client = createClient(channel.port1);
  client.init(raw, content.contentHash);
  return client;
}

/** Прогон раннера на той же волне, той же расстановке и том же сиде — эталон сверки. */
function runner(): ReturnType<typeof simulateWave> {
  return simulateWave(content, protoLayout(content, biome), SPEC, SEED);
}

/**
 * Та же волна плюс две группы-оснастки — волна, которую закрывает ПОТОЛОК ТИКОВ биома, а не пустое
 * поле (вторая половина условия §8.17, тот же приём, что у `testWaveSpecToCap` в тестах ядра).
 *
 * 1. **Поздняя** выходит южным входом за сто тиков до потолка: её существа на потолке ещё живы,
 *    поэтому `survived` больше нуля, а не ноль.
 * 2. **Держатель** с `delayTicks`, равным потолку, не выпускает никого: его тик не наступает,
 *    `pendingGroups` остаётся положительным, и волна обрывается ровно по `state.tick < cap`.
 *
 * Без такой волны половина условия §8.17 в лок-степе — мёртвый код: обычная волна кончается по
 * `alive === 0` задолго до потолка и не отличает цикл с потолком от цикла без него.
 */
const CAP_SPEC: WaveSpec = {
  ...SPEC,
  groups: [
    ...SPEC.groups,
    {
      ...SPEC.groups[0],
      spawnIndex: biome.spawns.length - 1,
      delayTicks: biome.waveCapTicks - LATE_GROUP_LEAD_TICKS,
    },
    { ...SPEC.groups[0], delayTicks: biome.waveCapTicks },
  ],
};

/**
 * Id первого существа, уже получившего позицию: до первой записи `MOVE` вид скрыт, и позиции у него
 * нет вовсе (T-0.5.4).
 *
 * @param pb воспроизведение, которому лок-степ подаёт журнал
 */
function firstPlaced(pb: Playback): number {
  for (let id = 0; id < SCAN_IDS; id++) {
    const view = pb.view(id);
    if (view !== undefined && view.root.visible) return id;
  }
  return -1;
}

/**
 * Позиция вида на экране — то единственное, чем интерполяция наблюдаема снаружи.
 *
 * @param pb воспроизведение
 * @param id id существа
 */
function posOf(pb: Playback, id: number): { x: number; y: number } {
  const view = pb.view(id);
  if (view === undefined) throw new Error(`существа ${id} на поле уже нет: снято DEATH или LEAK`);
  return { x: view.root.x, y: view.root.y };
}

/**
 * Насколько две позиции разошлись — сумма модулей по осям, чтобы не гадать, вдоль какой из них
 * существо пошло.
 *
 * @param a первая позиция
 * @param b вторая позиция
 */
function apart(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/**
 * Индекс первого расходящегося слова двух журналов или −1.
 *
 * Сравнение циклом, а не `toEqual` над десятью тысячами чисел: при расхождении нужен номер слова,
 * по которому читается и запись, и поле (§17.5 — шесть Int32 на запись).
 */
function firstDiff(a: Int32Array, b: Int32Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return a.length === b.length ? -1 : n;
}

describe('T-0.5.5 · лок-степ волны в главном потоке', () => {
  it('просадка кадра не догоняется', async () => {
    const { loop, pb } = freshLoop();

    expect(loop.tick, 'до первого кадра волна не исполнила ни одного тика').toBe(0);
    expect(loop.done, 'волна из двенадцати существ на первом кадре не кончена').toBe(false);

    // Кадр короче тика симуляцию не двигает вовсе: накопитель копится, шага нет.
    await loop.advance(MS_PER_TICK - 1);
    expect(loop.tick).toBe(0);

    // Секунда на кадр — долг в двадцать тиков. D109: догонять нечего, шаг ровно один.
    await loop.advance(LONG_FRAME_MS);
    expect(loop.tick, 'длинный кадр даёт ровно один тик').toBe(1);
    await loop.advance(LONG_FRAME_MS);
    expect(loop.tick, 'второй длинный кадр — ещё один тик, а не остаток первого').toBe(2);

    // Сам накопитель, а не его след в числе тиков: после длинного кадра долг ОТБРОШЕН целиком,
    // вместе с дробной частью, поэтому следующий короткий кадр тика не даёт. Перенос долга числа
    // тиков на длинных кадрах не меняет — `advance` всё равно шагает не больше раза, — и ловится
    // только отсюда.
    await loop.advance(TICK_FRAME_MS - 1);
    expect(loop.tick, 'долг длинного кадра не перенесён в следующий').toBe(2);

    // Журнал дошёл до воспроизведения: `Playback.tick` — номер тика последней РАЗОБРАННОЙ записи, а
    // записи тика несут его номер до инкремента (D189: первый исполненный тик нулевой, `state.tick`
    // растёт в самом конце тика). Поэтому после N исполненных тиков разобран тик N−1 — единица
    // разницы здесь от нумерации D189, а не от правила интерполяции D130, которое проверяется
    // позицией вида отдельным случаем.
    expect(pb.tick, 'воспроизведение получило журнал каждого тика').toBe(loop.tick - 1);

    // Число тиков волны от длины кадра не зависит: остаток накопителя отброшен, а не отложен.
    while (!loop.done) await loop.advance(LONG_FRAME_MS);
    const lagged = await loop.finish();
    const steady = await runWaveToEnd(freshLoop().loop);
    const reference = runner();

    expect(lagged.ticks, 'волна на просадке длится столько же тиков, сколько на ровных кадрах').toBe(steady.ticks);
    expect(lagged.ticks, 'та же длина, что у раннера').toBe(reference.ticks);
    expect(lagged.hashWaveEnd, 'и тот же хэш конца волны').toBe(reference.hash);
    // Волна не выродилась в ноль тиков: сравнение длин зелено и на двух пустых прогонах.
    expect(lagged.ticks).toBeGreaterThan(1);
  });

  it('скорость ×3 — три тика одним шагом, шаг один за кадр и долг не переносится (D288, D267, D109)', async () => {
    // ×3 — пачка из трёх тиков на шаг: та же частота шагов, что у ×1, поэтому скорость честная на
    // любой частоте кадров.
    const fast = freshLoop().loop;
    await fast.advance(TICK_FRAME_MS, 3);
    expect(fast.tick, '×3: шаг — три тика').toBe(3);
    await fast.advance(TICK_FRAME_MS, 2);
    expect(fast.tick, '×2: шаг — два тика').toBe(5);

    // 60 Гц с дрожью кадра: 16,66 мс — шаг на каждый третий кадр, а не на четвёртый через раз.
    const steady = freshLoop().loop;
    for (let i = 0; i < 3; i++) await steady.advance(16.66, 1);
    expect(steady.tick, '×1: три кадра 60 Гц с дрожью — один тик, а не ноль').toBe(1);

    // Длинный кадр на ×3 — всё равно один шаг, и следующий короткий кадр долга не отыгрывает.
    const lagged = freshLoop().loop;
    await lagged.advance(LONG_FRAME_MS, 3);
    expect(lagged.tick, 'длинный кадр на ×3 — один шаг').toBe(3);
    await lagged.advance(DISPLAY_FRAME_MS, 3);
    expect(lagged.tick, 'долг длинного кадра не перенесён и на ×3').toBe(3);
  });

  it('на ровных кадрах любой частоты волна идёт в реальном времени (D109 — про просадку, а не про остаток)', async () => {
    // D109 запрещает догонять ПРОПУЩЕННЫЕ тики, но не велит терять дробный остаток кадра. Цикл,
    // обнулявший накопитель после каждого шага, терял его на всякой частоте, где 50 мс не делятся
    // на длину кадра: 144 Гц шли на 90 % скорости (×3 становилось ×2,7), ровные 45 кадров/с — на
    // 75 %. Длительность забега по часам — то, что меряет плейтест (D292), поэтому проверяется
    // число шагов за десять секунд ровных кадров, с допуском в один шаг на границе окна.
    // Волна по потолку тиков: обычная кончилась бы раньше десяти секунд на ×3, и счёт упёрся бы в
    // её конец, а не в частоту кадров.
    const seconds = 10;
    const ticksPerSecond = 1000 / TICK_FRAME_MS;
    expect(seconds * ticksPerSecond * 3, 'окно короче потолка волны').toBeLessThan(biome.waveCapTicks);
    for (const hz of [30, 45, 75, 90, 144, 165]) {
      for (const speed of [1, 3]) {
        const pb = createPlayback({ spec: CAP_SPEC, layers: layersStub(), pal });
        const loop = createWaveLoop(connect(), protoLayout(content, biome), CAP_SPEC, SEED, pb);
        const frames = Math.round(seconds * hz);
        for (let frame = 0; frame < frames && !loop.done; frame++) await loop.advance(1000 / hz, speed);
        const expected = seconds * ticksPerSecond * speed;
        expect(
          Math.abs(loop.tick - expected),
          `${hz} Гц ×${speed}: ${loop.tick} тиков вместо ${expected}`,
        ).toBeLessThanOrEqual(speed);
      }
    }
  });

  it('пачка тиков интерполируется целиком: кадр посреди шага ×3 — посреди трёх тиков, а не последнего', async () => {
    const { loop, pb } = freshLoop();
    for (let i = 0; i < WARMUP_FRAMES; i++) await loop.advance(TICK_FRAME_MS);
    let id = -1;
    for (let i = 0; i < SCAN_IDS && id < 0; i++) if (pb.view(i) !== undefined) id = i;
    expect(id, 'после разогрева на поле есть существо').toBeGreaterThanOrEqual(0);
    await loop.advance(TICK_FRAME_MS, 3);
    const start = posOf(pb, id);
    await loop.advance(HALF_TICK_MS, 3);
    const mid = posOf(pb, id);
    // Второй полушаг добирает накопитель ровно до шага: остаток ноль, кадр стоит на конце пачки.
    await loop.advance(HALF_TICK_MS, 3);
    const end = posOf(pb, id);
    expect(apart(start, end), 'за шаг существо сдвинулось').toBeGreaterThan(0);
    expect(mid.x).toBeCloseTo((start.x + end.x) / 2, 6);
    expect(mid.y).toBeCloseTo((start.y + end.y) / 2, 6);
  });

  it('кадр ровно в шаг тика даёт тик', async () => {
    // Граница накопителя, и только она: 50 мс — номинальный кадр, к которому лок-степ и стремится
    // (§17.2, 20 Гц). Кадр короче тика не двигает симуляцию, кадр ровно в тик двигает. Сдвиг
    // границы на строгое «больше» проходит все остальные проверки файла: волна доигрывается до
    // конца, число тиков не меняется — симуляция просто идёт вдвое медленнее реального времени.
    const { loop } = freshLoop();

    await loop.advance(TICK_FRAME_MS - 1);
    expect(loop.tick, 'кадр короче шага тика симуляцию не двигает').toBe(0);

    const fresh = freshLoop().loop;
    await fresh.advance(TICK_FRAME_MS);
    expect(fresh.tick, 'кадр ровно в шаг тика исполняет один тик').toBe(1);
    await fresh.advance(TICK_FRAME_MS);
    expect(fresh.tick, 'и следующий такой же — ещё один').toBe(2);
  });

  it('кадры короче тика складываются в тик', async () => {
    // Вторая половина лок-степа, без которой первая бессмысленна: накопитель обязан КОПИТЬ. Все
    // остальные проверки файла подают либо кадр ровно в шаг тика, либо короткий кадр, за которым
    // идёт длинный, — и на такой подаче `acc = dtMs` вместо `acc += dtMs` неотличим от исправного
    // цикла. Между тем при замещении симуляция на 60 Гц не исполнит НИ ОДНОГО тика: 16 мс меньше
    // шага, следующий кадр начинает счёт заново, и картинка стоит намертво при зелёном наборе.
    const { loop } = freshLoop();

    for (let frame = 0; frame < DISPLAY_FRAMES_BEFORE_FIRST_TICK; frame++) await loop.advance(DISPLAY_FRAME_MS);
    expect(loop.tick, 'три кадра по 16 мс — 48 мс, шага тика ещё нет').toBe(0);

    await loop.advance(DISPLAY_FRAME_MS);
    expect(loop.tick, 'четвёртый кадр добрал накопитель до шага: пошёл первый тик').toBe(1);

    for (let frame = DISPLAY_FRAMES_BEFORE_FIRST_TICK + 1; frame < DISPLAY_FRAMES; frame++) {
      await loop.advance(DISPLAY_FRAME_MS);
    }
    expect(loop.tick, 'восемь кадров по 16 мс — ровно два тика').toBe(DISPLAY_TICKS);

    // Пара полутиковых кадров — тот же счёт в самой короткой форме: 25 + 25 = 50, ровно шаг.
    const halves = freshLoop().loop;
    await halves.advance(HALF_TICK_MS);
    expect(halves.tick, 'полтика — не тик').toBe(0);
    await halves.advance(HALF_TICK_MS);
    expect(halves.tick, 'два полутиковых кадра складываются в один тик').toBe(1);
  });

  it('между тиками картинка идёт от позиции тика N−1 к позиции тика N', async () => {
    // D130 живёт кадрами МЕЖДУ тиками: интерполяция, вызванная только на тиковых кадрах, и
    // интерполяция с перевёрнутым `alpha` одинаково оставляют волну с тем же хэшем, тем же потоком
    // `events` и тем же числом тиков — расходится только картинка. Поэтому проверка наблюдаемая:
    // позиция вида на экране, а не число внутри цикла.
    const { loop, pb } = freshLoop();

    let id = -1;
    for (let frame = 0; frame < WARMUP_FRAMES && id < 0; frame++) {
      await loop.advance(TICK_FRAME_MS);
      id = firstPlaced(pb);
    }
    expect(id, 'существо вышло и получило позицию').toBeGreaterThanOrEqual(0);

    // Кадр, исполнивший тик ровно на шаге, оставляет накопитель пустым: `alpha` равна нулю, то есть
    // показана позиция тика N−1. Два полутиковых кадра спустя пара перекатилась на тик вперёд, и
    // остаток снова ноль — это позиция тика N. Между ними лежит ровно половина отрезка.
    await loop.advance(TICK_FRAME_MS);
    const atTick = posOf(pb, id);
    await loop.advance(HALF_TICK_MS);
    const mid = posOf(pb, id);
    await loop.advance(HALF_TICK_MS);
    const next = posOf(pb, id);

    expect(apart(atTick, next), 'за тик существо сдвинулось: интерполировать есть что').toBeGreaterThan(0);
    expect(mid.x).toBeCloseTo((atTick.x + next.x) / 2, 6);
    expect(mid.y).toBeCloseTo((atTick.y + next.y) / 2, 6);
    expect(apart(mid, atTick), 'кадр между тиками не стоит в позиции тика N−1').toBeGreaterThan(0);
    expect(apart(mid, next), 'и не прыгает в позицию тика N').toBeGreaterThan(0);

    // Вторая половина D109 — та, которая про картинку. Долг длинного кадра отброшен целиком, поэтому
    // следующий полутиковый кадр снова даёт половину отрезка. Перенос долга гасил бы его никогда:
    // `alpha` упиралась бы в единицу до конца волны, и движение между тиками умерло бы, не тронув ни
    // одного числа.
    await loop.advance(LONG_FRAME_MS);
    const afterDrop = posOf(pb, id);
    await loop.advance(HALF_TICK_MS);
    const midAfterDrop = posOf(pb, id);
    await loop.advance(HALF_TICK_MS);
    const nextAfterDrop = posOf(pb, id);

    expect(apart(afterDrop, nextAfterDrop), 'существо живо и идёт дальше').toBeGreaterThan(0);
    expect(midAfterDrop.x).toBeCloseTo((afterDrop.x + nextAfterDrop.x) / 2, 6);
    expect(midAfterDrop.y).toBeCloseTo((afterDrop.y + nextAfterDrop.y) / 2, 6);
  });

  it('волна по потолку тиков кончается там же, где у раннера', async () => {
    const pb = createPlayback({ spec: CAP_SPEC, layers: layersStub(), pal });
    const loop = createWaveLoop(connect(), protoLayout(content, biome), CAP_SPEC, SEED, pb);

    // Кадры считаются с запасом, а не `runWaveToEnd`: потолок — единственное, что закрывает эту
    // волну, и цикл без собственной границы при потерянной половине условия §8.17 не упал бы, а
    // завис. Ограниченный цикл на том же дефекте падает строкой ниже, и сразу видно чем.
    for (let frame = 0; frame < biome.waveCapTicks + FRAME_MARGIN && !loop.done; frame++) {
      await loop.advance(TICK_FRAME_MS);
    }
    expect(loop.done, 'условие §8.17 закрылось потолком тиков биома').toBe(true);

    const outcome = await loop.finish();
    const reference = simulateWave(content, protoLayout(content, biome), CAP_SPEC, SEED);

    expect(outcome.ticks, 'волна кончилась ровно на потолке').toBe(biome.waveCapTicks);
    expect(reference.ticks, 'и раннер на той же волне тоже').toBe(biome.waveCapTicks);
    // Волна доиграна с живыми на поле: иначе потолок закрывал бы уже пустое поле и «выжившие»
    // §8.17 не проверялись бы ничем.
    expect(reference.survived).toBeGreaterThan(0);

    expect(outcome.hashWaveEnd).toBe(reference.hash);
    expect(outcome.events.length, 'журналы одной длины').toBe(reference.events.length);
    expect(firstDiff(outcome.events, reference.events), 'первое расходящееся слово журнала').toBe(-1);
  });

  it('срез тика доходит до Playback целиком: население поля сходится с журналом', async () => {
    // Побайтовая сверка потока `events` идёт с `WaveOutcome`, то есть с тем, что отдало ЯДРО, и
    // зелена даже тогда, когда до `Playback` дошла лишь часть каждого среза: журнал совпадает,
    // картинка — нет. Промах на одну запись при этом невидим вдвойне, потому что `DEATH` и `LEAK`
    // пишутся шагами 4 и 5, то есть последними записями тика, — потерянная последняя запись
    // оставляет на поле существо, которого в симуляции уже нет, и оно там остаётся навсегда.
    //
    // Проверка не зависит ни от порядка записей внутри тика, ни от их числа: население поля после
    // волны сверяется с журналом в обе стороны. Волна берётся по потолку тиков — только у неё есть
    // и снятые с поля, и дожившие до конца.
    const pb = createPlayback({ spec: CAP_SPEC, layers: layersStub(), pal });
    const loop = createWaveLoop(connect(), protoLayout(content, biome), CAP_SPEC, SEED, pb);
    for (let frame = 0; frame < biome.waveCapTicks + FRAME_MARGIN && !loop.done; frame++) {
      await loop.advance(TICK_FRAME_MS);
    }
    const outcome = await loop.finish();

    const spawned: number[] = [];
    const gone = new Set<number>();
    for (let at = 0; at < outcome.events.length; at += EVENT_STRIDE) {
      const id = outcome.events[at + 2];
      const type = outcome.events[at + 1];
      if (type === EventType.SPAWN) spawned.push(id);
      // §17.5: снимают существо с поля ровно две записи, и обе несут его id первым полем.
      if (type === EventType.DEATH || type === EventType.LEAK) gone.add(id);
    }
    const survivors = spawned.filter((id) => !gone.has(id));

    // Журнал сошёлся со счётчиками итога: иначе сверка ниже сравнивала бы поле с недосчитанным
    // журналом (переполнение буфера событий выглядело бы ровно так).
    const reference = simulateWave(content, protoLayout(content, biome), CAP_SPEC, SEED);
    expect(gone.size, 'записями DEATH и LEAK снято столько же, сколько убито и утекло').toBe(
      reference.killed + reference.leaked,
    );
    expect(survivors.length, 'и дожило столько же, сколько насчитал раннер').toBe(reference.survived);
    // Обе стороны сверки непусты: на волне без смертей и на волне без выживших она зелена вхолостую.
    expect(gone.size).toBeGreaterThan(0);
    expect(survivors.length).toBeGreaterThan(0);

    for (const id of gone) {
      expect(pb.view(id), `существо ${id} снято записью DEATH или LEAK, а вид остался на поле`).toBeUndefined();
    }
    for (const id of survivors) {
      expect(pb.view(id), `существо ${id} дожило до конца волны, а вида на поле нет`).toBeDefined();
    }
  });

  it('лок-степ и раннер дают один хэш и побайтово один поток events', async () => {
    const outcome = await runWaveToEnd(freshLoop().loop);
    const reference = runner();

    expect(outcome.hashWaveEnd).toMatch(HASH_64_LITE);
    expect(outcome.hashWaveEnd, 'хэш конца волны совпадает с раннером (D129)').toBe(reference.hash);
    expect(outcome.ticks).toBe(reference.ticks);
    // Побайтовое равенство журнала — вторая половина D129, и именно она разъезжалась бы молча,
    // пока `WAVE_END` писали два разных слоя (D251).
    expect(outcome.events.length, 'журналы одной длины').toBe(reference.events.length);
    expect(firstDiff(outcome.events, reference.events), 'первое расходящееся слово журнала').toBe(-1);

    // Журнал не пуст и кончается `WAVE_END`: сравнение двух пустых буферов зелено само по себе.
    expect(outcome.events.length).toBeGreaterThan(EVENT_STRIDE);
    const at = outcome.events.length - EVENT_STRIDE;
    expect(outcome.events[at + 1]).toBe(EventType.WAVE_END);
    expect(outcome.events[at]).toBe(outcome.ticks);
    // Поле `b` записи — первые 8 hex строки 64-lite (решение T-0.2.3): полную строку представление
    // берёт из `WaveOutcome`, а не собирает из события.
    expect(outcome.events[at + 5]).toBe(parseInt(outcome.hashWaveEnd.slice(0, 8), 16) | 0);
  });

  it('дошедшая до конца волна дальше не шагает и второй WAVE_END не пишет', async () => {
    const { loop } = freshLoop();
    const outcome = await runWaveToEnd(loop);

    expect(loop.done, 'условие §8.17 закрылось').toBe(true);
    expect(loop.tick).toBe(outcome.ticks);

    // Кадры после конца волны продолжают идти (пауза и автомат забега — T-0.6.4), и ни один из них
    // не имеет права ни исполнить лишний тик, ни тронуть уже отданный наружу журнал.
    const journal = Int32Array.from(outcome.events);
    await loop.advance(LONG_FRAME_MS);
    await loop.advance(LONG_FRAME_MS);
    expect(loop.tick).toBe(outcome.ticks);
    expect(firstDiff(outcome.events, journal), 'кадры после finish() журнал не переписывают').toBe(-1);

    // Журнал итога — самостоятельный буфер, а не окно в ёмкость волны: `WaveLoop` держит и
    // состояние волны, и уже отданный `WaveOutcome`, поэтому вид переписывался бы под ногами у
    // владельца, а на дне 6 `transfer` (T-0.6.1, `eventsReturn`) отсоединил бы вместе с журналом
    // всю ёмкость состояния.
    expect(outcome.events.byteOffset, 'журнал начинается с начала своего буфера').toBe(0);
    expect(outcome.events.buffer.byteLength, 'и занимает его целиком — это копия, а не вид').toBe(
      outcome.events.byteLength,
    );

    // Повторный `finish()` не считает ничего заново: вторая запись `WAVE_END` сломала бы побайтовое
    // равенство потока (D129) у любого, кто спросил итог дважды.
    const again = await loop.finish();
    expect(again.events.length).toBe(outcome.events.length);
    expect(again.hashWaveEnd).toBe(outcome.hashWaveEnd);
    expect(again.ticks).toBe(outcome.ticks);
  });
});
