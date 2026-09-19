# Лицензии ассетов

Строка на каждый бинарный файл в репозитории: имя файла, источник, лицензия, автор. Файл заведён
первыми бинарными файлами — тремя `woff2` дня 5 (T-0.5.1); звуки дня 11 дописывают свои строки
сюда же.

## Шрифты — `apps/game/public/fonts/`

| Файл                                         | Источник                                                                                    | Лицензия                  | Автор                                                                    |
| -------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------ |
| `inter-semibold-latin-cyrillic.woff2`        | [google/fonts · ofl/inter](https://github.com/google/fonts/tree/main/ofl/inter)             | SIL Open Font License 1.1 | The Inter Project Authors (Rasmus Andersson), © 2020                    |
| `inter-bold-latin-cyrillic.woff2`            | [google/fonts · ofl/inter](https://github.com/google/fonts/tree/main/ofl/inter)             | SIL Open Font License 1.1 | The Inter Project Authors (Rasmus Andersson), © 2020                    |
| `ibm-plex-mono-regular-latin-cyrillic.woff2` | [google/fonts · ofl/ibmplexmono](https://github.com/google/fonts/tree/main/ofl/ibmplexmono) | SIL Open Font License 1.1 | IBM Corp. (Mike Abbink, Bold Monday), © 2017, Reserved Font Name «Plex» |

Файлы — не исходные гарнитуры, а subset «латиница + кириллица» в формате `woff2`: переменная Inter
инстанцирована по осям `wght` 600 и 700 при `opsz` 14, затем все три прогнаны через `pyftsubset`
(fonttools). Обе лицензии SIL OFL 1.1 модификацию и распространение в составе продукта разрешают.

Имя семейства в таблице `name` у всех трёх файлов оставлено исходным — включая зарезервированное
«Plex» у IBM Plex Mono, — и тем же именем гарнитуры подключает `apps/game/src/ui/layout.css`.
Изменены только состав глифов (латиница и кириллица вместо полного набора) и число
инстанцированных осей; контуры и метрики оставшихся глифов те же. Так же распространяет свои webfont-подмножества и
сам Google Fonts. Если проект решит считать сабсеттинг производной в смысле OFL 1.1 §3, менять
придётся nameID 1/6 в самих файлах и `font-family` в `layout.css` — вместе, одной правкой.
