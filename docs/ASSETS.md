# Ассеты и сторонние материалы

Сторонних изображений, шрифтов и других материалов нет.

| Файл | Происхождение | Права |
|---|---|---|
| `public/favicon.svg` | нарисован для проекта (коробка, SVG-примитивы) | собственный материал проекта |
| `demo/participants-12.csv`, `demo/stock-*.csv`, `demo/participants-with-errors.csv` | придуманы для проекта. Имена, команды и артикулы вымышленные | синтетические данные |
| `scripts/make-synthetic.mjs` | генератор синтетических участников «Участник N» для замеров | собственный код |
| Шрифты | системные (`system-ui`, `ui-monospace`), не загружаются | — |

## Лицензии кода в сборке

В `dist/` попадает код production-зависимостей `react`, `react-dom`, `scheduler` (MIT). Сборщик удаляет лицензионные комментарии, поэтому тексты лицензий лежат в `public/THIRD_PARTY_LICENSES.txt` → `dist/THIRD_PARTY_LICENSES.txt`. Файл пересобирается из `node_modules` перед каждой сборкой (`scripts/third-party-licenses.mjs`). Dev-зависимости (Vite, TypeScript, Vitest, Playwright и их транзитивные пакеты, включая пакеты под MPL-2.0 и Apache-2.0) в production-сборку не входят, их версии зафиксированы в `package-lock.json`.
