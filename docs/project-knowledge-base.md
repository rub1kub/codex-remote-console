# Codex Remote: полная база знаний проекта

Дата актуализации: 2026-11-29

Версия приложения на момент среза: `1.11.0`

Ветка: `main`. Документ описывает текущее source tree; точную ревизию и наличие
локальных правок перед любыми Git-операциями нужно проверять через `git status`
и `git log`. Генерируемые `dist/`, `build/server/` и `release/` не являются
источником истины.

Этот документ предназначен для разработчиков и автономных агентов. Он является
канонической картой проекта: что именно построено, как проходят данные, где
находятся границы безопасности, какие контракты нельзя ломать и как проверять
изменения.

## 1. Краткая модель продукта

Codex Remote — кроссплатформенное Electron-приложение для работы с Codex CLI в
локальных и удаленных проектах. Пользователь сохраняет проект как связку:

- способ подключения: `ssh` или `local`;
- SSH target и параметры подключения, если проект удаленный;
- абсолютная рабочая папка проекта;
- команда Codex CLI;
- модель, sandbox, approvals и быстрые команды проекта.

Приложение:

1. Запускает локальный Node backend только на loopback.
2. Подключается к проекту локально или через SSH.
3. Запускает в целевой папке `codex app-server --listen stdio://`.
4. Общается с app-server по JSONL JSON-RPC через stdin/stdout.
5. Получает историю Codex через `thread/list` и `thread/read`.
6. Продолжает существующие чаты через `thread/resume` и `turn/start`.
7. Отображает streaming-события, approvals, команды, файлы и итог задачи.
8. Отдельно предоставляет инструменты проекта: файлы, diff, health-check, Git,
   процессы, сервисы, логи и редактирование корневого `AGENTS.md`.

Это не эмулятор терминала и не парсер transcript-файлов. Источником истины для
чатов и live-событий является Codex app-server.

## 2. Runtime-топология

```mermaid
flowchart LR
  Electron["Electron main process"] --> Backend["Express + WebSocket backend<br/>127.0.0.1:случайный порт"]
  Electron --> Renderer["React renderer"]
  Renderer -->|"REST /api/*"| Backend
  Renderer -->|"WebSocket /ws"| Backend
  Backend --> Profiles["profiles.json<br/>profiles, preferences, metadata"]
  Backend --> Secrets["secrets.json<br/>safeStorage ciphertext"]
  Backend --> Bridge["CodexBridge"]
  Backend --> Tools["remoteExec / projectTools"]
  Bridge -->|"local child process"| LocalCodex["codex app-server"]
  Bridge -->|"system ssh or ssh2"| RemoteCodex["remote codex app-server"]
  Tools -->|"local shell / SSH exec"| Project["project files, Git, services"]
  LocalCodex -->|"JSONL stdio"| Bridge
  RemoteCodex -->|"JSONL stdio over SSH"| Bridge
```

### Один backend, независимые окна

- Electron запускает один локальный backend на случайном свободном порту.
- Каждое окно загружает URL этого backend.
- Каждое окно создает собственный WebSocket `/ws`.
- На каждый WebSocket создается не более одного `CodexBridge`.
- Поэтому в одном окне активно одно подключение, а параллельные проекты
  открываются в отдельных окнах.
- Профили, preferences и secret store общие для всех окон.

### Границы процессов

1. **Electron main**: окно, меню, about, IPC, запуск/остановка backend.
2. **Renderer**: интерфейс и локальное состояние рабочего пространства.
3. **Local backend**: доверенная граница между sandboxed renderer и ОС/SSH.
4. **Remote shell**: команды от имени SSH-пользователя.
5. **Codex app-server**: threads, turns, items, approvals и model catalog.

### Репозиторий и публикация

- GitHub: `rub1kub/codex-remote-console`.
- На момент среза репозиторий публичный.
- `private: true` в `package.json` запрещает случайную публикацию пакета в npm,
  но не управляет видимостью GitHub-репозитория.
- Последний опубликованный стабильный релиз перед этим срезом — `v1.5.3`;
  состояние ветки и тегов всегда проверяется непосредственно через Git.
- Нативные проверки и упаковка описаны в `.github/workflows/desktop-release.yml`. Файла `LICENSE` нет.
- Отсутствие LICENSE означает, что публичный просмотр кода сам по себе не задает
  явных прав на распространение и модификацию.

## 3. Карта репозитория

| Путь | Ответственность |
|---|---|
| `electron/main.cjs` | Electron lifecycle, окна, native menu, about, IPC, backend |
| `electron/preload.cjs` | Узкий IPC: окно проекта, оформление и закрытое хранилище состояния UI |
| `server/index.ts` | Express routes, loopback security, WebSocket protocol |
| `server/codexBridge.ts` | JSON-RPC transport и методы Codex app-server |
| `server/remoteExec.ts` | SSH/local shell, CLI status/install, project read APIs |
| `server/projectTools.ts` | Git mutations, checkpoints, runtime, `AGENTS.md` |
| `server/profiles.ts` | Profiles, preferences, thread metadata, import/export |
| `server/secrets.ts` | Пароли, зашифрованные Electron safeStorage |
| `server/types.ts` | Серверные контракты |
| `src/App.tsx` | Главный state machine и продуктовые workflow |
| `src/ProjectWorkbench.tsx` | Git, branches, runtime, logs, instructions |
| `src/TaskCenter.tsx` | Постоянный список задач рабочего пространства |
| `src/WorkspaceTabs.tsx` | Открытые чаты и переходы между проектами |
| `src/taskProtocol.ts` | Корреляция turn events и завершение active task |
| `src/messageHistory.ts` | Нормализация восстановленной истории без дублей |
| `src/messageMarkdown.tsx` | Безопасный markdown-рендер сообщений (без HTML) |
| `src/modelCatalog.ts` | Fallback-модели и capability-aware picker |
| `src/workspaceState.ts` | Версионированное localStorage-состояние |
| `src/types.ts` | Клиентские и wire-контракты |
| `src/styles.css` | Базовый/исторический CSS |
| `src/redesign.css` | Текущая визуальная система и финальные overrides |
| `scripts/` | Unit/integration/UI/live smoke/release QA |
| `docs/codex-cli-knowledge-base.md` | Подробности upstream Codex CLI |
| `docs/research.md` | Исходное исследование решений и протокола |
| `design-qa.md` | Зафиксированные визуальные и live QA-проверки |
| `build/icon.*` | Исходные package icons |
| `dist/`, `build/server/`, `release/` | Генерируемые артефакты |

### Источник истины

- Исходный код: `src/`, `server/`, `electron/`.
- `build/server/` и `dist/` генерируются командой `npm run build`.
- `release/` генерируется electron-builder.
- Не исправлять баги ручной правкой generated output: после следующей сборки
  изменения исчезнут.
- `WorkspaceTabs.tsx` сейчас реализован, но не подключен к `App.tsx`. Состояние
  logical tabs используется, отдельная видимая tab strip — нет.

## 4. Electron lifecycle и IPC

`electron/main.cjs`:

1. Принудительно ставит `NODE_ENV=production`.
2. Отключает server autostart через `CODEX_REMOTE_NO_AUTOSTART=1`.
3. Импортирует собранный `build/server/index.js`.
4. Запускает backend на `127.0.0.1` и порту `0`.
5. Создает `BrowserWindow`, загружая backend URL.
6. При открытии отдельного проекта добавляет query `?profile=<profileId>`.
7. На `will-quit`, после закрытия окон, закрывает backend. Если есть незавершённые
   записи UI, дожидается их и продолжает выход на следующем обороте event loop;
   при отсутствии изменений исходный выход не перехватывается.

Electron security:

- `contextIsolation: true`;
- `nodeIntegration: false`;
- `sandbox: true`;
- внешние URL не открываются в renderer и передаются `shell.openExternal`;
- IPC проверяет origin sender frame против текущего backend origin;
- `profileId` в IPC ограничен whitelist-регулярным выражением.

Preload предоставляет `window.codexRemote.openWorkspace(profileId)`, `setTheme`
и `uiState.read/write`. Последние обслуживаются только для главного фрейма
одного из окон приложения на его текущем backend origin. Они принимают только
шесть перечисленных в §11 ключей, не пути или произвольные имена файлов.

Новые privileged Electron-функции должны добавляться через preload с узким
контрактом и обязательной проверкой renderer origin.

## 5. Local backend и security boundary

`server/index.ts` запускает Express и `ws` на loopback.

Каждый HTTP-запрос и WebSocket upgrade проверяются:

- `Host` должен быть `127.0.0.1`, `localhost` или `::1`;
- если есть `Origin`, его hostname тоже должен быть loopback.

Ответы получают:

- `X-Content-Type-Options: nosniff`;
- `Referrer-Policy: no-referrer`;
- `X-Frame-Options: DENY`.

JSON body ограничен 25 MiB. Отдельного bearer token между renderer и backend
нет: текущая модель доверия опирается на loopback и Origin/Host checks.

### Ошибки HTTP

- Обычные ошибки возвращаются как `400 { error }`.
- Конфликт optimistic locking для `AGENTS.md` возвращается как
  `409 { error, currentRevision }`. При `currentRevision: "missing"`
  пользователь видит, что файла больше нет, а черновик остаётся в редакторе.
  Перечитывание состояния требует явного согласия на сброс несохранённых правок.
- Нелокальный request получает `403`.

## 6. HTTP API

Во всех project routes базовый body:

```ts
{
  profileId: string;
  password?: string; // только текущая сессия или расшифрованный safeStorage
}
```

### Системные и пользовательские настройки

| Метод | Route | Назначение |
|---|---|---|
| GET | `/api/health` | Liveness backend: `{ ok: true }` |
| GET | `/api/preferences` | Получить `AppPreferences` |
| PATCH | `/api/preferences` | Частично обновить и нормализовать preferences |
| GET | `/api/app-update` | Сверить версию с GitHub Releases. Необязательный `?channel=stable\|preview` фиксирует канал запроса; без него используется сохранённая настройка. Карточка и её ошибка относятся только к выбранному каналу. |
| GET | `/api/secrets` | Возможность safeStorage и список profile IDs |
| POST | `/api/secrets/:profileId` | Зашифровать пароль существующего SSH-профиля. Форма передаёт `If-Match` с JSON-строкой `updatedAt` сохранённого профиля; при устаревшей версии — 412. |
| DELETE | `/api/secrets/:profileId` | Удалить сохраненный password |

Настройки применяются в окне сразу. Renderer отправляет по одному PATCH и
объединяет последующие правки, пока ждёт ответ. Интерфейс показывает
подтверждённые значения с учётом ожидающих правок. При отказе видны причина
и кнопка повтора; повтор не перезаписывает более свежий выбор пользователя.
Если не сохранилось отключение отправки по Enter, клавиша продолжает добавлять
строку в этом окне. В «Настройки → Поведение» можно повторить сохранение даже
после закрытия ошибки. Отправка по Enter возвращается только при явном
включении или после открытия нового окна с ранее сохранённой настройкой.

### Профили

| Метод | Route | Назначение |
|---|---|---|
| GET | `/api/profiles` | Список проектов |
| POST | `/api/profiles` | Создать проект |
| PATCH | `/api/profiles/:id` | Изменить проект; `409`, если во время подключения меняются корневая папка, режим, SSH-адрес, порт или файл ключа |
| DELETE | `/api/profiles/:id` | Удалить проект; `deleted: false` означает, что ID уже отсутствовал |
| GET | `/api/profiles/export` | Bundle schema v1 без IDs и secrets |
| POST | `/api/profiles/import` | Импорт до 100 проектов, дубли пропускаются |
| POST | `/api/directories` | Browser локальных или удаленных директорий |

Форма не включает скрытые поля SSH в сохранение локального проекта. В
режиме SSH ошибки адреса и порта показаны у соответствующего поля; фокус
возвращается туда, а для порта раскрываются «Параметры SSH». Сервер
по-прежнему проверяет свой вход независимо от формы.

Путь и параметры назначения нельзя менять, пока проект подключён или
подключается в любом окне. При отказе форма оставляет ввод и объясняет,
что сначала нужно отключить проект. Имя можно менять без отключения.
WebSocket помечает профиль до чтения конфигурации и ждёт уже начатых
сохранений; HTTP-проверка выполняется перед записью. При подключении
окно получает сохранённый профиль. Проверка с подставным локальным CLI:
`node scripts/test-ui.mjs --only=profile-live-target`.

### Локальные метаданные чатов

| Метод | Route | Назначение |
|---|---|---|
| GET | `/api/thread-metadata` | Карты `threadMetadataByProfile`, `threadOrders`, непривязанные `unassignedThreadIds` и прежнее поле `threadMetadata` для совместимости |
| PATCH | `/api/profiles/:id/thread-order` | Сдвиг относительно соседнего чата или сброс порядка по дате. Меняет только локальный список проекта. |
| PATCH | `/api/thread-metadata/:threadId` | `profileId` и изменения `pinned/title/hidden` либо `assignLegacy: true` для явной привязки старой записи |

Имя, закрепление и скрытие принадлежат паре (проект, ID чата); ожидание,
ошибка и откат закрепления тоже адресованы этой паре. Старый файл с одним
проектом сохраняет прежнее оформление автоматически. При нескольких
проектах старая запись без владельца остаётся нетронутой и не показывается
поверх независимой истории. Команда в меню строки переносит её в выбранный
проект; она не затирает уже сохранённые настройки. Привязка и обновление
файла атомарны. Контроль обновления со старой версии:
`node scripts/test-thread-metadata-store.mjs` после сборки и UI-проверка
`--only=thread-metadata-scope`.

Метаданные не переписывают upstream Codex transcript. Они являются локальным
presentation layer. При переименовании список и заголовок получают новое имя
только после успешного PATCH. Ошибка валидации или записи показывается у поля;
введённый текст остаётся доступен для исправления или повтора. Чтение переписки
не добавляет чат к результатам активного серверного поиска. После закрытия
формы фокус возвращается на строку чата; если она исчезла из результатов,
фокус переходит в поле поиска с выделенным прежним запросом.

### Read-only инструменты проекта

| Метод | Route | Body дополнительно | Ответ |
|---|---|---|---|
| POST | `/api/project/health` | — | cwd, diagnostics (выполнение команд: `local` для локального профиля, `ssh` для SSH), Git/package/checks |
| POST | `/api/project/runtime` | — | processes, logs, systemctl/pm2/docker |
| POST | `/api/project/diff` | `files?: string[]` | `status` и `diff` по одним и тем же буквальным путям; без выбора — весь проект. `indexDiffStart` — необязательная граница в строке `diff` (UTF-16): рабочее дерево, затем индекс. UI подписывает и копирует области отдельно без изменения пробелов и переводов строк. |
| POST | `/api/project/tree` | `path?: string` | directory listing |
| POST | `/api/project/file` | `path: string` | text preview до 120 KB. Копирование пути и текста использует загруженный ответ без дополнительного чтения; для усечённого файла действие явно копирует только начало. |
| POST | `/api/project/files` | `query: string` | до 30 найденных файлов по имени |
| POST | `/api/project/search-content` | `query: string` | с 1.8.0: до 200 совпадений `path:line:text` по содержимому (`rg`/`grep` fallback) |
| POST | `/api/codex/mcp` | — | результат `codex mcp list` (текстовый шим, см. §8 про native дополнение) |
| POST | `/api/project/instructions` | — | root `AGENTS.md` + revision |

Закрытие «Проверки проекта» или «Изменений», смена проекта и повторный запрос
отменяют ожидание прежнего ответа в renderer. Ни ошибка, ни результат
прежнего запроса не открывают окно заново и не заменяют текущие данные.

В «Изменениях» восьмеричные последовательности [Git](https://git-scm.com/docs/git-config#Documentation/git-config.txt-corequotePath)
в путях статуса и заголовках патча декодируются только для отображения
печатного UTF-8. Длинные пути переносятся; содержимое правок не декодируется.
Кнопка копирует исходный патч, включая Git-экранирование имён.

В «Файлах проекта» цепочка пути и кнопка «Обновить папку» используют каталог
из последнего полученного списка. Неудачный переход не меняет его; до
первого успешного ответа обновление запрашивает корень проекта.
Крестик очистки возвращает фокус в поле текущего поиска, не затрагивая
запрос другого режима. Проверка: `node scripts/test-ui.mjs --only=file-search-focus`.

В форме проекта кнопки выбора папки не теряют фокус при ожидании
`/api/directories`. Если кнопка, с которой начался переход, исчезает,
фокус остаётся в выборе папки и переходит к текущей папке. Ответ не
перехватывает фокус из другого поля, путь формы меняется только явным
выбором или вводом.

### Mutating и privileged инструменты проекта

| Метод | Route | Body дополнительно | Эффект |
|---|---|---|---|
| POST | `/api/project/git/stage` | `paths: string[]` | Git stage, максимум 100 путей; при stage и unstage пути буквальные, даже если в имени есть квадратные скобки |
| POST | `/api/project/git/unstage` | `paths: string[]` | Git unstage; для переименования панель передаёт оба имени в одном пакете, но считает их одной выбранной строкой |
| POST | `/api/project/git/commit` | `message: string` | Commit staged changes |
| POST | `/api/project/git/push` | `expectedBranch` (обязательно) | Push подтверждённой ветки; 409, если checkout уже сменился |
| POST | `/api/project/checkpoint` | `label?: string` | Hidden Git checkpoint ref |
| PUT | `/api/project/instructions` | `content`, `expectedRevision` | Guarded write `AGENTS.md` |
| POST | `/api/project/command` | `command: string` | Произвольный shell command |

Неразрешённый конфликт сохраняет код Git и тип `unmerged`, но не считается
подготовленным к коммиту (`staged: false`, `unstaged: true`). Панель
объясняет блокировку коммита, пока есть хотя бы один такой файл. После
исправления файла его можно добавить в индекс; сообщение коммита остаётся.
При добавлении в индекс и отмене добавления кнопка сохраняет клавиатурный
фокус даже после сброса выбора. Пока действие недоступно, повторный
запуск заблокирован, а в обход Tab эта кнопка не входит.

`/api/project/command` намеренно является privileged escape hatch. Команда
выполняется с правами локального/SSH-пользователя и не ограничена файловой
песочницей проекта. UI должен ясно показывать команду и результат. Нельзя
считать этот route безопасным для недоверенного browser origin.

Закрытие панели не останавливает запрос. В одном окне для каждого проекта
(профиль, SSH endpoint и рабочая папка) выполняется не более одной команды
из этой панели одновременно. После повторного открытия видны выполняемая
команда или её последний результат. Команда и вывод не сохраняются на диск.

## 7. WebSocket protocol

WebSocket `/ws` управляет одним `CodexBridge` на соединение.

С 1.11.0 renderer передаёт `clientListsThreads: true` при подключении и сам запрашивает список с текущим поиском и фильтром архива. Старый клиент по-прежнему получает исходный список от backend. У запросов навигации и списка независимые счётчики `viewId`. Ответы и ошибки возвращают тот же идентификатор, и renderer принимает только актуальные. Это не JSON-RPC `requestId` подтверждения. Разрыв WebSocket вызывает повторное открытие с ограниченной задержкой. Проект переподключается только при сохранённом намерении подключения.

С 1.11.165 у `connect`/`disconnect` свой `viewId`. Он отличает ответы,
ошибки и статус старой попытки от новой, даже если исходный пакет уже
был в очереди WebSocket. Backend дополнительно проверяет эпоху соединения
и снимает незавершённый preflight при закрытии или смене соединения.

### Renderer -> backend

| `type` | Обязательные поля | Действие |
|---|---|---|
| `connect` | `profileId` | preflight CLI, bridge start, models, history |
| `disconnect` | — | отмена preflight и закрытие bridge |
| `checkCodexCli` | `profileId` | version/path/latest diagnostics |
| `updateCodexCli` | `profileId` | install/update, затем повторная проверка |
| `listModels` | — | `model/list` с pagination |
| `listThreads` | `viewId`, optional search/archived | `thread/list`; новый фильтр убирает прежнюю выдачу. Ошибка и повтор относятся к списку, не к открытому чату. |
| `newThread` | — | `thread/start` |
| `readThread` | `threadId` | `thread/read includeTurns` |
| `olderTurns` | `threadId`, `cursor`, `viewId` | одна предыдущая страница в хронологическом порядке |
| `steerTurn` | `threadId`, `expectedTurnId`, `text`, `viewId` отдельного запроса | `turn/steer` только для того же шага. Завершение освобождает отправку, а поздний ответ относится к черновику исходного чата, не к открытому экрану. |
| `resumeThread` | `threadId` | `thread/resume` |
| `forkThread` | `threadId`, `viewId` | `thread/fork`; до ответа повтор недоступен. Созданная после перехода в другой чат копия не перехватывает выбор и доступна по кнопке. Отказ и повтор привязаны к исходному чату. |
| `archiveThread` | `threadId` | `thread/archive` |
| `unarchiveThread` | `threadId` | `thread/unarchive` |
| `deleteThread` | `threadId`, `viewId` операции | `thread/delete`; ответ или отказ относится к этому запросу, а не к открытой истории |
| `compactThread` | `threadId`, request `viewId` | `thread/compact/start`; подтверждение `{}` не является началом или завершением turn |
| `reviewStart` | `target`, optional thread, `clientTaskId` | native `review/start`; подтверждение и отказ возвращают ID локальной задачи |
| `sendMessage` | text/input | resume/start thread, then `turn/start` |
| `respondRequest` | `requestId`, `result` | Ответ на app-server request |
| `interrupt` | `threadId`, `expectedTurnId`, `viewId` попытки | `turn/interrupt` только для этой пары; ответ и отказ возвращают `viewId` |
| `accountRateLimits` | — | явный повторный запрос `account/rateLimits/read` (пассивно также приходит push сразу после `connect`) |
| `listSkills` | optional `forceReload` | с 1.6.0: `CodexBridge.listSkills()` -> native `skills/list` |
| `mcpServerStatus` | `viewId` текущего запроса панели | с 1.7.0: `CodexBridge.listMcpServerStatus()` -> native `mcpServerStatus/list`, paginated |
| `terminalOpen` | `sessionId` | с 1.9.0: открыть persistent terminal session (требует активного `connect`) |
| `terminalWrite` | `sessionId`, `data` | записать байты/строку в stdin сессии |
| `terminalInterrupt` | `sessionId` | локально: `SIGINT` process group; по SSH: сырой байт `\x03` в real PTY |
| `terminalClose` | `sessionId` | закрыть/убить сессию |

`newThread`, `resumeThread`, `forkThread` и `sendMessage` передают выбранную
`model`: строку либо `null` («по умолчанию»). Если старый клиент не передал
это поле, bridge использует модель профиля на момент подключения.

`sendMessage` также передает:

- `effort`: reasoning effort, например `xhigh`;
- `serviceTier`: model speed/service tier;
- native `UserInput[]`: text, image, localImage, mention, skill.

### Backend -> renderer

Типизировано union-типом `ServerMessage` в `src/types.ts`:

| `type` | Смысл |
|---|---|
| `connection` | `idle`, `connecting`, `connected` |
| `codexStatus` | внутренний lifecycle bridge |
| `threads` | страница thread list |
| `thread` | thread start/read/resume/fork result |
| `olderTurns` | предыдущие turns и nextCursor, дубликаты сообщений не добавляются |
| `steered` | уточнение принято; ошибка оставляет текст и не завершает задачу |
| `threadDeleted` | удаление/архивирование/восстановление в списке |
| `turn` | synchronous result start/compact/review |
| `notification` | любой app-server notification/request |
| `log` | stderr remote app-server |
| `codexCli` | checking/checked/updating/updated |
| `models` | динамический model catalog или fallback error |
| `interrupt` | результат interrupt |
| `error` | нормализуемая пользовательская ошибка; при отказе архивирования/восстановления передаётся `threadId` запроса |
| `accountRateLimits` | `AccountRateLimits \| null` + optional `error` (см. §8) |
| `skills` | с 1.6.0: `SkillsListResult \| null` + optional `error` |
| `mcpServerStatus` | с 1.7.0: `McpServerStatusResult \| null` + optional `error` |
| `terminalOutput` | с 1.9.0: `{ sessionId, data }` — инкрементальный chunk stdout/stderr |
| `terminalExit` | `{ sessionId, code }` — процесс завершился |
| `terminalError` | `{ sessionId, message }` — ошибка сессии (например spawn failure) |

Успешное архивирование или восстановление снимает ошибку того же действия
для того же чата, не закрывая ошибку другого чата или другой операции.

Ошибки чтения переписки и предыдущей страницы относятся к текущему
`viewId`. После загрузки или смены чата их баннер исчезает. У общих ошибок
свой баннер: повтор чтения не сбрасывает его или его диагностический отчёт.
Кнопка «Отчёт» сообщает об отказе буфера там, где её нажали (журнал или
баннер). Повтор собирает отчёт об исходной ошибке; сам текст отчёта не
попадает в состояние ошибки.

### Важный протокольный инвариант

App-server использует JSON-RPC-подобные JSON-объекты без обязательного
`jsonrpc: "2.0"`:

- `{ id, method, params }` — request;
- `{ id, result }` или `{ id, error }` — response;
- `{ method, params }` — notification.

Сообщение с `method` и `id` может быть server-initiated request, например
approval. Его нужно отобразить и ответить исходным `id`.

### Notification methods, которые UI обрабатывает явно

Task stream:

```text
thread/started
turn/started
thread/tokenUsage/updated
item/started
item/agentMessage/delta
item/plan/delta
item/commandExecution/outputDelta
item/completed
turn/completed
```

Server-initiated requests:

```text
item/commandExecution/requestApproval
item/fileChange/requestApproval
item/permissions/requestApproval
mcpServer/elicitation/request
```

Task-scoped stream events фильтруются по active thread/turn identity. Добавляя
новый stream method, нужно решить, является ли он task-scoped, обновляет ли
activity/tokens/files/commands и может ли прийти после переключения чата.

## 8. CodexBridge

`server/codexBridge.ts` — единственная точка app-server JSON-RPC.

### Запуск

Локально:

```text
codex app-server --listen stdio://
```

Удаленно:

```text
ssh -T [options] target "bash -lc '<preflight && cd project && codex app-server --listen stdio://>'"
```

После создания stdio transport:

1. `initialize` с `clientInfo` и `experimentalApi: true`;
2. notification `initialized`;
3. bridge status становится `ready`.

Каждый RPC request:

- получает монотонный ID;
- сохраняется в `pending`;
- по умолчанию имеет timeout 45 секунд;
- страницы истории имеют timeout 60 секунд;
- legacy fallback `thread/read includeTurns` имеет timeout 180 секунд;
- возобновление сессии (`thread/resume`) имеет отдельный timeout 180 секунд;
- resolve/reject происходит по response ID;
- при disconnect все pending requests отклоняются.

### Thread lifecycle

- `thread/list` фильтруется по `cwd` проекта.
- Источники: `cli`, `appServer`, `vscode`, `exec`.
- `thread/read includeTurns: false` читает метаданные, затем turn с компактным
  `itemsView: summary` читаются одной ограниченной страницей через
  `thread/turns/list`: 20 последних turn запрашиваются в `desc`, затем
  разворачиваются для показа по хронологии. UI не ждёт обхода всего архива;
  `thread/items/list` намеренно не используется, потому что промежуточные версии
  app-server отвечают `is not supported yet`.
  Старые версии app-server используют fallback
  `thread/read includeTurns: true`.
- Если summary page не содержит turns либо её turns не содержат ни одного
  отображаемого item (`userMessage`, `agentMessage`, `plan`,
  `commandExecution`, `fileChange`), bridge не считает это успешной загрузкой и
  повторяет совместимый `thread/read includeTurns: true` с увеличенным timeout.
  Этот fallback восстанавливает полную историю, но не заменяет обязательный
  `thread/resume` перед следующим `turn/start`.
- С 1.5.5: если `thread/turns/list` отвечает ошибкой вида "is not materialized
  yet ... unavailable before first user message" (свежесозданный thread без
  единого turn — самый частый случай открытия только что созданного нового
  чата), это не ошибка и не unsupported-method сигнал: `readThread` сразу
  возвращает `turns: []` без повторных запросов
  (`isUnmaterializedThreadError` в `codexBridge.ts`, покрыто
  `testUnmaterializedThreadOpensEmpty` в `scripts/test-codex-history.ts`). До
  этой правки такой thread не открывался и ошибка всплывала в UI как
  generic red banner.
- Курсор первой страницы сохраняется для кнопки «Предыдущие сообщения». Догрузка сохраняет положение чтения. Полный legacy-ответ не требует пагинации. UI может вернуть пользователя к последнему сообщению по кнопке, потоковый вывод не сбрасывает ручную прокрутку.
- Последний `turn/plan/updated` текущего хода хранится в памяти окна, даже
  пока открыт другой чат. При возврате видны его актуальные шаги и прежнее
  состояние раскрытия; план не виден в соседнем чате и сбрасывается для нового
  хода. Для восстановления при переключении не нужны опрос или повторный запрос плана.
- «Уточнить» отправляет текст через `turn/steer` без запуска нового turn. Ошибка совместимости не отправляет текст повторно. Проверка обновлений приложения ждёт загрузки сохранённых настроек.
- Обычное чтение summary-истории не прикрепляет runtime turn state.
- Чтение истории обновляет уже видимую строку, но не добавляет отсутствующий
  чат в боковой список. Поэтому архивный чат можно читать из Центра задач,
  не восстанавливая его. Создание или копирование по-прежнему может добавить
  новую строку в активный список без фильтра.
- Поэтому перед отправкой в старый thread обязательно выполняется
  `thread/resume`. Перед `turn/start` и `review/start` он использует
  `excludeTurns: true`: клиенту нужно подтверждение того же thread ID, а не ещё
  одна копия истории. Явный `resumeThread` по-прежнему возвращает историю.
  Старый CLI может проигнорировать поле; при явном отказе «unknown field
  excludeTurns» запрос повторяется без него. При таймауте повтора нет.
- Если thread отсутствует, `thread/start` создает новый.
- Затем `turn/start` передает cwd, model, approvals, sandbox policy, effort и
  service tier.

### Active identity

Bridge отслеживает:

- `activeThreadId` последнего созданного/возобновлённого чата;
- независимую пару `liveTurn: { threadId, turnId }` для работающего шага.

Открытие другого чата не меняет адрес остановки/уточнения. Пара устанавливается
при обработке RPC-ответа или `turn/started`, сбрасывается только после
`turn/completed` с совпадающим ID. Неполное событие не разблокирует очередь.

### Account rate limits (с 1.5.6)

`readAccountRateLimits()` вызывает нативный `account/rateLimits/read` (не
command-runner). Точная форма ответа проверена вживую против реального
app-server (`codex-cli 0.144.0`):

```ts
{
  rateLimits: {
    limitId: string;
    limitName: string | null;
    primary: { usedPercent: number; windowDurationMins: number | null; resetsAt: number | null /* unix seconds */ } | null;
    secondary: (той же формы) | null;
    credits: { hasCredits: boolean; unlimited: boolean; balance: string } | null;
    planType: string | null;
    rateLimitReachedType: string | null;
  };
  rateLimitsByLimitId: Record<string, тот же RateLimitEntry>;
}
```

Backend вызывает это best-effort сразу после успешного `connect` (fire-and-
forget, ошибка не прерывает подключение) и шлет `{ type: "accountRateLimits" }`.
Событие [`account/rateLimits/updated`](https://github.com/openai/codex/blob/main/codex-rs/app-server-protocol/schema/typescript/v2/AccountRateLimitsUpdatedNotification.ts)
обновляет доступные поля одного `limitId` и передаёт результат тем же
сообщением без нового запроса. Другое окно, план и данные других лимитов
не заменяются. Если ответ чтения пришёл позже события, он заполняет
недостающие поля, но не откатывает новые значения. Данные не переносятся
между подключениями.
В «Настройки → Сервер» клиент показывает каждое доступное окно из
`rateLimits.primary` и `rateLimits.secondary`: процент, точную длительность
в днях, часах и минутах и местное время сброса, если их передал CLI.
Если время сброса неизвестно, UI не подставляет дату. `0%` считается значением.
Достаточно одного окна, чтобы показать карточку; если окон нет или CLI не
поддерживает метод, карточки нет.
Типы — `AccountRateLimits`/`RateLimitEntry`/`RateLimitWindow`/`RateLimitCredits`
в `src/types.ts`. Не расширять эту секцию гаданием по `usage/read` (тоже
существует нативно, но отдает `dailyUsageBuckets` — большой массив без
инфраструктуры графиков в этом UI) без отдельного дизайн-решения.

### Skills (с 1.6.0)

`listSkills(forceReload = false)` вызывает native `skills/list` с
`{ cwds: [profile.projectPath], forceReload }`. Ответ — `SkillsListResult`
(`{ data: SkillsListEntry[] }`, каждый entry — `{ cwd, errors, skills }`) —
типизирован только в `src/types.ts` (server держит его как `unknown`, как и
`AccountRateLimits`, см. паттерн выше).

Composer: набор `@skill:` (не просто `@`, чтобы не конфликтовать с обычным
file-mention regex) триггерит lazy-fetch (`send({type:"listSkills"})` только
при первом использовании за подключение, дальше кэш результата), затем
клиентская фильтрация по подстроке в `name`/`shortDescription`/`description`.
При разрыве или смене проекта сбрасываются также ожидание и ошибка. Каталог
принимает только ответ на собственный `viewId` текущего профиля. При отказе
можно повторить загрузку кнопкой или закрыть и снова открыть упоминание;
пустой успешный результат не вызывает повторных запросов.
Выбор оборачивается в `ComposerAttachment{kind:"skill", path, text}` и на
отправке превращается в native `UserInput{type:"skill", name, path}`
(`attachmentToInput` в `App.tsx`) — тот же shape, что уже был определён в
`UserInput` union для skill mentions до этой фичи, просто раньше никто его не
конструировал. `/skills` slash-команда теперь вставляет `@skill:` в composer
вместо отправки canned-промпта.

### MCP server status (с 1.7.0)

`listMcpServerStatus()` вызывает native `mcpServerStatus/list` с pagination
(`cursor`/`nextCursor`, аналогично `listModels()`), `detail: "full"`. Ответ —
`McpServerStatusResult` (`{ data: McpServerStatusEntry[] }`), каждый entry:
`{ name, authStatus, tools: Record<string, McpToolInfo>, resources[],
resourceTemplates[], serverInfo? }`.

Это **дополняет**, не заменяет, старый text-shim `inspectMcpServers()`
(`codex mcp list` через shell, см. `/api/codex/mcp` в §6): некоторые
коннекторы (пример: встроенный `codex_apps` plugin-runtime) видны только через
RPC и отсутствуют в текстовом выводе команды. UI (панель MCP в `App.tsx`)
строит объединённый список по имени сервера — `Set` имён из обоих источников,
для каждого matching RPC entry показывает auth-статус/кол-во tools и
resources/версию, для остальных — старый текстовый статус. Кнопки
"Войти"/"Удалить" по-прежнему шлют shell-команды (`mcp login/remove`) — RPC не
даёт mutating methods для этого.

Длинные имена в панели MCP переносятся по ширине колонки и видны целиком.
Доступные имена кнопок «Войти» и «Удалить» включают имя своей строки.

Если native проверка не удалась, панель поясняет, что живой статус
недоступен, и сохраняет строки конфигурации CLI. Пустой список CLI в этом
случае не считается доказательством отсутствия серверов. Успешный повтор
снимает сообщение, а новый отказ не оставляет прежние auth/инструменты.
Ответы прежнего запроса не заменяют результат текущего. Проверка:
`node scripts/test-ui.mjs --only=mcp-runtime-status`.

Закрытие панели, повторное открытие и смена проекта делают старый HTTP-ответ
недействительным. Дополнительный WS-статус содержит тот же `viewId`, что и
запрос панели. Этот счётчик не меняет выбранный чат и его `viewId`.

### Sandbox mapping

| Profile mode | App-server policy |
|---|---|
| `danger-full-access` | `{ type: "dangerFullAccess" }` |
| `read-only` | `{ type: "readOnly", networkAccess: false }` |
| `workspace-write` | writable root = project, network enabled |

Параметры `thread/start/resume` и `turn/start` отличаются: turn получает
нормализованный object `sandboxPolicy`, thread — profile-level sandbox value.

## 9. SSH и локальное выполнение

Есть две SSH-ветки:

### Ключи, agent, `~/.ssh/config`

Используется системный `ssh`:

- `-T`;
- `BatchMode=yes`;
- `ServerAliveInterval=30`;
- `ServerAliveCountMax=3`;
- optional port и identity file.

Преимущество: используется native OpenSSH config, agent, known_hosts и proxy
настройки пользователя.

### Password

Используется библиотека `ssh2`:

- пароль читается backend из safeStorage или передаётся из памяти окна, если его не удалось сохранить;
- connect timeout 20 секунд;
- keepalive каждые 30 секунд, максимум 3 пропуска;
- команды идут через `client.exec("bash -lc ...")`.

Текущий риск: password-ветка не задает явный `hostVerifier`; это следует
считать security debt, а не гарантией строгой host-key verification.

### Shell execution

- Общий timeout shell command: 180 секунд.
- Все команды проекта сначала переходят в `profile.projectPath`.
- `codex app-server` получает `NO_COLOR=1`.
- Путь `~` корректно сохраняется в remote shell и раскрывается локально.
- `sshTarget` запрещает whitespace/control separators.

### Локальные проекты на Windows

- Инструменты проекта построены на POSIX shell, поэтому локальные команды на
  Windows выполняются через Git Bash. Поиск: `CODEX_REMOTE_BASH`, стандартные
  пути Git for Windows, затем `where.exe bash.exe` (кроме WSL-обертки в
  `System32`). Если bash не найден, backend возвращает явную ошибку с
  инструкцией установить Git для Windows.
- Локальный запуск `codex app-server` на Windows резолвит npm-шим
  (`codex.cmd`/`codex.bat`) через `where.exe` и запускает его через
  `cmd.exe /d /s /c` с verbatim-аргументами; `.exe` запускается напрямую.
- Renderer добавляет `platform-win|mac|linux` класс: на Windows/Linux
  титлбар не резервирует место под macOS traffic lights, а справа оставляет
  зону системных window controls. Тема title-bar overlay синхронизируется с
  темой приложения через IPC `codex-remote:set-theme` (guarded by
  `isTrustedRenderer`).

### Persistent terminal sessions (с 1.9.0)

Отдельный, не связанный с `runProfileCommand`, механизм в `remoteExec.ts`:
`openTerminalSession(sessionId, profile, secrets, callbacks)` +
`writeTerminalSession`/`interruptTerminalSession`/`closeTerminalSession`.
Отличие от one-shot `runProjectQuickCommand` (§6, `/api/project/command`):
сессия не имеет timeout, живёт до явного `close`/disconnect, вывод стримится
инкрементально через callbacks (`onData`/`onExit`/`onError`), а не
буферизуется целиком до `close` события процесса.
С 1.11.54 и в терминале, и в разовых командах stdout и stderr независимо
декодируются как потоки UTF-8: граница порции вывода может проходить внутри символа.

Три independent-реализации в зависимости от `profile.mode`/auth, у каждой
свой `TerminalSessionHandle` (`write`/`interrupt`/`close`) в module-level
`Map<sessionId, handle>`:

1. **Local** (`profile.mode === "local"`): `spawn("bash")` (Windows: тот же
   `findWindowsBash()`, что и у `runLocalCommand`) без выделения PTY —
   намеренно, чтобы не тащить `node-pty` (нативная пересборка под 6
   electron-builder таргетов: mac/win/linux × x64/arm64 — риск для build
   pipeline, который явно и так исключает нативные модули типа
   `cpu-features`/`nan` из упаковки, см. §22). Следствие: нет readline-echo
   команд от самого bash (стрелки/история недоступны так же, как в реальном
   терминале), а `interrupt()` не может послать control-byte — вместо этого
   шлёт `SIGINT` всей process group (`process.kill(-child.pid, "SIGINT")`,
   spawn с `detached: true` на non-Windows). Практическое следствие: "Стоп"
   убивает весь bash-процесс сессии целиком (non-interactive bash не
   переживает SIGINT сам по себе), а не только текущую foreground-команду —
   после этого UI сам предлагает "Новая сессия" (см. §15).
2. **SSH + password**: `ssh2` `Client.shell({term: "xterm-256color"})` —
   настоящий remote PTY, поэтому `interrupt()` пишет буквальный байт `\x03`
   в stream, который remote tty driver превращает в SIGINT как в обычном
   терминале.
3. **SSH + key/agent** (нет password secret): `spawn("ssh", ["-tt", ...])` —
   форсирует remote PTY через системный ssh точно так же, `interrupt()` тоже
   шлёт `\x03`.

WS-протокол — см. §7 (`terminalOpen/Write/Interrupt/Close` ->
`terminalOutput/Exit/Error`). Один активный session per WS-соединение
(`server/index.ts`: `connectedProfile`/`connectedSecrets`/`terminalSessionIds`
в closure `wss.on("connection", ...)`), закрывается вместе с bridge в
`closeBridge()`. Требует, чтобы `connect` уже прошёл успешно — терминал не
может открыться до выбора и подключения проекта.

Клиент (`App.tsx`, `terminalSession` state) — не полноценный terminal
emulator: вывод рендерится в `<pre>`, поддерживаемые стили SGR отображаются
через span; прочие управляющие последовательности фильтруются при приёме.
Фильтр держит состояние только текущей сессии, поэтому граница WebSocket
не меняет цвет и не раскрывает заголовки OSC. Для SGR сохраняется до 128
символов параметров, тело других управляющих строк отбрасывается по мере
поступления, до завершителя (для OSC — BEL или ST, см. [форматы xterm](https://invisible-island.net/xterm/ctlseqs/ctlseqs.html)).
Новая сессия начинает вывод без прежнего стиля.
Поддерживаются базовые цвета текста, жирность, приглушение, курсив и
подчёркивание с отдельными сбросами. Параметры расширенного цвета читаются
группой, включая формы с `;` и `:`; расширенный цвет текста заменяется
цветом по умолчанию. Проверка: `node scripts/test-ui.mjs --only=terminal-input`.
Лимит буфера — 200 000 символов, при переполнении отбрасывается начало.
Новый вывод прокручивается автоматически только если перед его добавлением
пользователь находился у нижнего края. Область вывода доступна с клавиатуры:
PageUp/PageDown прокручивают текст, End возвращает слежение за концом.
Локальное клиентское echo набранной команды (`$ команда`) добавляется вручную
только для `profile.mode === "local"` — SSH-сессии получают echo от самого
remote PTY, дублировать его не нужно.

Скрытие панели не закрывает сессию: повторное открытие, в том числе через
палитру, показывает тот же вывод без нового `terminalOpen`. Окно хранит
позицию чтения текущей сессии, пока панель скрыта. Если читали с конца,
панель покажет новые строки; если начало буфера за это время было отсечено,
для позиции чтения показывается начало уцелевшего вывода. При открытии
фокус получает область вывода. Если при скрытии фокус был в панели,
он возвращается в редактор чата или в «Команды», когда редактор недоступен.
Проверка: `node scripts/test-ui.mjs --only=terminal-viewport,terminal-session-close`.
При явном «Завершить сессию» панель остаётся открытой, сообщает об отсутствии
активной сессии и оставляет фокус на «Новая сессия». Удержание Enter и
двойной клик не запускают новую сессию. После смены
подключения старая сессия больше не принимает ввод. У каждого проекта своя
строка и история до 100 команд только в памяти окна. Стрелка вниз после
последней записи возвращает незавершённую строку. Удаление проекта очищает
эти данные.

## 10. Codex CLI preflight, установка и обновление

Перед `connect` backend выполняет быстрый preflight:

- ищет команду из `profile.codexBin` (по умолчанию `codex`) в shell проекта;
- запускает найденную команду с `--version`;
- отличает `missing` от `broken`;
- broken включает случай отсутствующего platform optional package.

Если исполняемый файл найден, «Проверить проект» определяет статус CLI по
коду выхода `--version`; при ошибке показывает код, а не «OK». Проверка
`app-server --help` независима. При отказе подключения баннер и карточка
показывают одну причину для выбранного компьютера или сервера. Отсутствие
платформенного пакета указывается только при соответствующей ошибке wrapper.
Если не найдена нестандартная команда, диагностика указывает на поле
«Команда Codex». Действие в чате и настройках открывает параметры проекта
с фокусом на поле. После исправления пользователь подключается заново.
Проверка: `node scripts/test-ui.mjs --only=cli-command-recovery,cli-diagnostics`.

Полная проверка дополнительно получает latest npm version.

Команда установки выбирается:

1. `profile.updateCommand`, если задана;
2. глобальный `preferences.defaultUpdateCommand`.

Текущий default:

1. пробует официальный `install.sh`;
2. если `codex --version` не работает, определяет OS/architecture;
3. явно устанавливает npm wrapper и platform package;
4. повторно запускает `codex --version`.

Нельзя менять этот flow без проверки минимум трех состояний:

- CLI отсутствует;
- CLI установлен и актуален;
- wrapper есть, platform binary отсутствует.

## 11. Persistence и владение данными

### Backend store

Root по умолчанию:

```text
~/.codex-remote-console/
```

Для тестов можно переопределить:

```text
CODEX_REMOTE_CONSOLE_HOME=/tmp/isolated-store
```

`profiles.json` хранит:

- `profiles`;
- `preferences`;
- `threadMetadataByProfile` и `threadOrders`;
- `threadMetadata` для старых записей, ещё не привязанных к проекту.

Запись:

- directory mode `0700`;
- file mode `0600`;
- изменения сериализованы через mutation queue;
- используется temporary file + atomic rename.

### Secret store

`secrets.json` хранит только:

- base64 ciphertext от Electron `safeStorage.encryptString`;
- для новых записей — отпечаток SSH-назначения (режим, пользователь/хост и порт);
- timestamp;
- profile ID.

Список проектов группируется по тому же назначению. Явно заданный SSH-порт
виден в заголовке группы и доступном имени строки; подсказка содержит также
полный путь. Отсутствие явного порта не трактуется как 22: порт может задать
алиас или SSH-конфигурация. Выбор и подключение по-прежнему используют ID профиля.

Plaintext password не должен попадать в JSON, log, export или error report.
Подтверждение формы проекта записывает непустой новый пароль через отдельный
секретный endpoint, после получения ID профиля. На каждый символ запросов нет.
Если пользователь продолжил править форму во время сохранения, ответ относится
только к отправленным значениям. Форма остаётся открытой до явного сохранения
новых правок; после первого успешного POST повторное сохранение использует PATCH
того же профиля. Отказ не сбрасывает введённые значения.
Пустое поле не перезаписывает секрет; при смене назначения или удалении профиля
прежний секрет забывается. Новый проект из шаблона не наследует пароль.
Секреты записываются последовательно с атомарной заменой файла. Они не
возвращаются в форму. Обзор каталогов может использовать сохранённый пароль
только для совпадающего назначения существующего профиля.

Если safeStorage недоступен (включая browser-only/dev или Linux basic_text),
при сохранении показывается предупреждение: новый пароль остаётся в памяти окна,
не записывается открытым текстом и не перезаписывает предыдущий секрет для
того же назначения. После восстановления хранилища запись можно повторить в
«Настройки → Сервер». Запросы с временным паролем из окна передают также
`passwordEndpoint`: backend отказывает, если назначение в профиле успело измениться.
«Настройки → Сервер» показывает текущую проверку хранилища или её отказ
без прежней отметки о пароле. Удаление недоступно без подтверждённого
статуса, а «Статус» можно нажать ещё раз с клавиатуры после сбоя.
Форма SSH-проекта тоже сначала показывает проверку. Пояснение о шифровании
появляется только при подтверждённой доступности хранилища; обновление
пояснения не меняет фокус поля.
Renderer ждёт ответ не больше 15 секунд и не применяет старый ответ после
смены назначения или подтверждённой записи/удаления. Для этого сценария
`node scripts/test-ui.mjs --only=secret-status,profile-secret-hint` подменяет запросы статуса.
После сборки `npm run test:profile-password` проверяет
сохранение и вход после перезапуска с изолированным Electron и локальным тестовым SSH.

### Состояние renderer

Ключи:

| Key | Содержимое |
|---|---|
| `codex-remote-workspace-state` | tabs, per-chat drafts, task center |
| `codex-remote-ui-state` | выбранный профиль, поиск и карта последних выбранных чатов `lastThreadByProfile` |
| `codex-remote-active-task` | recovery hint незавершенной задачи |
| `codex-remote-recent-project-paths` | последние папки |
| `codex-remote-sidebar-collapsed` | состояние sidebar |
| `codex-remote-sidebar-width` | выбранная ширина развёрнутой панели, 240–340 px |

`workspaceState` имеет schema version `1` и лимиты:

- tabs: 40 при чтении, UI обычно сохраняет последние 12;
- drafts: 250;
- tasks: 500;
- draft: 200 000 символов;
- task summary: 20 000 символов.

Карточка задачи показывает проект и связанный чат. Известное имя чата
записывается в необязательное `chatTitle` (до 500 символов), чтобы оно
было доступно после перезапуска и до подключения. Имя обновляется по
списку или истории того же профиля, без отдельного запроса и без изменения
порядка задач. Локальное переименование имеет приоритет. Старые записи
без известного имени показывают короткий ID; схема остаётся версии `1`.

Данные проходят sanitize при чтении и записи. Во время ввода изменения
workspace сохраняются с задержкой 160 мс. При скрытии страницы или
`pagehide` или `beforeunload` ожидающая запись передаёт последний снимок, включая
очистку текста; повторное событие без новых правок не пишет его ещё раз.
Это не гарантирует сохранение при аварийном завершении процесса.

### Кто владеет историей

- Полная история threads/turns принадлежит Codex в `$CODEX_HOME` целевой
  машины.
- Codex Remote не копирует ее в `profiles.json`.
- Локально сохраняются только UI metadata, drafts, tabs и summaries.

### Сохранение между запусками

В браузере эти ключи остаются в localStorage текущего origin. В Electron с
1.11.66 ими владеет main process: в каталоге `userData/renderer-state` по
одному приватному файлу на ключ (на POSIX каталог 0700, файлы 0600).
Порт backend по-прежнему случайный. Renderer получает подтверждение изменения
в памяти; main объединяет частые изменения за 200 мс, пишет вне UI-потока с
атомарной заменой и завершает ожидающие записи при штатном выходе. Значение
ограничено 5 Ми символов на ключ. Состояние не выдаётся по HTTP и не входит
в экспорт профилей. Для нового ключа можно перенести значение из localStorage
только текущего origin. Удалённое значение не восстанавливается из старой
копии; данные прошлых случайных портов не сканируются. Проверка двух запусков
на разных портах с последней правкой и очисткой: `npm run test:native-drafts`
на готовой сборке.

С 1.11.67 каждый renderer сохраняет свои изменения относительно последнего
собственного снимка. Main принимает запись рабочего состояния только на
ожидаемую ревизию. При конфликте окно читает новую ревизию и переносит лишь
изменённые записи черновиков, вкладок и задач; старый снимок второго окна не
откатывает чужой текст или его очистку. При открытии чата берётся актуальный
сохранённый черновик, если у окна нет ещё не сохранённой правки этого ключа.
Ревизии в памяти main, формат файла не меняется. Это не совместное посимвольное
редактирование одного черновика.

Каретка и выделение черновика сохраняются отдельно по проекту и чату
только в памяти текущего окна. При возврате позиция восстанавливается,
если текст не изменился. Эти данные не синхронизируются между окнами и
не записываются при перезапуске.

## 12. Profiles и preferences

### `CodexProfile`

Ключевые поля:

```ts
{
  id;
  name;
  mode: "ssh" | "local";
  sshTarget;
  port?;
  identityFile?;
  projectPath;
  codexBin;
  model?;
  approvalPolicy;
  sandboxMode;
  updateCommand?;
  quickCommands?;
  createdAt;
  updatedAt;
}
```

В профиле допускается до 20 разных быстрых команд: внешние пробелы, пустые
строки и повторы не учитываются. Форма сохраняет ввод при превышении лимита;
POST/PATCH и импорт отклоняют такой профиль без частичной записи.
В «Командах проекта» кнопка запуска удерживает фокус во время запроса,
повторный запуск заблокирован, Escape по-прежнему закрывает панель.

Дефолты нового проекта:

- `codexBin = "codex"`;
- `approvalPolicy = "never"`;
- `sandboxMode = "danger-full-access"`.

Это сознательно близко к `codex --yolo`; изменение defaults является
security/product decision.

### `AppPreferences`

Содержит:

- theme `system/light/dark`;
- custom accent, connection и user-message colors;
- interface style;
- reasoning level и speed;
- animations и compact mode;
- auto-check CLI/app updates;
- auto-refresh history;
- Enter-to-send;
- completion notifications: заголовок различает успех, ошибку и прерывание
  совпавшего хода; в тексте только название исходной задачи. Техническая
  причина ошибки, если она есть, остаётся в приложении;
- diagnostics, timer, token usage;
- app release channel;
- `showTokenUsage` default с 1.5.6 — `false` (в `App.tsx` и продублированный
  default в `server/profiles.ts`, менять синхронно). Токены не показываются
  ни в task-status bar, ни в task-summary card в ленте, пока пользователь сам
  не включит «Показывать токены задачи» в Settings -> Поведение. Inspector-
  панель и Timeline-панель — исключение: это отдельные detail-панели,
  которые пользователь открывает явно, там токены показываются всегда,
  независимо от этого preference;
- history limit 10..300;
- default CLI update command.

Preferences нормализуются на backend. Custom colors принимаются только как
`#RRGGBB`.

В «Ходе работы» и инспекторе время, токены и статус относятся к задаче
открытых проекта **и** чата: во время её выполнения берётся живое состояние,
после — итог совпадающего turn или сохранённая запись workspace. Завершённое
время не тикает и не зависит от исчезновения краткой полосы статуса. Чужие
фоновые события учитываются для их задачи, но не попадают в открытую ленту.
Общий журнал приложения доступен отдельно, через «Журнал событий».
У каждой записи свой идентификатор в памяти окна. Новые строки сверху
не заменяют уже видимые DOM-узлы: при чтении в середине остаётся та же
строка, а у верхнего края сразу видны новые события. Лимит — 80 записей.

Команда «Сжать» в меню строки и `/compact` резервируют один и тот же слот
выполнения до отправки запроса. Пока выполняется сжатие А, Б остаётся
доступным для черновика и не предлагает очередь А. Индикатор, ошибка и
результат находятся у строки А. Отказ сопоставляется по `viewId`, а успешное
завершение — по терминальному событию соответствующего turn, не по пустому
ответу RPC. Разрыв связи снимает резервирование.

`interfaceStyle` сохраняется и отображается в settings, но на момент среза не
добавляет отдельный class к root и фактически не меняет интерфейс. Не
расширять этот dead setting новыми значениями без реального применения или
миграции.

### Import/export

Bundle schema version `1`:

- максимум 100 проектов;
- не содержит IDs/timestamps;
- не содержит passwords;
- дубли `mode + sshTarget + projectPath` пропускаются.

## 13. Project path confinement

Read APIs принимают только project-relative paths:

- пустой/`.` означает root;
- absolute Unix/Windows/UNC paths запрещены;
- `..`, NUL и backslash escape запрещены;
- remote shell вычисляет physical realpath;
- resolved path обязан находиться внутри physical project root;
- symlink, ведущий наружу, отбрасывается.

Confinement применяется к:

- tree;
- file preview;
- file search;
- selected diff paths;
- Git path operations.

`readProjectFile`:

- проверяет regular file;
- отличает двоичные данные от текста, даже если весь текст состоит из переводов строк;
- возвращает максимум 120 000 байт, не разрезая символ UTF-8 (для этого читает до трёх дополнительных байт);
- сохраняет начальные пустые строки, отступы, CRLF и текст, похожий на служебный разделитель;
- помечает `truncated`.

`searchProjectFiles` (поиск по имени файла):

- предпочитает `rg --files`;
- fallback на `find`;
- исключает `.git`, `node_modules`, `dist`, `build`, venv и pycache;
- возвращает до 30 совпадений.

`searchProjectFileContents` (с 1.8.0, поиск по содержимому — тот же
`projectConfinementPrelude`, что и остальные project-tools команды):

- использует `rg` или, при его отсутствии, `grep -rI` для поиска по текстовым
  файлам без учёта регистра. Запрос экранирован как литерал; в вывод попадает
  совпадение с контекстом до 8 символов слева и 80 справа, а не начало строки;
- оба варианта исключают `.git`/`node_modules`/`dist`/`build`;
- не следует symlinks (default-поведение `rg`/`grep` без `-L`/`--follow`) —
  этого достаточно для confinement содержимого без дополнительной
  `project_safe_file` проверки на каждый match (в отличие от
  `searchProjectFiles`, который валидирует каждый filename explicitly);
- на хосте проекта оставляется по одному фрагменту на строку, до 200 строк
  на запрос. `rg` и `grep` отделяют путь от номера строки нулевым байтом,
  поэтому двоеточия внутри имени не разбивают путь. Полные строки
  сравниваются с превью целиком; для ограниченной
  выдержки (`excerpt: true`) проверяется наличие исходного фрагмента на этой строке.

UI (`FilePanel` в `App.tsx`) показывает это как вкладку "Содержимое" рядом с
обычным поиском по имени файла; клик по совпадению открывает файл с
line-numbered рендером (`<pre className="file-preview-content lined">`,
построчные `<div data-line>`). Выделение и прокрутка применяются только к доступной
строке с тем же текстом. Если строка за границей превью, обрезана, изменилась
или исчезла, показываются причина и исходный фрагмент из поиска. Начало файла
можно раскрыть без дополнительного запроса.

Совпадение относится к конкретной выдаче. Смена или очистка запроса и
повторный поиск тем же текстом снимают активную отметку. Уже открытый
файл сохраняет позицию и получает пометку о предыдущем поиске. Позднее
чтение отменённого результата не открывает его в новой выдаче.
Проверка с локальным файлом: `node scripts/test-ui.mjs --only=match-query-ownership`.

При ширине окна до 520 CSS px (в том числе при увеличении масштаба)
предпросмотр в «Файлах проекта» размещается под деревом. Длинный список
файлов прокручивается в своей области; порядок обхода клавишей Tab
не меняется. В широком окне дерево и предпросмотр стоят рядом.

При изменении этой области обязательны negative tests для:

- `/etc/passwd`;
- `../outside`;
- symlink наружу;
- path с shell metacharacters;
- Git pathspec option injection.

## 14. Git, checkpoints и `AGENTS.md`

### Git workflow

Кнопки файлов в ответе и «Деталях задачи» открывают diff выбранного пути.
При совпадении имён подписи включают различающиеся папки. При наведении,
фокусе с клавиатуры и в доступном имени есть полный путь. В сообщениях
fileChange renderer использует структурированные пути, а не разбирает подпись
на слова. Общее действие «Изменения» по-прежнему показывает весь проект.

При явном выборе одного обычного неотслеживаемого файла до 120 000 байт
и 2 000 строк Git сравнивает его с `/dev/null` без изменения индекса.
Пути в patch отсчитываются от корня репозитория, даже если проект открыт
в подпапке. Каталоги и ссылки не обходятся; игнорируемые файлы не
включаются. Общий patch по-прежнему содержит лишь изменения отслеживаемых
файлов. Если в общем статусе есть `??`, над patch есть пояснение об
исключении этих файлов, связанное с кнопкой копирования. Оно отображается
и при непустом patch. Если скопировать нечего, кнопка недоступна.

`ProjectWorkbench` поддерживает:

- porcelain v2 status;
- branch/upstream/ahead/behind;
- branches;
- stage/unstage выбранных paths;
- commit;
- push с вычислением upstream.

Панель не расширяется по содержимому. В Git длинные имена веток
переносятся, тип и счётчики расхождения идут под именем. У текущей ветки
есть подпись «Текущая». Вкладки и фокус не уезжают за левый край при
прокрутке к «Веткам». Проверка с временным Git-репозиторием:
`node scripts/test-ui.mjs --only=git-branches-zoom`.

Подтверждение Push фиксирует имя исходной ветки при открытии. Backend
отклоняет запрос без имени и сверяет его с текущей веткой до отправки.
При несовпадении UI обновляет Git-статус и ждёт нового согласия. Источник
refspec — полное `refs/heads/<подтверждённая ветка>`, а не подвижный `HEAD`.
Это согласие на ветку, не на конкретный хеш коммита.
«Отмена» и Escape возвращают фокус к кнопке Push без запроса отправки.

Если в ветке ещё нет коммитов (`branch.oid === null`), Push недоступен
с пояснением. Backend повторяет эту проверку до выбора remote. Добавление
файлов в индекс и первый коммит доступны как обычно. Вне ветки
(`branch.head === "(detached)"`) панель показывает хеш коммита и объясняет,
что для Push надо создать ветку или переключиться на существующую.
Кнопка обновления статуса сохраняет фокус во время запроса. Проверка:
`node scripts/test-ui.mjs --only=git-first-commit`.

Paths валидируются и передаются как literal pathspec/после `--`.
Commit message ограничено 16 KiB и проверяется на control characters.

### Non-destructive checkpoint

Перед задачей UI пытается создать hidden checkpoint:

1. Создается временный `GIT_INDEX_FILE`.
2. В него читается HEAD или пустое дерево.
3. `git add -A -- .` добавляет tracked и неигнорируемые untracked files.
4. Создается commit-tree, не меняющий branch, настоящий index или worktree.
5. Commit сохраняется в:

```text
refs/codex-remote/checkpoints/<timestamp>-<uuid>
```

Checkpoint не является backup ignored files и не заменяет remote repository.

### Root `AGENTS.md`

Чтение/запись защищены:

- только regular file, symlink запрещен;
- максимум 128 KiB;
- SHA-256 revision;
- lock directory;
- temporary file + atomic move;
- optimistic concurrency через `expectedRevision`;
- конфликт возвращает HTTP 409.

Если меняется редактор инструкций, нельзя убирать revision check: иначе два
окна могут молча перезаписать изменения друг друга.
Сохранение кнопкой или Cmd/Ctrl+S оставляет каретку в редакторе. Во время
запроса поле доступно для выделения и копирования, но не для ввода. Ответ
не управляет фокусом: если пользователь перешёл на другую вкладку, он остаётся там.
При отмене закрытия или перечитывания из вкладки инструкций фокус после
закрытия предупреждения возвращается в тот же редактор без сброса выделения.
Кнопка «Продолжить редактирование» ведёт в инструкции даже из другой вкладки;
Escape из предупреждения в другой вкладке возвращает к исходному контролу.
При уходе на соседнюю вкладку окно запоминает выделение и прокрутку редактора.
Они восстанавливаются для того же проекта и текста, без записи в AGENTS.md.
В шапке «Инструкций» имя файла и краткая ревизия стоят на отдельных строках
рядом с иконкой; кнопка перечитывания остаётся справа.

## 15. Frontend state machine

`src/App.tsx` — крупный orchestration component. Он владеет:

- profiles и connection state;
- threads, active thread и messages;
- WebSocket transport;
- model catalog, reasoning и speed (при выборе опции или Escape внутри меню
  фокус возвращается на кнопку «Модель и режим ответа» рядом с редактором.
  Если обновление каталога удаляет текущую опцию, фокус остаётся в её
  разделе меню; при этом выбор модели не меняется);
- composer, native inputs и attachments;
- task state, queue, timers и token counters;
- approval queue;
- reconnect/recovery;
- dialogs/panels;
- local workspace state.

Таймер рабочей задачи обновляет только отображаемые метки времени
(`src/ElapsedTime.tsx`, `src/visibleClock.ts`). Все метки окна делят один
секундный таймер. При выключенной настройке «Показывать время задачи»
метка не монтируется и в панели «Ход работы». Панель по-прежнему показывает
статус и токены независимо от таймера. Строка под чатом и «Ход работы»
используют один заголовок состояния: успех, ошибка и остановка различаются
текстом и формой значка. В скрытом окне и без подписчиков таймер остановлен. Значение
пересчитывается по часам при возврате в окно. История чата не рендерится ради
обновления секунд. После завершения уведомление скрывает один `setTimeout`;
WebSocket, ответы и подтверждения от видимости окна не зависят.

Компонент имеет размер порядка нескольких тысяч строк и дублирует часть React
state в `useRef` для WebSocket callbacks. Ref-пары защищают от stale closures,
но любое изменение должно проверять, что state и соответствующий ref
синхронизируются одним lifecycle.

### Connection lifecycle

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> connecting: click project
  connecting --> connected: preflight + initialize succeed
  connecting --> idle: error or manual cancellation
  connected --> idle: manual disconnect
  connected --> idle: bridge/socket close
  idle --> connecting: auto reconnect when eligible
```

При выборе проекта UI:

- очищает active thread/messages;
- сбрасывает busy identity и model list на fallback;
- отправляет `connect`;
- backend выполняет CLI preflight;
- после bridge ready присылает models и history.

Во время прямого подключения «Отменить подключение» возвращает UI к
выбору проекта. Если подключение начали с клавиатуры на строке проекта,
фокус переходит на отмену и остаётся доступным после её нажатия.
Удержание Enter не выполняет встречное действие. Автоматический повтор
по-прежнему останавливается своей кнопкой в баннере. Проверка на локальных
подставных CLI: `node scripts/test-ui.mjs --only=connect-cancellation,transport-recovery`.

При обычном подключении восстанавливается лишь последний выбранный чат
этого проекта, если он есть в полученном списке и не скрыт. У нового
проекта переписка не читается до выбора пользователя. Закрытие вкладки,
архивирование, удаление и локальное скрытие очищают совпадающую запись
только своего проекта. Старый общий `activeThreadId` переносится только
если владельца подтверждает активная сохранённая вкладка; при неоднозначности
интерфейс ждёт явного выбора, не удаляя переписки или черновики.

### Thread history

1. Sidebar получает `thread/list`.
2. Выбор другого чата ставит индикатор загрузки и отправляет `readThread`.
   Повторный выбор той же строки во время загрузки или чтения ничего не
   перечитывает. В меню открытого чата есть «Обновить историю», а после
   ошибки — «Повторить загрузку». Оба действия сохраняют текст черновика.
3. Turns преобразуются в messages.
4. `dedupeThreadItems()` удаляет app-server ghost duplicate user message на
   границе соседних turns. Совпадение содержимого при разных ID считается
   таким дублем только на конце успешно завершённого хода. После прерывания
   или ошибки повторный вопрос с новым ID — отдельная отправка.
5. Следующее сообщение в old thread вызывает bridge `resumeThread`.

«Новый диалог» допускает один ожидающий `newThread` на подключение. Ответ
с его `viewId` передаёт новому чату текст, вложения и незаконченные чтения
файлов из заготовки проекта. Поздний ответ после перехода в другой чат
закрепляет черновик за созданным ID, но не переключает экран. Отказ оставляет
заготовку для повтора; следующее успешное создание не дублирует её.

Thread presentation:

- local title/pin/hidden берутся из thread metadata;
- в списке полное отображаемое имя чата доступно до открытия: мышью через
  штатную подсказку строки, с клавиатуры — переносом названия в фокусе Tab.
- группы «Сегодня», «Вчера», «На этой неделе» (2–6 дней назад) и «Ранее»
  вычисляются по разности местных календарных дат, а не по длительности
  суток в часах; дата для сравнения одна на весь список. Видимое окно
  ждёт ближайшей местной полуночи одним таймером без периодического опроса.
  В скрытом окне ожидание отменяется. При возврате фокуса, видимости или
  показе страницы дата сверяется заново. Смена даты не запрашивает список
  с сервера и не перечитывает чат;
- pinned сортируются отдельно;
- Закрепление меняется сразу; PATCH одного чата идут последовательно до
  последнего выбранного значения. Разные чаты сохраняются независимо.
  Отказ возвращает только флаг этого чата к подтверждённому значению.
  Ожидание и ошибка показаны в его строке, повтор не сбрасывает чужих ошибок.
- Ручная сортировка хранится в `profiles.json → threadOrders[profileId]` (отдельные
  списки идентификаторов `recent` и `pinned`). GET `/api/thread-metadata` также
  возвращает `threadOrders`. Перемещение работает на основном списке вне поиска
  и архива: drag-and-drop, контекстное меню или Alt+↑/↓ на строке чата. Оно не
  меняет даты, закрепление или историю на сервере. Во время перетаскивания
  линия вставки следует за строкой под указателем при прокрутке списка или
  сайдбара; слушатель прокрутки отключается после завершения жеста. После первого переноса обычных
  чатов группы дат заменяются на «Мой порядок», новые чаты появляются вверху.
  В меню можно вернуть сортировку своей группы по дате.
  Пока сохраняется порядок, повторная перестановка недоступна только в этом
  проекте. Состояние сохранения и отказ видны рядом с его списком чатов.
  Удачная повторная попытка снимает ошибку сортировки, не затрагивая чат.
- Поиск дополняет серверный ответ совпадениями по локальному названию из
  последней обычной страницы текущего проекта и состояния архива (размер
  задаётся `historyLimit`). Вне подключения поиск отключён. В настройках ввод
  лимита остаётся черновиком до Enter или ухода из поля; пустое, дробное и
  выходящее за 10–300 значение не отправляется и не затирает сохранённый лимит.
  После подтверждения очереди сохранений изменившийся лимит обновляет
  список подключённого проекта без повторного чтения или закрытия чата.
  При активном поиске обновляются базовая страница для локальных имён и
  текущий запрос в выбранном состоянии архива. Отказ сам по себе не запускает
  обновление; успешный повтор применяет лимит. Проверка:
  `node scripts/test-ui.mjs --only=history-limit-refresh`.
- Архивирование, восстановление и удаление меняют список после ответа Codex.
  Если архивирование или восстановление убирает строку, на которой всё ещё
  есть фокус, он переходит к соседнему чату, а в пустом списке — к поиску.
  Фокус за пределами удаляемой строки не меняется.
  Пока подтверждённое удаление выполняется, его статус виден в строке чата,
  второе подтверждение того же удаления недоступно. После отказа можно
  повторить с новым подтверждением; сообщения об ошибках других чатов остаются.
  При отказе чат остаётся на месте с видимой ошибкой. Отдельное локальное
  скрытие недоступного чата не удаляет его на сервере: строка скрывается
  только после подтверждения локального PATCH. Пока он выполняется, повтор
  заблокирован. Отказ показан у исходного чата и не восстанавливает старый
  снимок списка. Поздний ответ не меняет открытый соседний чат или его
  черновик. Панель «Скрытые чаты» под поиском и в палитре показывает
  локальные записи проекта независимо от текущего фильтра, архива или
  лимита истории. «Вернуть в список» снимает отметку через PATCH
  `hidden: false`, после подтверждения запрашивает текущий список, но
  не открывает переписку и не меняет её архивный статус. Отказ показан
  у строки, повтор не требует заново скрывать чат. Проверка:
  `node scripts/test-ui.mjs --only=thread-hiding`.
  Из центра задач чат читается по ID,
  независимо от фильтра или размера списка в сайдбаре.

### Message display

Raw items преобразуются в:

- user messages;
- assistant reasoning/progress;
- tool/command items;
- file change summaries;
- final assistant response.

«Предыдущие сообщения» остаётся в фокусе во время запроса. При успешной
подгрузке фокус с этой кнопки переходит на область истории, сохраняя
позицию чтения. Если пользователь уже сменил фокус, ответ его не меняет.
Если переподключение сбрасывает сфокусированную кнопку, фокус остаётся
на области истории. Ранняя страница повторно запрашивается только по
действию пользователя.

Промежуточные assistant/tool items собираются в steps-toggle. План входит
в группу с первого события, а не становится итоговым ответом. По умолчанию
группа свёрнута; `aria-expanded` отражает состояние кнопки. Добавление шага
в ту же группу сохраняет её ключ, раскрытие и фокус. Итог и
изменённые файлы (per-turn `turn.files`, chips с diff-кнопками) визуально
продолжают тот же turn. Не следует определять финальность только по позиции
сообщения: источник завершения — terminal turn event.

С 1.5.8 label этого toggle условный: для последней steps-группы последнего
turn в `turnDisplay` (`isLatestStepsGroup` в App.tsx, около рендера
`turnDisplay.map`) показывается «Обрабатываю… Xс» (пока `isBusy`, live через
`taskElapsedMs`) или «Обработка заняла Xм Yс» (из `lastTaskSummary.elapsedMs`
сразу после завершения) — в духе ChatGPT "Thought for...". Для всех остальных
(исторических) steps-групп остаётся «Ход работы» + счётчик шагов, потому что
`ChatMessage` не несёт timestamp, а turn-level `startedAt`/`completedAt` из
`Turn` (см. §7 `src/types.ts`) не прокидывается через `buildMessageDisplay` в
плоский `messages`. Не показывать выдуманное время для исторических turns —
только для того, для которого реально есть live/только что завершённые
данные. Полная поддержка per-turn времени для всей истории потребует
прокидывать `startedAt`/`completedAt` через весь message pipeline — отдельная
задача, не «заодно».

**Удалено в 1.9.1**: отдельная sticky-карточка "Итог задачи" (`.task-summary-
card`), которая раньше рендерилась вне `.messages`-скролла, сразу под лентой
и над composer — она дублировала «Обработка заняла Xм Yс» из toggle выше и
визуально выглядела не привязанной к сообщению, которое резюмировала (реальный
UX-репорт пользователя: "выглядит странно и неуместно"). `lastTaskSummary`
state никуда не делся (нужен Task Center панели и inspector), убран только
этот JSX-блок в чат-ленте — вместе со всем связанным CSS (`.task-summary-*` в
`styles.css`/`redesign.css`). Единственная функциональность, которую при этом
нужно было не потерять, — кнопка открытия "Детали задачи" (response inspector,
правая панель `isResponseInspectorOpen`): она переехала в `.chat-header`
(`.header-actions`, рядом с ⌘K и настройками), видна при `lastTaskSummary ||
isBusy`. Изменённые файлы/tests/commands по-прежнему видны без этой карточки:
файлы — per-turn chips выше, команды/tests — внутри "Ход работы", ошибка
провалившейся задачи — через уже существующий `error`-banner (`setError`
вызывается отдельно при `decision.status === "failed"`, не только для этой
карточки).

«Детали задачи» считают файлы, команды и проверки по событиям текущего
turn, а не по сообщениям всего чата. После завершения панель использует
итог этого turn. Если в памяти уже нет списка файлов и команд, панель
показывает числа из сохранённой записи задачи; прочерком отмечает то,
чего в записи нет. «Ход работы» по-прежнему показывает историю чата.

### Task lifecycle

При отправке:

1. Slash-command может быть обработан локально. Для обычного сообщения
   проверка пустоты не меняет текст: редактор, очередь, WS, `turn/start`
   и `turn/steer` передают исходные пробелы, табуляцию и переводы строк.
   Пробельный черновик без вложений не отправляется. В истории код
   пользователя с отступом от четырёх пробелов или табуляцией не склеивается
   в обычный абзац. Короткий заголовок задачи нормализуется отдельно.
2. Attachments преобразуются в native `UserInput`.
3. Если task уже идет, новая задача помещается в memory queue.
4. Иначе создается workspace task и recovery marker.
5. Асинхронно создается Git checkpoint.
6. Отправляется `sendMessage`.
7. Notifications обновляют activity, files, commands, tokens и approvals.
8. Только matching terminal turn event завершает active task.
9. Формируется summary, отправляется system notification, обновляется history.
10. Тот же обработчик немедленно резервирует следующую задачу из очереди:
    отдельного таймера, позволяющего новой отправке вклиниться, нет.

`sendMessage` связывает ответ с локальной задачей через `clientTaskId`. Если
упал именно `thread/resume`, backend возвращает `notSent: true`: `turn/start`
ещё не вызывался. UI убирает локальное сообщение и возвращает текст и вложения
в черновик исходного чата, не затирая новый ввод. Вложения остаются в памяти
окна. При неопределённом результате самого `turn/start` это правило не
применяется. Ни один из этих сбоев не приводит к автоотправке.

`src/taskProtocol.ts` отвечает за:

- parsing разных shapes turn event;
- merge thread/turn identity;
- отбрасывание событий другого thread/turn;
- terminal statuses: `completed`, `interrupted`, `failed`.

### Ограничение очереди

Queue payload хранится только в памяти `App.tsx`. Task center records
персистентны, но текст/attachments queued task после перезапуска не
восстанавливаются. Нельзя обещать durable queue без переноса payload в backend
store и отдельной политики для чувствительных вложений.

В desktop-снимке рабочего пространства сохраняется идентификатор запуска
Electron. Он общий для окон одного процесса и меняется после полного выхода.
При чтении снимка другого запуска (включая старый формат без идентификатора)
прежняя выполнявшаяся или ожидавшая подтверждения задача показывается как
«Статус неизвестен» в фильтре «Внимание». Не стартовавший элемент очереди
помечается как неотправленный. Время завершения не придумывается; автоматической
повторной отправки нет. Это не меняет терминальные записи и не затрагивает
активные задачи другого окна того же запуска. В браузере такого сигнала нет.
Регрессионная проверка хранилища: `npm run test:workspace-restart`.

В одном окне выполняется одна задача. Пока работает её чат, обычная отправка
ставится в FIFO-очередь вместе с выбранными в этот момент моделью, уровнем
рассуждений и режимом скорости. При переходе в другой чат/проект, отключении либо
отказе запуска **неотправленные** элементы возвращаются в черновик владельца
в порядке ввода, вместе с файлами; в центре задач они больше не «Ожидают».
Кнопка «Вернуть в черновик» передаёт фокус редактору. Автоповтор Enter
не отправляет и не ставит восстановленный текст обратно в очередь.
Вложения черновиков изолированы по проекту и чату и живут только в памяти
окна. Навигация внутри проекта не мешает регистрации завершения фонового шага.

«Остановить» во время создания checkpoint отменяет отправку локально; поздний
результат checkpoint не запускает RPC. Если отправка уже началась, но ID
шага ещё нет, остановка ждёт его подтверждения. «Прервать и отправить» после
отправки ждёт совпадающего terminal-события прежде, чем запускать очередь;
само подтверждение получения interrupt не является завершением.
Пока запрос остановки ждёт ID хода, ответа или terminal-события,
кнопки остановки остаются в порядке Tab, но не отправляют дубликаты.
Рабочая активность продолжает обновляться под статусом ожидания. Отказ
с совпавшим `viewId` возвращает её на экран и разрешает повтор, не меняя
ход и очередь. Запоздалый отказ предыдущего хода игнорируется. Проверка
реального loopback-транспорта: `node scripts/test-ui.mjs --only=interrupt-recovery`.

Ревью имеет собственную запись в центре задач. Ранняя остановка ждёт ID
хода от ответа или уведомления; отказ запуска относится к исходному чату.
Поздний ответ запуска ревью не возобновляет уже законченный ход.

## 16. Attachments, mentions и approvals

### Inputs

Поддерживаются:

- plain text;
- data URL image;
- local image path;
- project file mention;
- skill mention.

UI:

- paste;
- перенос выделенного текста в редактор использует штатную вставку в точке
  броска. На кнопках композера текст не вставляется. При переносе файлов
  обрабатываются только вложения, даже если у них есть текстовое описание;
- file picker;
- нажатие на имя импортированного текстового файла или миниатюру изображения
  открывает уже прочитанное содержимое только для просмотра; удаление —
  отдельная кнопка. Одноимённые вложения одного типа различаются номером и
  точным размером в видимой подписи и доступном имени. Escape возвращает
  фокус на кнопку просмотра. Подписи не входят в сообщение агенту;
  предпросмотр не читает диск повторно;
- в черновике ссылки на одноимённые файлы дополнены различающими их папками.
  Полный путь виден при наведении и клавиатурном фокусе, а также входит
  в доступное имя кнопки удаления. Сокращается только подпись: Codex получает
  исходные поля `name` и `path`;
- «Файлы проекта» показывает «Вложено», если ссылка на этот путь уже есть
  в текущем черновике. Повтор из панели или через `@` не дублирует ссылку
  и не занимает слот. Одноимённые файлы по разным путям остаются отдельными;
- дерево и поиск по именам сокращают длинные имена в середине. При
  клавиатурном фокусе полное имя переносится внутри строки, а подсказка
  при наведении содержит полный путь от корня проекта. Сокращение не
  меняет путь открытия или доступное имя. Цвет имени берётся из текущей
  темы; наведение и открытый файл различаются фоном;
- `@query` ищет файлы проекта. При смене запроса, чата или проекта
  редактор сразу убирает прежние варианты и отменяет поиск. При отсутствии
  совпадений показывает пустой результат, а при отказе предлагает повтор.
  Строка показывает имя и хвост папки, по которому можно отличить одноимённые
  файлы. Подсказка при наведении и доступное имя сохраняют полный путь;
- `@skill:query` ищет навыки (см. §8). Оба поиска читают токен перед
  кареткой, в том числе в середине черновика. Выделение текста или уход
  из токена закрывает подсказку. При выборе удаляется только часть от `@`
  до каретки, оставшийся текст не меняется и набор продолжается там же.
  Список прокручивается в пределах места над редактором. Escape из списка
  или из редактора закрывает подсказку, не меняет текст и возвращает каретку.

Ограничения renderer:

- новые файлы и ссылки добавляются, пока в черновике меньше 10 вложений;
  возврат ранее неотправленной задачи не обрезает её вложения;
- выбор, paste и drop читают файлы последовательно в пределах каждого
  черновика. При смене чата чтение заканчивается в исходном черновике
  и не блокирует другой. Имена не поместившихся или нечитаемых файлов
  видны в соответствующем редакторе; до окончания чтения отправка
  из этого редактора недоступна;
- text читается для текстовых файлов до 220 000 байт, в том числе пустых.
  При отсутствующем MIME учитывается расширение (например, .txt, .md, .json).
  Каждый принятый файл даёт элемент Codex input. Файлы без поддерживаемого
  представления не занимают слот: в редакторе видны имя и причина отказа.
  Путь к файлу клиента может служить ссылкой только в локальном проекте.
  Для принятого текстового вложения весь декодированный текст, включая конец
  файла и завершающий перевод строки, поступает в `turn/start`. Ограничение
  220 000 байт проверяется до чтения, второго усечения по символам нет.

### Approval requests

App-server request с `id` попадает в `approvalRequests`. UI должен:

- показать, какое действие запрошено;
- дать approve/deny с корректным result shape;
- ответить через `respondRequest` тем же request ID;
- не путать request с обычным notification.

В подтверждении команды непустой `params.reason` показан отдельно от
`params.command`. Объяснение переносится по ширине окна, а длинная команда
прокручивается в своём блоке и не растягивает кнопки за край диалога.

У `mcpServer/elicitation/request` отдельный диалог с именем сервера и
сообщением. Стандартный `mode: form` показывает плоские поля из
`requestedSchema`: строки, числа, логические значения и списки вариантов.
Кнопка «Отправить ответ» недоступна с пустым обязательным или неверным
значением. Ответ с исходным ID содержит `{action: "accept", content}`;
для отказа или отмены `content` равен `null`. Значения живут только в
открытой форме, не записываются в журнал и не переносятся между запросами.
Неподдерживаемая форма допускает только отказ или отмену; клиент не
запрашивает экспериментальный `openai/form`. Ссылка из `mode: url`
показывается как текст и не открывается автоматически. Проверка полного
пути до подставного CLI: `node scripts/test-ui.mjs --only=mcp-elicitation`.

При поступлении запроса клиент запоминает источник для показа в диалоге.
Чат определяется по переданному threadId, свой turnId позволяет сопоставить
запрос с выполняющейся задачей. При неизвестном названии показывается ID,
при отсутствии привязки — «Сервер не указал чат»; открытый сейчас чат не
подставляется автоматически. Решение отправляется по исходному request ID,
без перехода в другой чат. Только запрос сопоставленного активного хода
меняет его карточку на «Ожидает». Пока у той же задачи есть запросы, статус
сохраняется. После последнего решения задача снова «В работе»: отказ от
действия (даже просьба остановить ход) не является его финальным результатом.

Каждое следующее подтверждение получает нейтральный фокус. Автоповтор
клавиши, которой пользователь ответил в диалоге, не действует в следующем
диалоге или после возврата в редактор. При `connection: idle` или обрыве
локального сокета очередь закрывается без отправки решений. После нового
подключения запрос может снова использовать прежний ID.
Второй щелчок по прежнему месту кнопки не отвечает следующему запросу.

Изменение app-server protocol требует проверки текущих method names и response
schema по upstream docs/CLI version.

## 17. Models, reasoning и speed

При подключении bridge вызывает paginated `model/list`:

- limit 100;
- `includeHidden: false`;
- страницы собираются до `nextCursor = null`.

`src/modelCatalog.ts`:

- содержит offline fallback catalog;
- строит picker options;
- выбирает model capability;
- фильтрует reasoning levels;
- сопоставляет UI speed с service tier.

Правила:

- dynamic catalog имеет приоритет над hardcoded fallback;
- выбранная, но временно отсутствующая model должна оставаться отображаемой;
- `very-high` преобразуется в app-server effort `xhigh`;
- fast показывается только если model поддерживает соответствующий tier.

Каталог не переписывает пользовательские настройки. Композер и запрос берут
сохранённый уровень, если он поддерживается; иначе — допустимый уровень
по умолчанию модели, затем первый распознанный уровень из её списка.
Если подходящего уровня нет, `effort: null` оставляет выбор Codex.
Модель, уровень и скорость фиксируются вместе при старте задачи, до checkpoint.
Выбор модели виден сразу. Сохранение идёт последовательно по каждому проекту:
пока один PATCH в пути, следующий использует последний выбор. Поздний ответ
не меняет видимый выбор; отказ последней записи возвращает подтверждённую
модель и показывает ошибку только для её проекта.

При добавлении моделей не ограничиваться UI-строкой: проверить `model/list`,
reasoning options, service tiers и fallback tests.

## 18. Команды и функциональные поверхности

### Native app-server

- thread list/read/start/resume/fork/archive/unarchive/delete/compact;
- turn start/interrupt;
- native review;
- dynamic models;
- approvals;
- native image/mention/skill inputs;
- `account/rateLimits/read` (с 1.5.6, §8);
- `skills/list` (с 1.6.0, §8);
- `mcpServerStatus/list` (с 1.7.0, дополняет text-shim, §8).

### Project APIs

- files/tree/search-by-name/search-content/preview (content search с 1.8.0,
  §13);
- diff/status/health;
- Git;
- runtime/process/log/service inspection; в «Логах» путь переносится, а
  размер и время изменения остаются с тем же файлом при узком окне;
- root instructions;
- arbitrary one-shot quick command;
- persistent terminal sessions (с 1.9.0, §9) — отдельный механизм от one-shot
  quick command, не через app-server RPC (app-server не даёт generic process
  control method).

### Slash-команды UI

Команды интерфейса (например, `/status`) не потребляют вложения черновика:
точный ввод и выбор подсказки оставляют файлы до явной отправки сообщения.
Из редактора Tab или стрелка ведёт в подсказки `/`. Escape и клик снаружи
закрывают список без изменения черновика. Диалоги, открытые из подсказки,
возвращают фокус в редактор; высота подсказок ограничена местом над ним.
При отправке ярлык без аргументов (например, `/settings`, `/archive`)
срабатывает только сам по себе. Дописанный вопрос на той же или следующей
строке отправляется агенту целиком вместе с вложениями. Команды, которые
принимают текст (`/cmd`, `/review`, `/goal` и другие), сохраняют его назначение.

Шаблон добавляется в конец текущего черновика без отправки, сохраняя исходный текст,
переносы и вложения. Ввод `/templates` или `/template` открывает выбор: в редакторе
остаётся текст после команды; Escape закрывает окно, ничего не добавляя.
Список прокручивается отдельно от шапки и кнопки закрытия. До 520 CSS px
карточки выстраиваются в одну колонку; заголовки и выдержки переносятся.
В Electron вставка занимает один шаг отмены в `textarea`: Undo убирает только
добавленный шаблон, Redo возвращает его. Для нативной истории используется
[`insertText`](https://developer.mozilla.org/en-US/docs/Web/API/Document/execCommand#using_inserttext).
Если редактор не поддерживает эту операцию, текст всё равно дописывается.

Локальные GUI actions:

```text
/diff /files /tree /check /health /status
/commands /cmd /terminal /timeline /work
/templates /template /journal /logs /settings
/new /clear /fork /archive /delete /compact
/model /permissions /mention /review
```

CLI runner shortcuts:

```text
/doctor /mcp /plugins /plugin /login /logout
/app-server /remote-control /sandbox /completion
/exec-server /cloud /apply /features
```

Для этих ярлыков и соответствующих действий палитры GUI подставляет
`codexBin` как один путь к исполняемому файлу Bash. Пробелы и апострофы
в пути не разбивают команду; префикс `~/` оставляет раскрытие домашней папки
на целевой машине. Открытие ярлыка не запускает команду — пользователь
видит редактируемый текст и нажимает «Запустить». Произвольные быстрые команды
пользователя не переписываются.

`/cmd` и `/commands` передают текст после первого разделителя как есть.
Многострочное поле, результат запуска и backend сохраняют переводы строк,
табуляцию и значимые конечные пробелы. Пустая команда, NUL и исходный текст
длиннее 4000 кодовых единиц по-прежнему не допускаются.

Agent prompts:

```text
/skills /goal
```

Часть сложных Codex surfaces пока реализована как command runner, а не
полноценный native wizard. Это сознательный gap, описанный в README.

### Оставшийся gap-анализ

История закрытых пунктов (background terminals, `skills/list`,
`mcpServerStatus/list`, content search) — в CHANGELOG.md записи 1.6.0–1.9.0 и
в разделах §8/§9/§13 выше. На 1.9.1 остаётся один открытый низкоприоритетный
пункт:

- **`thread/name/set` / `thread/goal/*`** — пересекается с локальными
  thread-metadata title/pin (§11), ценность ниже уже закрытых пунктов.

`/doctor /mcp /plugins /login /logout /app-server /remote-control /sandbox
/completion /cloud /apply /exec-server /features` (список выше) — намеренно
не трогать без отдельного product decision: это explicitly flagged gap, а не
случайный недосмотр.

## 19. UI-компоненты и визуальная система

### Основные области

- native-style titlebar;
- collapsible project/chat sidebar;
- chat header;
- message canvas;
- persistent composer;
- command palette;
- task center;
- project workbench;
- settings;
- compact auxiliary panels/popovers.

### CSS layering

Обычные модальные панели используют `DialogBackdrop` и общий `useDialogFocus`:
Tab не уходит в фон, Escape закрывает текущую панель, но не отвечает на
запросы подтверждения Codex. В браузере файлов ответы дерева/просмотра, поиска
по имени и содержимому учитываются независимо; закрытие или смена проекта
инвалидируют незавершённые запросы. В форме проекта навигация по папкам не
меняет выбранный путь до нажатия «Выбрать».

Отказ сохранения проекта отображается внутри формы, рядом с кнопкой
«Сохранить»; введённые данные остаются доступными для повторной попытки.
Контекстные меню чатов и проектов открываются также по Shift+F10. Фокус
переходит на доступные действия, а Escape возвращает его на исходную строку.
В центре задач ←/→, Home и End переключают фильтры. Если карточка в фокусе
уходит из списка при смене статуса, фокус возвращается на выбранный фильтр
и не уходит на фон. Задачи без `threadId`
раскрываются в списке: показывают текст текущего черновика нового диалога их проекта,
если он есть, без запроса истории и переключения подключения. Отметка о
прочтении не меняет время последнего события задачи и её место в списке.
Записи задач не удаляются вместе с профилем. Если его ID отсутствует в списке
проектов, карточка помечена «Проекта нет в списке» и раскрывает только
локальные сведения, не читая черновики и не переключая подключение.

`src/main.tsx` импортирует:

1. `styles.css`;
2. `redesign.css`.

Следовательно `redesign.css` — последний override layer. При исправлении
дизайна сначала определить, где исходное правило:

- структурная база может быть в `styles.css`;
- финальная тема/geometry почти всегда переопределяется в `redesign.css`.

Не добавлять третий глобальный override layer без необходимости.

**Ловушка при переопределении `::before`/`::after` между слоями** (нашлось в
1.5.6 на `.composer.working .composer-box::before`): если оба слоя стилизуют
один и тот же псевдоэлемент, но НЕ идентичным набором свойств (например, база
задает `top/right/left/height/background`, а redesign — `inset/border`), CSS
не "заменяет" старое правило целиком — каждое отдельное свойство (longhand)
конкурирует по specificity САМО ПО СЕБЕ. Любое свойство, которое новый слой не
трогает, наследуется из старого правила и молча подмешивается в итоговую
фигуру. Итог в этом баге: сплошная синяя 2px-полоса с прямыми углами вместо
задуманного прозрачного кольца вокруг капсулы. Правило: при полном
редизайне псевдоэлемента — либо удалить старое правило из `styles.css`
(оставив только `content: ""` geometry-placeholder, если селектор нужен для
других целей), либо явно обнулить в redesign.css все свойства, которые база
когда-либо задавала для этого селектора (`background`, `height`/`width` и
т.д.), а не полагаться, что более высокая specificity "выигрывает всё".

С 1.5.2 палитра обоих слоев нейтральная (Apple-стиль): системный синий
акцент, нейтральные серые вместо прежних зелено-фиолетовых оттенков. Легаси
hex-значения в `styles.css` были переведены на нейтральные эквиваленты;
не вводить новые тонированные нейтрали. Дизайн-инварианты полировки:
пол размера шрифта 10px, tabular-nums на живых метриках, press scale 0.96,
командная палитра без анимаций входа/выхода, зеленый цвет только для статуса
подключения (файлы и интерактив — синий).

Структура окна с 1.5.2 (macOS-стиль): полосы титлбара нет — `.app-shell`
однорядный, сайдбар на всю высоту, `.window-titlebar` — абсолютный
drag-оверлей с тоглом поверх стекла сайдбара; `.chat-header` — прозрачный
draggable-тулбар (кнопки no-drag) со scroll-edge градиентом; подвала сайдбара
нет («Задачи» — строка `.sidebar-tasks-row` с бейджем, настройки — кнопка в
тулбаре); композер — плавающая капсула; настройки — nav+pane
(`settingsTabs`/`settingsTab` в App.tsx, секции скрываются атрибутом
`hidden`); ⌘K — в стиле Spotlight. Сайдбар перетаскивается за правую кромку
(spring-механика в App.tsx: rubberband/projectMomentum/springSidebarTo).
При ширине окна больше 860 px до разделителя можно дойти клавишей Tab.
Стрелки влево/вправо меняют ширину на 10 px; влево из минимального
развёрнутого положения сворачивает панель. Enter переключает предыдущее
положение, Home сворачивает, End раскрывает до 340 px. Разделитель сообщает
фактическую ширину через ARIA. Клавиши соответствуют
[Window Splitter в рекомендациях W3C](https://www.w3.org/WAI/ARIA/apg/patterns/windowsplitter/).

В узком окне и при зуме сайдбар и чат остаются отдельными колонками:
до 860 CSS px ширина колонки сайдбара ограничена 40% окна. Ограничение не
перезаписывает сохранённый размер при сворачивании и разворачивании.
В коротком узком окне прокручивается вся боковая панель, а список чатов
не сжимает секцию проектов до перекрытия.
До 640 CSS px аватары и их колонка скрываются, оставляя ответам всю ширину
истории. На Windows/Linux кнопки чата находятся ниже полосы системных кнопок
окна. Меню модели открывается внутри колонки чата; при ширине до 640
и высоте до 360 CSS px оно занимает почти всё окно и прокручивается отдельно.
Проверка:
`node scripts/test-ui.mjs --only=narrow-chat-layout,sidebar-width`.
В той же узкой раскладке детали задачи открываются под шапкой чата,
не перекрывают её кнопки и ограничены шириной колонки чата. Если
содержимое не помещается по высоте, прокручивается сама панель.
Проверка CSS-раскладки Windows: `node scripts/test-ui.mjs --only=inspector-layout`.

Контекстное меню при смене масштаба или размера окна прокручивается
к пункту с фокусом. Escape возвращает фокус на исходную строку и
прокручивает сайдбар только настолько, чтобы её снова было видно.

После клавиатурного отключения через кнопку питания фокус остаётся
на кнопке того же проекта. Enter снова подключает его.

Подтверждение удаления показывает заголовок, дату обновления и источник
той строки чата, для которой открыли меню.

В «Проект → Сервер» команды процессов переносятся в ячейках без обрезки.
PID служит заголовком строки; прокручиваемая таблица доступна по Tab.

В «Настройки → Сервер → Перенос проектов» ошибка импорта или экспорта
появляется возле кнопок. Импорт показывает число добавленных и пропущенных
профилей. Дубль — тот же путь проекта и тот же endpoint (для SSH — адрес и порт;
порт из конфигурации не равен явно заданному 22). Если запись прошла, но обновить список не удалось, сообщение
различает эти два результата. Перенос не сбрасывает ошибки чата.

Длинная ошибка проверки обновлений в «Настройки → Приложение»
переносится внутри панели, даже если в тексте нет пробелов. Ссылка,
повтор проверки и выбор канала остаются доступны по Tab.

Правило цвета (важно при добавлении новых элементов): зелёный
(`--connected-accent`) зарезервирован строго за статусом подключения и
успехом (project-dot, connection-chip.connected, diagnostic-row.ok,
task-summary-head когда задача завершена, workbench feedback.success).
Всё остальное интерактивное/декоративное — синий `--ai-accent`. В
`styles.css` было ~15 легаси-мест, где зелёный использовался не по адресу
(About-ссылки, pin, file-tree hover/active, диффы, hover-состояния списков,
бэйджи папок, avatar ассистента) — все переведены на токены. Не вводить
новый хардкод-hex для hover/success/interactive без токена: специфичность
`.theme-dark X Y` (2+ класса) может незаметно перебить override в
redesign.css с меньшей специфичностью — проверять реальный рендер в обеих
темах, а не полагаться на порядок файлов.

Строка проекта в сайдбаре имеет `onContextMenu` (правый клик) →
`openProjectContextMenu` → меню `projectMenu` (переиспользует класс
`.thread-context-menu`) с пунктами «Изменить» (`openProfile(profile)`) и
«Удалить» (`setDeletingProfile(profile)`). Удаление профиля — и из этого
меню, и из кнопки «Удалить» в самой форме редактирования — всегда идёт
через `DeleteProfileDialog`. Пока DELETE ожидает ответа, повторный запрос
не отправляется. При отказе причина и кнопка повтора остаются в диалоге;
соединение и история не меняются. Только после подтверждения backend клиент
убирает ID из списка и отключает его, если он ещё выбран.

Группы проектов в `.project-list` всегда идут вертикально, а каждая
`.project-row` занимает полную ширину сайдбара. Горизонтальный flex-layout
делит узкую панель между серверами и делает имя проекта и путь нечитаемыми.
Для одноимённых проектов в одной группе показывается различающая часть
пути вместо одинакового хвоста. Клавиатурный фокус показывает полный путь
и название рядом со строкой без её разворачивания. Это сохраняет положение
кнопок ниже при переходе от клавиатуры к мыши. Escape закрывает подсказку;
`title` и доступное описание сохраняют исходный путь.

Выбор проекта или чата обозначается только нейтральной заливкой без синей
границы и без accent-иконки. Синий spinner означает процесс подключения,
зелёная точка появляется только после статуса `connected`.
В [системной палитре `forced-colors`](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/forced-colors)
текущий чат получает пунктирный контур, а клавиатурный фокус — сплошной.
Кнопка текущего чата имеет `aria-current`. Проверка: `node scripts/test-ui.mjs --only=thread-selection`.
В «Файлах проекта» пунктиром остаются видны активный режим поиска,
открытое совпадение и его строка предпросмотра; сплошной контур
показывает клавиатурный фокус. Проверка: `--only=match-forced-colors`.

### Design tokens

Корневой scope: `.command-studio`.

Главные группы:

- backgrounds: `--app-bg`, `--chat-bg`, `--sidebar-bg`, `--composer-bg`;
- surfaces: `--surface-0..3`, hover/active;
- text: `--text-1..3`;
- borders: `--line`, `--line-strong`;
- semantics: AI purple, connected teal, warning amber, danger red;
- geometry: sidebar/titlebar/bottom bar, radii 5–12 px;
- motion: 140–260 ms и custom easing;
- floating/control shadows.

Темная и system-dark темы переопределяют полный набор tokens. Custom user
colors прокидываются из preferences.

Выбранный акцент хранится без изменений. Если оттенку не хватает контраста
на обычных поверхностях темы, `src/themeColors.ts` подбирает его яркость
отдельно для графики (`--ai-accent`) и текста/фокуса (`--ai-accent-strong`).
Расчёт обновляется при смене цвета или темы; DOM не измеряется. Проверка
`node scripts/test-ui.mjs --only=accent-contrast` измеряет фактические
цвета «Копировать» и архива, в том числе при наведении, нажатии и фокусе.

Окно и порталы используют одни классы кнопок внутри `.command-studio`.
Фон и текст кнопки задаются парой; hover/pressed не должны менять выключенную
кнопку. `scripts/test-control-states.mjs` проверяет результат CSS-каскада в
Chromium: 4,5:1 для обычных надписей и 3:1 для самостоятельных иконок, в
светлой, тёмной и системной темах. [Контраст текста](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html),
[контраст иконок и фокуса](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html).

### Motion/accessibility

- `html.theme-snap` временно отключает transitions при смене темы, чтобы
  избежать каскадного мерцания.
- Сайдбар читает `prefers-reduced-motion` при каждом действии. Включение
  `reduce` в открытом окне доводит начатое движение до целевой ширины и
  отменяет следующий кадр и таймер. Проверка: `--only=sidebar-motion`.
- При [`prefers-reduced-transparency: reduce`](https://www.w3.org/TR/mediaqueries-5/#prefers-reduced-transparency)
  у поля ввода и панелей непрозрачный фон без `backdrop-filter`.
  Модальные подложки тоже сплошные; немодальный терминал оставляет чат
  видимым за панелью. `node scripts/test-ui.mjs --only=reduced-transparency`
  проверяет эмуляцию Chromium в светлой и тёмной темах и возврат обычных стилей.
- Есть `prefers-contrast: more`.
- История чата — фокусируемая с клавиатуры область, когда есть сообщения.
  «К последнему сообщению» переводит фокус в эту область перед скрытием
  кнопки, затем продолжает следить за выводом.
  В невысоком окне отступы в конце истории уменьшаются, чтобы последняя
  строка и её действия помещались над плашкой завершения и редактором.
  Нативный скроллбар имеет прозрачную дорожку; `scrollbar-gutter: stable`
  резервирует место для классической полосы, но не для системной overlay-полосы.
  При forced colors, повышенном контрасте или грубом указателе размеры и цвета
  определяет браузер. Нет JS или таймера для оформления полосы.
  [Поведение Chromium](https://developer.chrome.com/docs/css-ui/scrollbar-styling),
  [обсуждение доступной ширины в CSSWG](https://github.com/w3c/csswg-drafts/issues/6675).
  После сборки `node scripts/test-ui.mjs --screenshots` сохраняет примеры
  наведения и прокрутки на синтетических данных в `output/playwright/`.
- При догрузке история компенсирует только смещение существующего turn,
  а не рост всего списка: новые сообщения ниже не двигают место чтения.
- Поле черновика растёт по содержимому (`field-sizing: content`) до 160 px
  или 30% высоты окна, если окно ниже. При высоте до 400 CSS px оно раньше
  начинает прокручиваться внутри, оставляя место истории даже с плашкой задачи.
  История удерживает конец при изменении размеров, только если уже следит
  за выводом. Событие прокрутки от старого размера не отключает слежение.
  При чтении выше позиция сохраняется. Проверка:
  `node scripts/test-ui.mjs --only=composer-sizing`.
- В «Командах проекта» Tab с «Запустить» ставит фокус на вывод. PageDown,
  End и Home прокручивают эту область, не закрывая диалог. Карточка имени
  команды и кода выхода использует цвета текущей темы. Проверка:
  `node scripts/test-ui.mjs --only=command-output`.
- Dialog/drawer должен иметь входную и выходную анимацию и закрываться через
  Escape, кнопку и backdrop.
- Настройки возвращают фокус в момент закрытия, не после анимации: уходящий
  слой недоступен для ввода и средств доступности. При отключённых анимациях
  или системном prefers-reduced-motion он убирается сразу.
- Portaled UI должен получать тот же `.command-studio theme-*` scope.

### UI-инварианты

- Active project/chat используют fill, не фиолетовую рамку.
- Connection state не дублируется в нескольких местах.
- Composer имеет один внешний contour.
- Длинные title/message не сдвигают controls и не превращают message в узкую
  колонку.
- Sidebar footer и composer выровнены по нижней линии.
- Плавающие меню не перекрываются parent stacking context.
- Изменение темы атомарно.
- На любом текстовом поле в фокусе виден ровно один синий ring. С 1.5.5
  `input`/`textarea` исключены из общего `:focus-visible` outline правила
  (`redesign.css`): в отличие от кнопок, текстовые поля матчат
  `:focus-visible` на обычный клик мышью, а не только на клавиатурную
  навигацию, поэтому этот outline стабильно накладывался поверх
  собственного `:focus`/`:focus-within` свечения поля или обёртки (composer
  textarea, `.search-box`, `.command-search`). Базовое `input:focus` в
  `styles.css` также было легаси-зелёным (`#20907b`) — токенизировано в
  `var(--ai-accent)`. Добавляя новый текстовый инпут: не давать ему
  собственный `:focus-visible` outline, полагаться на `:focus`/
  `:focus-within` box-shadow.

## 20. Testing strategy

### Быстрые pure tests

| Команда | Что проверяет |
|---|---|
| `npm run typecheck` | Общая TypeScript совместимость |
| `npm run test:task-protocol` | Turn identity и completion decisions |
| `npm run test:model-catalog` | Models/reasoning/service tiers |
| `npm run test:message-history` | Удаление дублей user messages |
| `npm run test:codex-history` | Summary turn pages, запрет items/list и legacy fallback |
| `npm run test:markdown` | Заголовки/списки/quote/bold/italic из `messageMarkdown.tsx`, `renderToStaticMarkup` без jsdom |
| `npm run test:diff-display` | UTF-8 в путях Git, исходные escape-последовательности в содержимом патча и переносы строк |

### Local integration

| Команда | Что проверяет |
|---|---|
| `npm run test:shell` | Tree/file/search-by-name/search-content (с 1.8.0)/diff/health, traversal, symlinks, потоковый UTF-8 терминала и разовых команд |
| `npm run test:project-tools` | Git, checkpoint, branches, AGENTS locking |
| `npm run test:ui` | Production server + Playwright layout/overlay/theme |

Для готовой сборки можно запустить только затронутый сценарий:
`node scripts/test-ui.mjs --only=journal-report`, `--only=file-mentions`,
`--only=sidebar-width`, `--only=transport-recovery`, `--only=approval-input` или
`--only=terminal-input`, `--only=thread-order`, `--only=thread-pins`, `--only=thread-deletion`, `--only=attachment-delivery`, `--only=review-lifecycle`, `--only=new-chat-draft`, `--only=skill-mentions`
а также `--only=turn-steering`, `--only=chat-fork`, `--only=project-destinations`, `--only=app-updates`, `--only=file-copy`, `--only=diff-copy`, `--only=chat-search`, `--only=profile-save`, `--only=chat-compaction`, `--only=chat-run-metrics`, `--only=instruction-save` и `--only=match-preview`. Проверка `node scripts/test-app-update-api.mjs` использует реальный loopback endpoint и подменяет только GitHub. В одноразовых локальных
проектах эти проверки используют настоящее сохранение инструкций и поиск по содержимому,
соответственно, без запуска Codex CLI.
Имена через запятую запускают сценарии по очереди в одном браузере.
Это тот же изолированный сервер и один браузер без пересборки.

`test:ui` использует изолированный temporary data home и проверяет, среди
прочего:

- при открытии палитры мышью начальный фокус нейтральный; по Cmd/Ctrl+K он сразу в поиске, ↑/↓ выбирают доступные команды. Пока вводится составное слово (IME), поиск оставляет клавиши самой системе ввода; действие запускается отдельным Enter;
- сочетания Cmd/Ctrl+K, Cmd/Ctrl+J, Cmd/Ctrl+Shift+G и сохранение инструкций
  Cmd/Ctrl+S используют латинскую букву, а при кириллическом вводе — положение
  клавиши. Дополнительные модификаторы, AltGr и незаконченный ввод IME не
  запускают эти действия. Проверка: `--only=localized-shortcuts,instruction-save`;
- overlay close и exit animation;
- compact model popover и fallback models;
- task center/settings geometry;
- `--only=task-center-zoom,task-center-focus`: фильтры Центра задач при 300%,
  пустая выдача и возврат фокуса после окончания задачи или Escape;
- `--only=journal-scroll`: вход в прокручиваемый журнал по Tab, чтение
  начала и конца с клавиатуры, возврат к черновику после Escape;
- settings scroll reset;
- atomic theme switch;
- composer/footer alignment;
- нейтральный active project без accent outline/icon;
- синий connecting spinner и нейтральный active thread без левой границы;
- вертикальную раскладку server groups и полноширинные project rows;
- вертикальную геометрию длинных messages;
- system dark theme.

В `test:ui` входит `scripts/test-user-journey.mjs` — регрессии из
пользовательского прохода на синтетических данных. Сценарии и ограничения
прохода: [аудит 1.11.4](user-audit-2026-12-02.md).

Пользовательские README на момент среза перечисляют не весь минимальный набор:
`test:model-catalog` нужно включать в release checklist независимо от README.

### Фичи 1.6.0–1.9.1, у которых нет автотеста

Интеграция каталога навыков с реальным remote app-server проверялась вручную;
переключение проектов, ошибки, повтор и путь в исходящей задаче покрыты UI-тестом
с синтетическим транспортом. Локальный тест ввода терминала не заменяет запуск
реального процесса. Для merge-логики панели MCP и поведения файлового поиска
на настоящем SSH-сервере по-прежнему нужен отдельный live-проход.

### Real SSH smoke

```bash
npm run smoke:ssh
```

Использует существующий профиль или:

```text
CODEX_REMOTE_SMOKE_PROFILE_ID
CODEX_REMOTE_SMOKE_FILE
CODEX_REMOTE_SMOKE_PASSWORD
CODEX_REMOTE_SMOKE_BASE_URL
```

Проверяет по реальному HTTP/SSH:

- project health;
- отсутствие fail diagnostics;
- file tree;
- runtime providers;
- root instructions revision;
- file preview/search/diff;
- блокировку absolute traversal;
- export без passwords.

Этот smoke не отправляет реальный turn в Codex и не проверяет approvals,
streaming или reconnect. Для этих функций нужен отдельный контролируемый live
task.

### Правило достаточности

| Изменение | Минимум |
|---|---|
| CSS/dialog/composer | typecheck + `test:ui` |
| Message rendering/history | typecheck + message-history + UI |
| Turn completion/queue | task-protocol + контролируемый live turn |
| Remote files/path | shell + `smoke:ssh` |
| Git mutation | project-tools; live Git только на disposable repo |
| Codex bridge/protocol | typecheck + codex-history + live app-server сценарий |
| CLI install/update | missing/broken/current на disposable host |
| Electron IPC/window | build + Electron manual smoke |
| Packaging/release | build/dist + release QA |

Не называть feature проверенной «в бою», если запускались только local fixtures.

## 21. Build и запуск

### Development

```bash
npm install
npm run dev
```

Web UI по умолчанию:

```text
http://127.0.0.1:5173
```

Electron:

```bash
npm run electron:dev
```

`electron:dev` сначала выполняет production build, а не Vite HMR.

### Build pipeline

```bash
npm run build
```

Последовательность:

1. `tsc --noEmit`;
2. `vite build` -> `dist/`;
3. server `tsc -p tsconfig.server.json`;
4. `scripts/mark-server-commonjs.cjs` добавляет package boundary для собранного
   server output.

Production backend обслуживает `dist/` и SPA fallback.

## 22. Packaging и release

У упакованного приложения один основной процесс на каталог Electron userData.
Повторный запуск поднимает открытое окно. Команда открыть отдельный проект
по-прежнему создаёт окно в том же процессе.

Electron-builder:

- app ID: `com.rub1kub.codexremote`;
- product: `Codex Remote`;
- output: `release/`;
- macOS: DMG + ZIP, arm64/x64;
- Windows: NSIS EXE, arm64/x64;
- Linux: AppImage + DEB, arm64/x64.

Проверенная локальная toolchain на момент аудита: Node `22.16.0`, npm `10.9.2`.
В репозитории нет `.nvmrc` и `engines`, поэтому при воспроизведении packaging
ошибок сначала зафиксировать фактические версии Node/npm.

### Version invariant

Одна версия должна совпадать в:

- `package.json`;
- root `package-lock.json`;
- root package entry в lockfile;
- `src/App.tsx` (`appVersion`);
- `server/codexBridge.ts` (`clientInfo.version`);
- `CHANGELOG.md`;
- filenames release assets.

Проверка:

```bash
npm run qa:release
```

С `--assets` script ожидает полный набор platform artifacts и update metadata.
С `--require-clean` дополнительно требует clean worktree.

### Release commands

`npm run mac:local` — локальная .app без DMG/ZIP. Команда сверяет отпечаток
исходников, зависимостей из lockfile, ресурсов, конфигурации и архитектуры с
`CodexRemoteBuildID` в Info.plist установленного или подготовленного bundle.
При совпадении не вызывает компилятор и упаковщик. Иначе вся последовательность
от компиляции до .app идёт под одной блокировкой с пониженным приоритетом.
`npm run mac:local -- --check` только проверяет совпадение (0 — есть актуальная
копия). Команда не изменяет /Applications и пользовательские данные.

Локальный Mac по умолчанию пакует только собственную архитектуру. Хук
`scripts/local-pack-policy.cjs` действует и при прямом вызове electron-builder.
Он отклоняет чужую платформу до распаковки Electron, удерживает системную
блокировку на время процесса и снижает приоритет упаковщика. Полная матрица
работает на отдельных hosted runner. Если CI недоступен, тяжёлую матрицу на
ноутбуке не запускать. Лёгкая проверка без сборки: `npm run test:pack-policy`.

Workflow **Desktop release** запускается вручную. На каждом из трёх хостов он собирает приложение и запускает Electron с временным профилем, затем упаковывает x64 и arm64. Итоговая проверка требует полный набор файлов и выпускает SHA-256. Workflow не публикует релиз самостоятельно. Локальные `npm run test:ui` и `npm run test:native` проверяют соответственно порядок ответов/черновики/прокрутку/уточнения и запуск настоящего окна/loopback/клавиатуру. Это не проверка живого SSH-сервера.

```bash
npm run dist
npm run dist:mac
npm run dist:win
npm run dist:linux
```

Кросс-сборка Windows/Linux с macOS может требовать дополнительные tools.

### Signing

Проект не гарантирует:

- Apple Developer signing/notarization;
- Windows code signing;
- signed background auto-update.

Settings только проверяет GitHub Releases и открывает release URL. Это не
нативный silent updater.

## 23. Диагностика

В баннере чата причина ошибки переносится даже без пробелов, оставляя
кнопки отчёта и закрытия в пределах окна. Это только оформление; текст
скопированного отчёта не меняется. Проверка: `node scripts/test-ui.mjs --only=journal-report`.

### `Codex CLI не найден`

Проверить:

1. target и login shell;
2. `codexBin`;
3. `command -v codex`;
4. `codex --version`;
5. PATH внутри `bash -lc`.

Для нестандартной команды — «Изменить команду Codex» в карточке. Для
обычной `codex`, которой нет в PATH, остаётся «Установить Codex».

### `Missing optional dependency @openai/codex-...`

Wrapper установлен без platform package. Использовать repair/update flow.
Не показывать raw Node stack как основной user-facing error.

### `thread not found`

Проверить:

- thread действительно относится к текущему `$CODEX_HOME`;
- выбран тот же remote user и project;
- выполняется `thread/resume` перед turn;
- thread не был удален/перенесен upstream;
- UI не использует stale ID другого окна/origin.

Не скрывать рабочий thread локально автоматически только по одной ошибке.

### Дубли пользовательских сообщений

Проверить `dedupeThreadItems()` и shape соседних turns. App-server может
возвращать ghost user message на границе turns. Не дедуплицировать просто по
тексту по всей истории: одинаковые реальные сообщения допустимы.

### Task завершилась слишком рано

Проверить:

- `activeTaskIdentityRef`;
- `turn/started` ID;
- terminal status;
- `completionDecisionForActiveTask`;
- не принимается ли event другого thread/turn.

Assistant text сам по себе не означает завершение.

### UI старее исходников

Проверить:

1. `package.json` и about version;
2. что выполнен `npm run build`;
3. что Electron запущен из текущего repo;
4. installed `.app` не является старой копией;
5. release filename/version;
6. содержимое `dist/` и `build/server/` пересобрано.

### Темы меняются не одновременно

Проверить:

- `theme-snap` на `html`;
- одинаковый theme class у app и portals;
- нет transition вне token system;
- custom colors не создают inline stale values.

### Project files не работают

Проверить отдельно:

- `/api/project/tree`;
- profile cwd;
- physical realpath проекта;
- права remote user;
- symlink confinement;
- наличие `find`/`rg`;
- результат `smoke:ssh`.

## 24. Известные риски и technical debt

1. `App.tsx` слишком велик и объединяет transport, domain state и UI. Любая
   правка имеет широкий regression surface.
2. `src/types.ts` и `server/types.ts` частично дублируются вручную.
3. Local backend не использует session token, только loopback Host/Origin.
4. Password `ssh2` branch не имеет явной host-key verification policy.
5. `/api/project/command` выполняет arbitrary shell с правами пользователя.
6. Profile create/update не делает исчерпывающую runtime enum validation всех
   полей так же строго, как import.
7. Старые черновики, оставшиеся в localStorage недоступного origin до версии
   1.11.66, не переносятся автоматически. Аварийное завершение во время
   несохранённого ввода по-прежнему может потерять последние изменения.
8. При закрытии WebSocket renderer создаёт новый сокет с увеличивающейся
   задержкой и показывает, что отправка недоступна. Когда локальная связь
   восстановлена, отдельная подпись видна до ответа на повторное подключение
   проекта. Это не баннер повтора удалённой сессии, чей WebSocket ещё работает.
   «Остановить» в баннере повтора отменяет таймер и оставляет фокус на
   текущем проекте. Ручное подключение требует нового нажатия Enter.
9. Queue payload не персистентен.
10. Долгие control requests, кроме истории и resume, всё ещё ограничены общим
    RPC timeout 45 секунд; старые app-server используют более тяжёлый legacy
    history fallback.
11. Real SSH smoke не покрывает full Codex turn, approvals и reconnect.
12. Нет CI workflow в tracked repository; проверки сейчас зависят от локального
    release процесса.
13. Нет signed auto-update и platform signing.
14. Полные plugin marketplace/Cloud/apply workflows пока command-runner based.
15. `WorkspaceTabs` не подключен к UI, хотя state и компонент существуют.
16. `interfaceStyle` персистентен, но визуально не применяется.
17. В репозитории нет LICENSE и зафиксированной Node toolchain.
18. Ручной Markdown renderer (`src/messageMarkdown.tsx`, с 1.5.7) — не
    HTML-based, каждая ветка возвращает React-элементы намеренно (security
    boundary, не менять на `dangerouslySetInnerHTML`). Поддерживает: fenced
    code (ограждения из backtick или тильд на отдельных строках), inline `code`, `[label](path)`
    file-reference (подсказка включает весь путь, в том числе вложенные парные
    или экранированные скобки), `**bold**`, `*italic*`/`_italic_` (с проверкой границ
    слова, чтобы не ломать `snake_case`), заголовки `#`-`######` (визуально
    зажаты в h4-h6), `- `/`+ `/`* ` и нумерованные списки с сохранением первого номера
    (0–999999999, включая продолжение после абзаца), `> ` blockquote, таблицы с
    pipe-разделителями, выравниванием колонок и inline-разметкой. Широкие
    таблицы прокручиваются внутри сообщения; при расчётном размере более
    8192 ячеек показывается исходный текст без разворачивания пустых ячеек.
    Вложенные маркеры и строки цитаты по отступу входят в соответствующий `li`, не меняя
    нумерацию родительского списка. По [правилам отступов CommonMark](https://spec.commonmark.org/0.31.2/#list-items)
    учитываются ширина маркера, пробелы после него и табуляция. Глубже восьми
    уровней маркеры показываются исходным текстом. Другие блочные
    элементы внутри пунктов, strikethrough, horizontal rule, reference-style
    links и HTML passthrough не поддерживаются. Любое расширение — только через
    добавление React-ветки, не через HTML-строки. Для отображения и копирования
    блока берётся один срез исходника: без строки открытия, закрытия и
    перевода строки непосредственно перед закрытием. Отступы, пустые строки,
    конечные пробелы и внутренние CRLF сохраняются. У незакрытого блока
    срез продолжается до конца поступившего текста. Во встроенном коде парой
    считаются только серии обратных кавычек одинаковой длины; внутренние
    серии другой длины и форматирующие символы остаются текстом. Переносы
    и парные крайние пробелы нормализуются по [правилам code spans](https://spec.commonmark.org/0.31.2/#code-spans).
    Копирование ответа использует исходный Markdown без этих преобразований.
    Пока буфер отвечает, на той же кнопке виден статус «Копирую…» и новые
    нажатия не запускают запись. После отказа доступен повтор без потери
    фокуса. Проверка: `node scripts/test-ui.mjs --only=chat-copy`.
    Ручное выделение в дописываемом ответе сохраняется отдельно: перед
    обновлением DOM запоминаются границы и направление выделения. Они
    восстанавливаются только в том же сообщении и для того же текста.
    Фоновых таймеров и глобального обработчика выделения нет.
19. Persistent terminal (с 1.9.0) не является полноценным terminal emulator:
    нет `node-pty` для локальных сессий. Renderer применяет часть SGR и
    обрабатывает `\r` внутри строки (см. §9), но не выполняет перемещения
    курсора и произвольную перерисовку экрана. "Прервать" на локальной сессии убивает
    весь shell целиком (SIGINT process group), а не только foreground-команду,
    так как non-interactive `bash` без PTY не переживает SIGINT сам по себе —
    это по дизайну (см. §9), но нужно явно объяснять при любом UX-репорте
    "почему сессия обнулилась после Стоп".
20. `mcpServerStatus/list` (§8) не даёт mutating methods — "Войти"/"Удалить" в
    панели MCP по-прежнему идут через `codex mcp login/remove` shell-команды.
    Если upstream добавит native login/remove RPC, объединённый по имени
    список серверов (merge с text-shim) нужно будет пересмотреть, иначе login
    может обновить только одну из двух половин объединённых данных.

Эти пункты нельзя «исправлять заодно». Для каждого нужна отдельная threat/model
или migration decision и focused tests.

## 25. Типовые изменения и impact map

### Добавить app-server method

Изучить:

- `server/codexBridge.ts`;
- WebSocket switch в `server/index.ts`;
- `ServerMessage`/request shapes в `src/types.ts`;
- `handleServerMessage` и вызывающий UI.

Проверить:

- request timeout;
- active thread/turn identity;
- server-initiated request response;
- old CLI compatibility/error.

### Добавить HTTP project tool

Изучить:

- route в `server/index.ts`;
- execution/confinement в `remoteExec.ts` или `projectTools.ts`;
- client fetch call;
- type mirrors.

Требования:

- shell quote;
- path/length/count validation;
- timeout;
- output size;
- negative security tests.

### Изменить persisted data

- Backend store: миграция/normalization в `profiles.ts`.
- Renderer store: поднять `WORKSPACE_STATE_VERSION` или добавить backward
  compatible sanitizer.
- Не хранить secrets в general store.
- Проверить несколько окон и atomic write.

### Изменить task completion

- Сначала pure test в `taskProtocol`.
- Сохранять matching thread + turn identity.
- Не завершать по message text, generic notification или чужому turn.
- Проверить interrupt/failure/reconnect.

### Изменить history rendering

- Проверить повторяющиеся одинаковые реальные prompts.
- Проверить ghost boundary duplicate.
- Проверить intermediate/final grouping.
- Проверить long message geometry.

### Изменить visual system

- Не вводить локальные hex colors вместо tokens.
- Проверить light/dark/system/custom.
- Проверить 1280x800, 860x620 и responsive breakpoints.
- Проверить portals, overlays, z-index, keyboard focus и reduced motion.

### Поднять версию

1. Обновить все version locations.
2. Добавить changelog.
3. Запустить relevant tests и build.
4. Собрать targets.
5. `qa:release --assets`.
6. Убедиться, что установленная `.app` действительно новый build.
7. Только после этого tag/release/push.

## 26. Checklist агента

Перед изменением:

- прочитать root `AGENTS.md`;
- определить владельца слоя;
- прочитать только нужные call sites и tests;
- проверить dirty worktree;
- не использовать реальные credentials в командах/логах.

Перед завершением:

- исправлена первопричина, а не generated output;
- client/server contracts синхронизированы;
- security boundary не ослаблена;
- выбран минимальный релевантный test set;
- remote feature проверена на disposable/live target либо явно помечен gap;
- docs обновлены, если изменились архитектура/контракты/state/release;
- не затронуты пользовательские несвязанные файлы;
- не заявлено «боевое тестирование» без фактического live evidence.

## 27. Связанные документы

- `README.ru.md` — русская пользовательская документация.
- `README.md` — английская пользовательская документация.
- `docs/codex-cli-knowledge-base.md` — устройство upstream Codex CLI,
  app-server, auth, state, sandbox, plugins, MCP и protocol.
- `docs/research.md` — официальные источники и сравнение сторонних решений.
- `design-qa.md` — визуальная концепция, найденные дефекты и QA evidence.
- `CHANGELOG.md` — release-level история изменений.

При обновлении Codex CLI или app-server сначала сверять upstream official docs и
реальный `model/list`/protocol текущей версии, затем обновлять bridge и эту базу
знаний.
