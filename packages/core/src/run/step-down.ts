/**
 * Правило D132 «помощь отчаявшимся» в редакции D335 (GDD §8.18, §12.3; канон C9, D132, D197, D330,
 * D335).
 *
 * Две волны подряд с утечкой выше 60 % понижают бюджет мутаций на одну ступень до конца забега.
 * D335 определил то, что D132 оставлял открытым:
 *
 * 1. **«Ступень»** — только число генов и амплитуда мутаций. Они берутся из строки таблицы §12.3 на
 *    одну позицию ниже сложности запуска (`pandemic` → `outbreak` → `carrier`); число ниш, запертые
 *    гены, множитель биомассы и цель утечки остаются от сложности запуска. Ниши не трогаются
 *    потому, что код не умеет менять их число посреди забега.
 * 2. **Волна 1 в счёте не участвует**: считаются волны со 2-й, раньше всего ступень наступает
 *    после 3-й волны.
 * 3. **Правило срабатывает не более одного раза за забег**: после понижения счётчик не ведётся, и
 *    у забега `pandemic` бюджета `carrier` быть не может.
 * 4. На `carrier` — нижней строке — правило ничего не меняет: бюджет остаётся бюджетом `carrier`,
 *    счётчик серии продолжает считать, флаг «ступень понижена» остаётся снятым (D330).
 *
 * **Одна функция на троих.** Правило зовут автомат забега (`apps/game/src/state/run.ts`), раннер
 * ботов (`packages/sim-cli/src/bots/index.ts`) и, с дня 10, проверка реплея: ступень в файл
 * реплея не пишется, а выводится из утечек уже проверенных волн (§17.6) — тем же вызовом. Вторая
 * копия правила в любом из трёх мест разошлась бы с остальными молча и мерила бы не ту игру.
 *
 * Состояние правила — часть состояния забега (прецедент D126): `StepDownState` лежит в модели
 * автомата рядом с популяцией и диверсификацией и восстанавливается прогоном с волны 1.
 *
 * **Чисел игры здесь нет** (§18.5): порог и число волн — `run.stepDownLeakPermille` и
 * `run.stepDownWaves`. Единица ниже — номер первой волны, то есть определение пункта 2, а не
 * настройка.
 */

import type { BiomeData } from '../content/biome';
import type { ContentIndex, DifficultyId, Tuning } from '../content/index';
import { DIFFICULTY_IDS } from '../content/index';
import type { MutationBudget } from '../evolve/population';

import { runBudget } from './inputs';

/** Первая волна забега (C2): она не участвует в счёте правила (D335, пункт 2). */
const FIRST_WAVE = 1;

/** Нет ни серии, ни ступени. */
const NONE = 0;

/**
 * Состояние правила D132 на конец завершённой волны.
 *
 * Два целых, а не флаг и счётчик: волна, на которой наступила ступень, нужна отчёту бота и странице
 * сложности («ступень сработала на волне N»), а флаг «понижена» из неё выводится сравнением с нулём.
 */
export interface StepDownState {
  /**
   * Плохих волн подряд, считая со 2-й; 0 — серии нет. После ступени не меняется (D335, пункт 3).
   * На `carrier` продолжает расти, не приводя к ступени (D330).
   */
  readonly badWaves: number;
  /** Номер волны, чей отчёт завершил серию и понизил ступень; 0 — не понижена. */
  readonly steppedAfterWave: number;
}

/** Состояние на открытии забега: серии нет, ступень не понижена. */
export function initialStepDown(): StepDownState {
  return { badWaves: NONE, steppedAfterWave: NONE };
}

/**
 * Сложность на одну позицию ниже в таблице §12.3 (`pandemic` → `outbreak` → `carrier`).
 *
 * Порядок — порядок `DIFFICULTY_IDS`, того же перечня, которым ядро обходит ветку `difficulty`
 * (§17.2): второго списка сложностей здесь нет.
 *
 * @param difficulty сложность забега
 * @returns нижняя сложность или `null` — у `carrier` её нет (D330)
 */
export function lowerDifficulty(difficulty: DifficultyId): DifficultyId | null {
  const at = DIFFICULTY_IDS.indexOf(difficulty);
  return at > 0 ? DIFFICULTY_IDS[at - 1] : null;
}

/**
 * Состояние правила после завершённой волны.
 *
 * Плохая волна — утечка СТРОГО выше порога (D132: «выше 60 %»). Серия плохих волн, достигшая
 * `run.stepDownWaves`, ставит ступень, если у сложности есть нижняя строка. Хорошая волна обрывает
 * серию; волна 1 и все волны после ступени состояния не меняют.
 *
 * Функция чистая: без изменений возвращается ТА ЖЕ ссылка (так же ведёт себя `transition` автомата).
 *
 * @param tuning ручки: порог и длина серии
 * @param difficulty сложность забега
 * @param wave номер только что завершённой волны, с 1
 * @param leakPermille утечка этой волны, промилле (`leakPermille` ядра, §12.5)
 * @param state состояние до волны
 */
export function stepDownAfterWave(
  tuning: Tuning,
  difficulty: DifficultyId,
  wave: number,
  leakPermille: number,
  state: StepDownState,
): StepDownState {
  // Пункт 3: после ступени счётчик не ведётся. Пункт 2: волна 1 не участвует.
  if (state.steppedAfterWave !== NONE || wave <= FIRST_WAVE) return state;

  if (leakPermille <= tuning.run.stepDownLeakPermille) {
    return state.badWaves === NONE ? state : { badWaves: NONE, steppedAfterWave: NONE };
  }

  const badWaves = state.badWaves + 1;
  const stepped = badWaves >= tuning.run.stepDownWaves && lowerDifficulty(difficulty) !== null;
  return { badWaves, steppedAfterWave: stepped ? wave : NONE };
}

/**
 * Бюджет мутаций после ступени: `genes` и `amplitudePermille` берутся из строки таблицы §12.3 на
 * позицию ниже, прочее — число ниш и запертые гены — остаётся от сложности запуска (D335, пункт 1).
 *
 * @param tuning ручки (ветка `difficulty`)
 * @param difficulty сложность забега
 * @param budget бюджет сложности запуска
 * @returns новый бюджет; у `carrier` — тот же объект (D330)
 */
export function stepDownBudget(tuning: Tuning, difficulty: DifficultyId, budget: MutationBudget): MutationBudget {
  const lower = lowerDifficulty(difficulty);
  if (lower === null) return budget;
  const row = tuning.difficulty[lower];
  return { ...budget, genes: row.mutationGenes, amplitudePermille: row.mutationAmplitudePermille };
}

/**
 * Бюджет мутаций забега В ДАННЫЙ МОМЕНТ: бюджет сложности запуска, а после ступени — понижённый.
 *
 * Им, а не голым `runBudget`, живёт каждое поколение и каждый запасной состав забега после первой
 * волны: `runBudget` отвечает «чем забег начался», эта функция — «чем он живёт сейчас».
 *
 * @param content контент
 * @param biome биом забега
 * @param difficulty сложность забега
 * @param state состояние правила на конец последней завершённой волны
 */
export function runBudgetAt(
  content: ContentIndex,
  biome: BiomeData,
  difficulty: DifficultyId,
  state: StepDownState,
): MutationBudget {
  const own = runBudget(content, biome, difficulty);
  return state.steppedAfterWave === NONE ? own : stepDownBudget(content.tuning, difficulty, own);
}
