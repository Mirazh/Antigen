export const meta = {
  name: 'antigen-verify-changes',
  description: 'Verify the D58-D64 decision changes and the regenerated C26.2 mirror across GDD, plan, questions and canon; width-2 agent pool',
  phases: [
    { title: 'Find', detail: '4 focused lenses over the changed files' },
    { title: 'Fix', detail: 'one fixer per file' },
  ],
}

const ROOT = '/Users/denissidorenko/WebstormProjects/Antigen'
const DOCS = `${ROOT}/docs`
const CANON = `${DOCS}/canon`
const PROMPT = `${DOCS}/prompts/ANTIGEN_GDD_PROMPT.md`
const EXTRACTS = `${CANON}/atlas-extracts.md`
const CANON_A = `${CANON}/canon-systems.md`
const CANON_B = `${CANON}/canon-production.md`
const GDD = `${DOCS}/ANTIGEN_GDD.md`
const PLAN = `${DOCS}/ANTIGEN_PLAN.md`
const OQ = `${DOCS}/ANTIGEN_OPEN_QUESTIONS.md`
// Базовый коммит для диффа: замените на тот, с которого хотите проверить изменения
// (например, git rev-parse HEAD~1). 7a6b805 — состояние до записи ответов D58–D64.
const BASE = '7a6b805'

const WIDTH = 2

async function pool(items, worker, width) {
  const results = new Array(items.length).fill(null)
  let next = 0, consecutive = 0, aborted = false
  async function run() {
    while (!aborted) {
      const i = next++
      if (i >= items.length) return
      const r = await worker(items[i], i)
      results[i] = r
      if (r === null) { consecutive++; if (consecutive >= 2) { aborted = true; log('Aborting: 2 consecutive failures') } }
      else consecutive = 0
    }
  }
  await Promise.all(Array.from({ length: width }, () => run()))
  return results
}
const parallel2 = thunks => pool(thunks, t => t(), WIDTH)

const FINDINGS_SCHEMA = {
  type: 'object',
  required: ['summary', 'issues'],
  properties: {
    summary: { type: 'string' },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        required: ['severity', 'file', 'where', 'problem', 'fix'],
        properties: {
          severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
          file: { type: 'string', description: 'basename: ANTIGEN_GDD.md | ANTIGEN_PLAN.md | ANTIGEN_OPEN_QUESTIONS.md | canon-systems.md | canon-production.md' },
          where: { type: 'string' },
          problem: { type: 'string' },
          fix: { type: 'string' },
        },
      },
    },
  },
}

const HEAD = `Ты — независимый верификатор изменений в документации игры «Антиген» (tower defense × roguelite; TypeScript + PixiJS 8; детерминированное ядро, эволюционный алгоритм; без ML и облака).

ЧТО ИЗМЕНИЛОСЬ. Денис ответил на семь из пятнадцати открытых вопросов, ответы записаны как решения D58–D64 от 2026-09-06:
- D58 закрывает Q2: обёртка Steam — Electron (подтверждает D3), Tauri снят.
- D59 закрывает Q4: продажа 70 %, перестановка 15 % (подтверждает D1, D2).
- D60 закрывает Q5: лидерборды в EA только локальные, серверный endpoint — после EA и только по запросу сообщества (подтверждает D14, D24); хостинг зависит от Q1.
- D61 закрывает Q8: сообщество EN-first, RU параллельно с тем же GIF и капсулами.
- D62 закрывает Q9: мобильная версия — вариант (б) после стабилизации EA; в фазе 3 только тач-схема (T-3.8), новых часов нет.
- D63 закрывает Q13: ближайший Next Fest, при непрохождении E4.1 к вехе M3 — следующий; правило «участие один раз» остаётся к сверке.
- D64 закрывает Q14: 32 продуктивных ч/нед (подтверждает D41); календарь 26 недель, лимит 832 ч, итог 752 ч (D57) в силе.
Открытыми остались восемь: Q1, Q3, Q6, Q7, Q10, Q11, Q12, Q15.
Кроме того: таблица C26.2 в canon-production.md перегенерирована как дословное зеркало C17 скриптом ${CANON}/_build/sync_c262.py (45 решений D1–D64); в C5 канона экранированы вертикальные черты в записи модуля (\\|v\\|).

Посмотреть сам диапазон правок можно так: git -C ${ROOT} diff ${BASE}..HEAD -- <файл>.

ФАЙЛЫ: GDD ${GDD} · план ${PLAN} · вопросы ${OQ} · канон ${CANON_A} (C1–C17) и ${CANON_B} (C18–C26). Задание: ${PROMPT}. Выписки из Атласа: ${EXTRACTS}.
Не менялись и проверки не требуют: ANTIGEN_ART.md и SVG-мокапы.

Твоя цель — найти реальные дефекты, внесённые или пропущенные этими правками. Не выдумывай проблем: каждое issue проверяемо (цитата, номер строки, ячейка) и содержит конкретное исправление в поле fix. Severity: blocker — противоречие между документами, оборванная ссылка на закрытый вопрос, нарушение зафиксированной процедуры, сломанная таблица; major — заметная неточность; minor — стиль. В поле file — basename. Файлы НЕ правь, только список.`

const LENSES = [
  { key: 'decisions-parity', prompt: `${HEAD}

Линза: ПАРИТЕТ ВОПРОСОВ И РЕШЕНИЙ. Построй три списка и сравни их поэлементно: (1) открытые Q в ${OQ} часть 1; (2) открытые Q в GDD §23.1; (3) Q в каноне C26 (закрытые помечены «ЗАКРЫТ Dn»). Должно быть ровно восемь открытых (Q1, Q3, Q6, Q7, Q10, Q11, Q12, Q15) во всех трёх местах. Затем сравни списки решений: ${OQ} часть 2 (2.1 + 2.2 + 2.3), GDD §23.2, канон C17 и C26.2/C26.3 — совпадение по id и по формулировке колонки «Решение» (дословно; расхождение формулировки — blocker). Проверь: у каждого из D58–D64 указано, какой Q он закрывает, и дата 2026-09-06; ни один закрытый Q не остался в списке открытых; ни одна ячейка «Как изменить» и ни один абзац в четырёх документах не ссылается на закрытый вопрос как на открытый (ищи «Q2», «Q4», «Q5», «Q8», «Q9», «Q13», «Q14» во всех файлах и проверяй контекст каждого вхождения); шапки и преамбулы (диапазон «D1–D…», «восемь открытых вопросов», строка про срочность «Q1 и Q7 до дня 13») согласованы с фактическим содержимым. ОТДЕЛЬНО: часть 3 файла вопросов задаёт процедуру ответа — правило 1 говорит «строки 2.1 и 2.2 при этом не переписываются», но при записи ответов были изменены ячейки «Как изменить» в строках D1, D2, D3, D14, D41, D51, D54 (указатели на закрытые Q заменены на номера D). Оцени: это нарушение процедуры, которое надо откатить, или процедуру надо дополнить оговоркой про указатели? Дай рекомендацию с конкретной формулировкой правки.` },

  { key: 'canon-mirror', prompt: `${HEAD}

Линза: ЗЕРКАЛО C26.2 И КАНОН. Проверь, что таблица C26.2 в ${CANON_B} — точное зеркало таблицы C17 в ${CANON_A}: одинаковый набор id, дословно совпадающая колонка «Решение» (сверь построчно скриптом на python3, а не глазами). Проверь, что заголовок и примечание C26.2 корректно описывают, где искать остальное (PD1–PD17 = D39–D55 в C26.1; ответы D58–D64 в C26.3) и что дублирование D58–D64 между C26.2 и C26.3 не порождает расхождений в тексте. Прогони ${CANON}/_build/sync_c262.py и убедись, что он идемпотентен (файл после запуска не меняется: сравни git diff до и после). Затем проверь остальной канон на следы старого зеркала: нет ли где-то ещё в ${CANON_B} чисел, противоречащих C17 (особенно HP ядра, доход за волну, порог энтропии, таймер строительства, число ниш, μ/λ, бюджет биомассы) — сверь каждое такое число с C17 и с GDD. Проверь, что экранирование \\|v\\| в C5 не сломало смысл формулы и что во всех шести файлах (канон ×2, документы ×4) каждая markdown-таблица имеет одинаковое число колонок во всех строках (проверь скриптом, учитывая экранированные \\| и fenced-блоки).` },

  { key: 'consequences', prompt: `${HEAD}

Линза: ПОСЛЕДСТВИЯ ОТВЕТОВ. Ответы Дениса могли потребовать правок за пределами таблиц решений — проверь каждый: (1) D58 Electron — везде ли обёртка описана как принятое решение, не осталось ли «⚠ допущение» или «альтернатива Tauri» как равноправного варианта в §17, §21 GDD, в плане (T-3.13, E3.6) и в каноне C13/C25; не изменились ли из-за этого бюджеты размера сборки. (2) D59 70/15 — совпадают ли числа в §10, §11, §24.2, каноне C8 и в матрице «ген → ответ»; осталась ли проверка 60/80 % ботами в E2.9 плана. (3) D60 лидерборды — §12 и §17 GDD, бэклог «После EA» в плане, канон C9/C13: везде ли сервер описан как «после EA по запросу», и не обещан ли он в EA где-то ещё; не нарушена ли анти-цель «без живого сервиса» из C1. (4) D61 EN-first — §20, §21 GDD, канон C24/C25: язык материалов, региональные цены, площадки; не появилось ли требование отдельного производства RU-материалов, которое добавило бы часов. (5) D62 мобильные — §14, §21 GDD, T-3.8 и бэклог плана, канон C18/C25: тач-схема действительно в фазе 3, Capacitor — после EA, часы фазы 3 не изменились. (6) D63 Next Fest — §19, §20 GDD, вехи M3/M4 плана, канон C23/C24: правило переноса описано одинаково, резерв фазы 4 (62 ч) покрывает перенос. (7) D64 32 ч/нед — §19 GDD, «Модель времени» плана, канон C23: 40 × 0,8 = 32 продуктивных часа, 26 недель, лимит 832, итог 752, фаза 1 = 111 ч; пересчитай суммы задач по фазам сам и сверь с заявленными. Любое место, где ответ Дениса должен был изменить текст, но не изменил, — issue.` },

  { key: 'structure', prompt: `${HEAD}

Линза: СТРУКТУРА И ЦЕЛОСТНОСТЬ ПОСЛЕ ПРАВОК. Проверь скриптами на python3: (а) в GDD ровно один H1, 24 раздела «## N.» по порядку без пропусков, оглавление совпадает с фактическими заголовками 1:1 (собери и сравни; сейчас должно быть 159 пунктов); (б) во всех четырёх документах и двух файлах канона таблицы корректны (одинаковое число колонок, есть строка-разделитель; учитывай экранированные \\| и fenced-блоки), fenced-блоки закрыты, JSON-блоки валидны; (в) все относительные ссылки между файлами существуют на диске; (г) внутренние ссылки «§N» и «§N.M» разрешаются в существующие разделы GDD, а ссылки «Dn»/«Qn» — в существующие строки таблиц (перечисли все висячие); (д) mermaid-блоки не пострадали: их 12 (10 в GDD, 1 в вопросах, 1 в плане), синтаксис проверять не нужно (координатор прогнал парсером — все 12 валидны), но проверь, что диаграмма процедуры в файле вопросов по-прежнему соответствует тексту части 3 после изменения процедуры; (е) даты: записи D1–D57 датированы 2026-09-04, D58–D64 — 2026-09-06, и это сказано в преамбуле части 2; (ж) объём GDD: посчитай слова прозы отдельно от таблиц и кода — проза должна остаться в коридоре 12–20 тыс. слов задания.` },
]

function fixerPrompt(file, issues) {
  const dir = file.startsWith('canon-') ? CANON : DOCS
  return `Ты — редактор файла ${dir}/${file} проекта «Антиген». Источник правды: канон (${CANON_A} C1–C17, ${CANON_B} C18–C26), затем задание ${PROMPT}. Ответы Дениса D58–D64 от 2026-09-06 уже приняты и не подлежат пересмотру.

Прочитай файл целиком (большой — по частям, но весь) и примени ВСЕ исправления ниже (Edit). Правила:
- Не ломай структуру: нумерация «## N.», число колонок в таблицах (символ | внутри формул экранируй как \\|), синтаксис mermaid.
- Оглавление GDD вручную не правь — координатор пересоберёт (${CANON}/_build/retoc.py). Скажи в ответе, если добавил или переименовал заголовок.
- Таблицу C26.2 в canon-production.md вручную не правь: она генерируется из C17 скриптом ${CANON}/_build/sync_c262.py. Если исправление касается её содержимого — правь C17 в canon-systems.md и скажи об этом, координатор перегенерирует зеркало.
- Если два issue противоречат друг другу — выбери согласованный с каноном вариант и объясни. Если issue ошибочен — не правь и объясни почему.

Список проблем (JSON):
${JSON.stringify(issues, null, 1)}

Верни: число применённых правок, отклонённые issue с причиной, добавленные или переименованные заголовки.`
}

phase('Find')
log(`Verifying the D58-D64 changes: ${LENSES.length} lenses, width ${WIDTH}`)
const found = (await parallel2(LENSES.map(l => () => agent(l.prompt, { label: `find:${l.key}`, phase: 'Find', schema: FINDINGS_SCHEMA, effort: 'high' })))).filter(Boolean)
const issues = found.flatMap(f => f.issues)
const nonMinor = issues.filter(i => i.severity !== 'minor')
const byFile = {}
for (const i of issues) {
  const k = String(i.file || '').trim() || 'ANTIGEN_GDD.md'
  ;(byFile[k] = byFile[k] || []).push(i)
}
log(`Found ${issues.length} issues (${issues.filter(i => i.severity === 'blocker').length} blocker, ${issues.filter(i => i.severity === 'major').length} major) across ${Object.keys(byFile).length} files`)

let fixed = []
if (nonMinor.length) {
  phase('Fix')
  const groups = Object.entries(byFile)
  log(`Fixers: ${groups.map(([f, l]) => `${f}:${l.length}`).join(', ')}`)
  fixed = (await parallel2(groups.map(([f, list]) => () => agent(fixerPrompt(f, list), { label: `fix:${f}`, phase: 'Fix', effort: 'high' })))).filter(Boolean)
}

return {
  lensesReturned: found.length,
  summaries: found.map(f => f.summary),
  counts: { total: issues.length, blocker: issues.filter(i => i.severity === 'blocker').length, major: issues.filter(i => i.severity === 'major').length, minor: issues.filter(i => i.severity === 'minor').length },
  byFile: Object.fromEntries(Object.entries(byFile).map(([k, v]) => [k, v.length])),
  blockers: issues.filter(i => i.severity === 'blocker').map(i => `${i.file} · ${i.where} · ${i.problem}`),
  fixersRun: fixed.length,
}
