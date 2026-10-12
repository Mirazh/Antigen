#!/usr/bin/env bash
# Выложить сборку игры на страницу плейтеста (D155, день 7).
#
# Канал доставки — отдельный ПУБЛИЧНЫЙ репозиторий `Mirazh/antigen-playtest`, в котором лежит только
# артефакт сборки: GitHub Pages из приватного репозитория требуют платного плана, а публичным этот
# репозиторий делать нельзя — вместе с кодом уехали бы канон, GDD и план.
#
# Почему скрипт, а не задание CI: выкладка в ЧУЖОЙ репозиторий требует токена с правом записи в него,
# то есть секрета в настройках Actions. Здесь права уже есть у `gh` на машине разработчика, и лишний
# долгоживущий токен заводить не за чем.
#
# Почему руками, а не по каждому push: все тестеры одной сессии обязаны играть ОДНУ сборку — иначе их
# ответы на вопрос «что изменилось у врагов?» не сводятся между собой.
#
# Что уезжает: ровно `apps/game/dist` — две страницы, ассеты, шрифты и скрипты воркера. Исходники,
# документы и канон не уезжают никогда: копируется каталог сборки, а не дерево.
set -euo pipefail

REPO=Mirazh/antigen-playtest
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

cd "$ROOT"
SOURCE_SHA="$(git rev-parse --short HEAD)"
if [ -n "$(git status --porcelain)" ]; then
  echo "Дерево грязное: выложенная сборка не будет соответствовать ни одному коммиту." >&2
  echo "Зафиксируйте или уберите изменения и повторите." >&2
  exit 1
fi

echo "Сборка из $SOURCE_SHA…"
pnpm -F @antigen/game build

echo "Клон $REPO…"
gh repo clone "$REPO" "$WORK/pub" -- --quiet

cd "$WORK/pub"
# README и .nojekyll — файлы самой страницы, а не сборки: они переживают выкладку.
find . -mindepth 1 -maxdepth 1 ! -name .git ! -name README.md ! -name .nojekyll -exec rm -rf {} +
cp -R "$ROOT/apps/game/dist/." .

if [ -z "$(git status --porcelain)" ]; then
  echo "Страница уже соответствует этой сборке — выкладывать нечего."
  exit 0
fi

git add -A
git commit -q -m "Playtest build from $SOURCE_SHA"
git push -q origin HEAD
echo "Выложено: https://mirazh.github.io/antigen-playtest/  (из $SOURCE_SHA)"
