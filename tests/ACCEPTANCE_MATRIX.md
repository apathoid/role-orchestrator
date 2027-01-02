**Матрица требований и сценариев — единственная действующая копия в исходном репозитории.** M01–M04 — условия инженерной миграции, не новый runtime scope. Результаты выполнения и native gaps ведутся в [STATUS](../docs/roadmap/STATUS.md).

**Статусы реализации — в разделе наблюдений, [историческом отчёте C11R](https://github.com/apathoid/role-orchestrator/blob/cbd8e70baca3ab380a2ed3d43ae1fdd667616412/development/reports/C11R/INTEGRATION.md) и STATUS.md. A44–A53 покрыты автоматизированными тестами; A54 требует отдельной реальной native-приёмки и остаётся UNVERIFIED в native-части.** Foundation checks сами по себе не закрывают полные A41–A43. Эта матрица — задание для реализации тестов, не отчёт об успешном выполнении. Каждый будущий результат связывается с test path/run id и фактическим exit. Одно тестовое семейство может закрывать несколько строк.

Уровни: U — core/unit; C — adapter contract; I — subprocess/storage integration; E — end-to-end; N — native provider/client. Tests расположены в `tests/`, fixtures в `tests/fixtures/`, инструменты в `scripts/`; установочный package их исключает.

| ID | Требования | Сценарий и обязательное наблюдение | Уровень / владелец |
|---|---|---|---|
| A01 | R10,R25 | Build/import без Git и тестовых/инженерных каталогов; import не запускает процесс/сеть/чтение workspace | U/I C00,C12 |
| A02 | R01,R24 | Невалидные поля/version дают точный field error, корректный запрос без cwd принят | U C01 |
| A03 | R05,R23 | Дубликат request/decision/outcome не создаёт повторный dispatch; другой payload с тем же id отклонён | U/I C01,C03,C05 |
| A04 | R02,R13 | Простой вопрос -> один Controller -> final, ноль обязательных specialists/review | U/E C02 |
| A05 | R03,R16,R24 | Malformed Decision -> адресная correction, общий budget, без regex fallback/бесконечного retry | U C02 |
| A06 | R28,R16 | Уточнение/ответ продолжают тот же operation, расход и контекст сохранены | U/E C02,C10 |
| A07 | R01,R10 | В non-Git directory и без cwd работают применимые сценарии, нет git subprocess/discovery | U/E C02,C10 |
| A08 | R03,R04 | Handoff специалисту содержит цель, ограничения, выбранные refs; результат возвращён Controller | U/E C03 |
| A09 | R05 | Chain/diamond, cycle/unknown id, terminal vs model acceptance dependency различаются | U C03 |
| A10 | R03,R05,R16 | Два независимых worker выполняются одновременно, третий ждёт лимит без потери результата | U/I C03 |
| A11 | R06 | Replan добавляет/отменяет будущую работу; не меняет payload уже dispatch attempt | U C03 |
| A12 | R05,R26 | next_completion/all_requested дают правильный набор результатов; нет busy loop/duplicate Controller | U C03 |
| A13 | R03,R12,R13 | Disagreement двух моделей передан Controller; Host не голосует и не навязывает finalValidator | U/E C03 |
| A14 | R03,R13 | Неудача проверки не запускает host-fixed fix workflow; следующую операцию выбирает Decision | U/E C03 |
| A15 | R07,R08 | Review instruction не включает Host sandbox; standing permission не запрашивается повторно | U/C C04,C07,C08 |
| A16 | R08,R19 | Permission allow/deny/invalid option/late response после cancel привязаны к правильной попытке | U/C/E C04,C08,C10 |
| A17 | R09,R10 | Edit/index/branch/context change само по себе не вызывает cancel/reconcile/invalidation | U/E/N C04,C06,C12 |
| A18 | R17,R18,R24 | Required capability missing -> локальный отказ; optional streaming/usage unknown не блокирует вызов | C/I C04,C07,C08 |
| A19 | R14,R23 | Cancel до dispatch исключает внешнее действие; после dispatch сохраняет возможный эффект и provenance | U/I C03,C05 |
| A20 | R14,R18,R23 | Provider cancel/disconnect/late terminal: cleanup владельца, нет возрождения task или убийства чужого процесса | C/I/N C07,C08,C10 |
| A21 | R16 | Общий budget учитывает Controller/worker/correction/failure/resume, параллельные reservations не превышают лимит | U/I C03,C05,C11 |
| A22 | R16,R24 | Недоступная стоимость/usage явно unknown; жёсткий денежный предел не заявляется без enforcement contract | U/C C01,C03,C11 |
| A23 | R15 | Crash matrix reserve/dispatch/result/commit/ACK: никаких автоматических повторов unknown effect | I C05 |
| A24 | R15,R28 | Resume доставляет сохранённый итог без повторного worker; новый input имеет id, старый расход сохранён | I/E C05,C10 |
| A25 | R15,R26 | Unknown attempt ограничивает replay; независимое чтение/анализ другой операции продолжается | U/I C05 |
| A26 | R15,R23 | Store CAS конфликт повторяет только commit; single writer lock не блокирует проект/редактор | I C05 |
| A27 | R15,R26 | Corrupt operation / несовместимая version / disk error не скрываются и не уничтожают исправные операции | I C05,C11 |
| A28 | R15,R22 | Outcome commit неизвестен: перечитать attempt; потеря diagnostic sink не теряет durable result | I C05,C11 |
| A29 | R11,R24 | Host-observed, provider-reported, model claim, agent exit и tool exit не смешиваются | U/C C01,C06 |
| A30 | R17,R08 | Config priority/JSON path/version проверены; project config не добавляет endpoint/plugin/authority | U/I C04 |
| A31 | R20 | Новый provider plugin работает через прежний core; duplicate id/version/initialization errors адресны | C/I C09 |
| A32 | R20,R08 | Skill загружается как инструкции, не код/authority; запрет делегирования не выводится keyword heuristic | U/C C09 |
| A33 | R11,R12 | Finding reuse/supersede/disagreement сохраняют основания; нет merge по path и majority vote | U/E C06 |
| A34 | R11,R12 | Truncated/missing artifact/summary coverage видны; ограничения пользователя и unknown не пропадают | U/I C06,C11 |
| A35 | R13,R27 | Исторический PASS не выдаётся за новый; required check без подтверждения остаётся unverified в модельном fixture | U/E C06 |
| A36 | R11,R21,R22 | Retention/export/sink failure не изменяют semantic result; secrets/body capture default проверены | I C06,C11 |
| A37 | R25 | Установка пакета без tests/scripts/.agents/devDependencies/Git: clean install/build/package/API/CLI работают; в package нет fixtures | I/E C00,C12 |
| A38 | R18,R19 | Общие сценарии на двух настоящих исполнителях и внешнем ACP/Zed; версии, permissions, cancel/resume записаны | N C07,C08,C10,C12 |
| A39 | R20,R24 | External tool bridge валидирует schema, сохраняет permission/provenance; native tools не дублируются | C/I C09 |
| A40 | R21,R23,R26,R27 | Inspect/trace показывают owner/reason/budget/unknown; bounded logs и cleanup при нескольких operations | I/E/N C10,C11 |
| A41 | R29 | Product написан на JS ESM; JSDoc checker обнаруживает нарушение контракта; runtime работает без TS/checker/transpilation | U/I C00,C12 |
| A42 | R30,R25 | Locked Nix build/check, named/default apps, profile install, non-Git cwd, внешний state и работа без development подтверждены; NixOS отдельно проверен | I/E C10,C12 |
| A43 | R31 | GitHub CI фактически исполняет применимые проверки; missing обязательного harness/suite = FAIL; обязательные checks не скрыты; secrets отсутствуют | I C00,C12 |


## C12.0 — Инженерные критерии структурного перехода (проверяются по этапам)

| ID | Сценарий миграции | Проверяемый результат |
|---|---|---|
| M01 | Сохранение активного плана и инженерных знаний | После удаления `development/` агент начинает с AGENTS.md и находит в `docs/roadmap/` C12.1, статус, зависимости и действующие контракты; причины решений и отрицательные знания сохранены |
| M02 | Сохранение регрессии и обязательность CI | Каждый прежний проверяемый сценарий перенесён без ослабления assertions, tests/scripts запускаются из корня; отсутствие обязательной проверки даёт FAIL, а не ложный зелёный skip |
| M03 | Независимая установка продукта | npm tarball/Nix package вне checkout работают без tests/scripts/.agents/devDependencies/Git и не читают coding instructions; результаты с commit и exit |
| M04 | Документационная согласованность | Не осталось действующих ссылок на старые пути, scripts не создают `development/`, R25/A01/A37/A42/A43 и D10/D11/D14 обновлены, native UNVERIFIED не маскируется synthetic PASS |

M01–M04 выполняются в C12.0 и повторно проверяются в соответствующих C12.1/2/6/8/9. A01/A37/A42/A43 сохраняют действительный смысл до миграции, затем актуализируются; инженерные проверки не нужно искусственно связывать с новым runtime механизмом.

## C11R — обязательные проверки расширения (NOT RUN)

Нормативный контракт: [reasoning effort](../docs/REASONING_EFFORT.md). Шаги: [C11R](https://github.com/apathoid/role-orchestrator/blob/cbd8e70baca3ab380a2ed3d43ae1fdd667616412/development/plan/clusters/C11R_REASONING_EFFORT.md). Существующие зелёные suites не закрывают эти строки без проверки нового поведения.

| ID | Требования | Сценарий и обязательное наблюдение | Уровень / владелец |
|---|---|---|---|
| A44 | R17,R24,R32 | Config v1 без feature reference и с явно объявленным native не отправляет override; template default обязателен; null/empty/duplicate/default вне списка дают точный JSON path; прежний inline mapping отклоняется (C24) | U/I C11R.1–2 |
| A45 | R08,R17,R32 | Один xhigh у двух профилей разрешается в разные native values; новый доверенный level не требует правки core; порядок массива не выбирает default; project/skill не расширяет mapping/authority | U/I C11R.2 |
| A46 | R03,R05,R06,R32 | Параллельные workers одного профиля получают различные efforts, локальный отказ третьему не блокирует независимые actions; evidence может привести к следующему новому назначению; дубликат Decision не вызывает dispatch | U/C/I C11R.1,4 |
| A47 | R02,R03,R16,R33 | Один Controller без workers/новых внешних данных явно продолжает и меняет effort; повторные переходы в обе стороны разрешены до общего бюджета; next selection одноразовый, один активный Controller, нет forced delegation/anti-loop gate | U/I/E C11R.1,5 |
| A48 | R19,R24,R26,R33 | Неподдерживаемый стартовый/следующий собственный effort виден пользователю API/CLI/ACP; ни fallback, ни автоматического correction-вызова; независимые workers сохраняют результаты; explicit resume после допустимой настройки сохраняет operation/расход | I/E C11R.6 |
| A49 | R18,R20,R24,R32 | CLI/ACP передают точный native value перед prompt; native не меняет default; проверен launch precedence, model-specific options и однозначный selector; plugin без selectable поддержки даёт адресный отказ, native работает | C/I/N C11R.7–8 |
| A50 | R11,R13,R24,R32,R33 | Поддержанная передача без acknowledgment не блокирует результат; explicit rejection до prompt не запускает workload; mismatch после возможного dispatch сохраняет результат/эффект и не запускает replay; effort не доказательство качества | C/I C11R.7–8 |
| A51 | R05,R15,R23,R32,R33 | Crash до/после Decision/reserve/dispatch: pending выбор привязан ровно к одному attempt, позднее событие старой generation не меняет новый; старый snapshot без effort читается как not recorded; cancel не возрождается | U/I C11R.3,9 |
| A52 | R15,R17,R32 | Mapping изменён при прежнем level: прошлый route неизменен; idempotencyKey не переиспользуется для другого effective request; неизвестные исторические параметры не доказывают эквивалентность; unknown effect не превращается в none | U/I C11R.3,9 |
| A53 | R08,R16,R21,R22,R29,R32,R33 | Inspect/trace/export показывают choice/default/native value и атрибутированные факты; acknowledgment unknown не waiting; смена effort не сбрасывает ledger/grant; sink failure, redaction и evidence identity сохраняются | C/I/E C11R.7,10 |
| A54 | R18,R25,R30,R31,R32,R33 | Native probes на реально доступных CLI/ACP фиксируют versions, applied/submitted сведения, самостоятельный Controller и multi-model выбор; mocks не доказывают качество; Nix/package/removal и применимые CI suites проходят, недоступные native пути UNVERIFIED | I/E/N C11R.11–12,C12 |

Для A47 тест фиксирует разрешённость последовательности, а не предписывает модели чередовать уровни. Конечный общий бюджет — прежний ресурсный инвариант, не новая anti-loop политика. Для A50 подтверждение относится к сообщению провайдера о настройке, не к внутренним вычислениям модели.

## Правила доказательства

Mock Controller fixtures задают решения, позволяющие проверить Host. Они не доказывают реальное соблюдение инструкций LLM. Native acceptance дополнительно проверяет, что реальная модель получает достаточный контекст и может завершить задачи; её результаты не превращаются в математическую гарантию качества.

Отрицательные проверки должны контролировать forbidden effect: количество dispatch, отсутствие Git call, отсутствие повторного side effect, отсутствие секретов в экспортируемых данных. Только совпадения финального текста недостаточно.

Проверка протокола с fake ACP agent — C/I, даже если название fixture содержит native. Любой непроведённый обязательный сценарий остаётся UNVERIFIED с причиной. Нельзя менять ожидаемый результат ради прохождения, если он следует из утверждённого контракта.

## Наблюдения реализации

| ID | Состояние | Проверка |
|---|---|---|
| A01, A37, A41 | OBSERVED, foundation-часть | `check:package`, `check:removal`, `test:foundation`, в том числе отрицательная JSDoc fixture |
| A02, A03, A19, A22, A29 | OBSERVED, core-часть | `test:core`, `tests/core/core.test.js`, 6 тестов, exit 0 |
| A42, A43 | OBSERVED, Linux foundation-часть | [Foundation CI](https://github.com/apathoid/role-orchestrator/actions/runs/42388026539) |
| A04–A07, A19, A21, A24, A29 | OBSERVED, application-часть, синтетические порты | `test:integration`, `tests/integration/orchestrator.test.js`, 12 тестов, exit 0 |
| A08, A09 | OBSERVED, контракты handoff и графа | `tests/integration/handoff.test.js`, `tests/core/action-graph.test.js` |
| A08–A10, A12 | OBSERVED, сквозной scheduler с синтетическими портами | `tests/integration/delegation.test.js`; два параллельных workers, независимые операции и обе wait policies |
| A11, A13–A14, A19, A21–A22 | OBSERVED, core/application-часть | `test:core` и `test:integration`; отмена, перепланирование, неизвестные эффекты, общие лимиты и модельное разрешение разногласий |
| A18, A30 | OBSERVED, конфиг и синтетические capabilities | `tests/integration/configuration.test.js`; ограниченные project preferences, обязательный image input и неизвестный usage |
| A15–A17 | OBSERVED, Host и синтетический ProviderPort | `tests/integration/permissions.test.js`, `configuration.test.js`; отзыв grant, корреляция ответа, отмена и изменение рабочей среды |
| `A23` | OBSERVED, C05, Linux subprocess | `durable-dispatch.test.js`, девять границ SIGKILL вокруг reserve, dispatch, result, commit и delivery; фактический счётчик внешних эффектов, бюджет и корреляция revision/attemptId |
| `A24` | OBSERVED, C05 application/store | `durable-dispatch.test.js`, `resume.test.js`; сохранённый итог, новый input, текущий grant и сохранённый расход. CLI/ACP delivery относится к C10 |
| `A25` | OBSERVED, C05, синтетический провайдер | `resume.test.js`, `retry.test.js`; независимое действие при unknown и проверяемые основания retry |
| `A26` | OBSERVED, C05, Linux | `durable-dispatch.test.js`, `local-store.test.js`; повтор записи после CAS conflict и межпроцессный writer lock в state directory |
| `A27` | OBSERVED, C05, Linux и fault injection | `local-store.test.js`; повреждение/версия локальны, EROFS останавливает dispatch, запись восстанавливается без повторения эффекта |
| `A28` | OBSERVED, C05, Linux и fault injection | `durable-dispatch.test.js`; видимый неподтверждённый commit, повтор подтверждения исхода, отказ sync/async diagnostic sink |
| `A29` | OBSERVED, C06.1, синтетический ProviderPort и Linux store | `local-store.test.js`, `snapshot.test.js`: раздельные agent exit, tool exit и модельное сообщение, повторное открытие store, отказ при противоречивой атрибуции. Native adapters UNVERIFIED |
| `A33` | OBSERVED, C06.2, синтетические модели и Linux store | `local-store.test.js`, `orchestrator.test.js`: разногласие, supersedes, сохранение опор и повторное использование после открытия store, проверка ссылок и автора. Сквозная проверка кластера остаётся в C06.8 |
| `A34` | OBSERVED, C06.3, синтетический ProviderPort | `context.test.js`, `configuration.test.js`: байтовый лимит, excerpt с provenance, причины недоступности, дословные ограничения, отмены и unknown. Retrieval и summary проверяются в C06.4 |
| `A34` | OBSERVED, C06.4, синтетический ProviderPort и Linux store | `local-store.test.js`: bounded artifact fetch, отсутствие файла, выбор специалиста, точное разрешение между операциями, покрытие и авторство резюме после reopen |
| `A17` | OBSERVED, C06.5, тестовый ProviderPort и реальные изменения локальных файлов/Git | `mutable-context.test.js`, `configuration.test.js`: сохранение finding, выбор повторного чтения моделью, точное число dispatch и отсутствие отмены. Нативная часть остаётся для C12 |
| `A35` | OBSERVED, C06.6, тестовый ProviderPort и фактический subprocess | `assessment.test.js`: один tool exit до изменения, запрошенная проверка после изменения остаётся `unverified` по решению модели, проверены история, основания и количество dispatch |
| `A36` | OBSERVED, часть C06.7, локальный Linux store | `retention.test.js`: возраст/размер, сохранение истории и unknown, доступность общего blob, явный retention и повтор при ошибке unlink. Экспорт диагностики и обработка sink остаются в C11 |
| `A29`, `A33`–`A36` | OBSERVED, выход C06, синтетический ProviderPort и локальный Linux store | `context-quality.test.js`: повторное использование двух противоречащих findings, один новый dispatch специалиста, раздельные agent/tool exit, summary coverage, частичный итог, retention, трасса handoff без тел и отказ sink. Для A34/A36 экспорт, redaction и эксплуатационные пределы sink проверяются в C11. Native review UNVERIFIED |
| `A29`, `A33`, `A34` | OBSERVED, исправления C06 после ревью | `evidence-addressing.test.js`: две попытки с одной ссылкой провайдера сохраняют разные опоры после reopen. При сокращении истории Controller обнаруживает ранее неизвестную ссылку через каталог и передаёт выбранную запись специалисту. Синтетический ProviderPort и локальный store |
| `A18` | OBSERVED, часть CLI adapter | `codex-provider.test.js`, `provider-port.test.js`: обязательное интерактивное подтверждение блокируется до запуска; неизвестный необязательный usage остаётся неизвестным |
| `A20` | OBSERVED, CLI adapter и локальный Linux subprocess | `cli-process.test.js`, `codex-durable.test.js`, `provider-port.test.js`: адресная отмена и закрытие, сохранение поздних наблюдений, независимый процесс не остановлен. Нативная модель и внешний ACP остаются UNVERIFIED |
| `A38` | UNVERIFIED | [Проба Codex CLI](https://github.com/apathoid/role-orchestrator/blob/cbd8e70baca3ab380a2ed3d43ae1fdd667616412/development/reports/C07/CLI_NATIVE_PROBE.md) достигла HTTP 401 без ответа модели. Для A38 нужны успешные проверки с реальными исполнителями и ACP/Zed |
| `A16`, `A18` | OBSERVED, Generic ACP adapter и Linux subprocess | `acp-provider.test.js`: allow/deny, неизвестная опция, отмена параллельных запросов, обязательные возможности и negotiation, неизвестный usage |
| `A20` | OBSERVED, контракт ACP adapter | `acp-provider.test.js`: адресная отмена, поздний terminal, потеря транспорта, закрытие сессии и отсутствие ответа на cancel. Нативная часть UNVERIFIED |
| `A38` | UNVERIFIED, нативное рукопожатие ACP OBSERVED | [Проба Codex ACP 2.5.0](https://github.com/apathoid/role-orchestrator/blob/cbd8e70baca3ab380a2ed3d43ae1fdd667616412/development/reports/C08/ACP_ADAPTER.md) подтвердила ACP v1, но `session/new` не ответил до дедлайна. Модельный вызов и внешний клиент остаются открытыми |

### C10 — Пользовательские поверхности

| ID | Статус | Проверка |
|---|---|---|
| `A06`, `A07`, `A24` | OBSERVED, API / CLI / ACP fixture | `host-acp.test.js`, `host-cli.test.js`: уточнение, продолжение с сохранением расхода, повторная доставка без dispatch, запуск без Git |
| `A16` | OBSERVED, API / CLI / ACP fixture | `host-cli-permissions.test.js`, `host-acp.test.js`, `permissions.test.js`: реальные варианты запроса, адресный deny, unknown/late reply, отмена, unavailable |
| `A20` | OBSERVED, адаптеры и внешний ACP fixture | `host-acp.test.js`, `acp-provider.test.js`, `cli-process.test.js`: явная отмена, отсоединение транспорта, поздний результат и cleanup. Нативная часть открыта |
| `A38` | UNVERIFIED | Zed отсутствует в среде разработки. Контролируемые ACP-сессии подтверждают протокол и application semantics |
| `A40` | OBSERVED, C10 CLI presentation | Inspect показывает budget, route, attempts и unknown effects, trace/export ограничены технической проекцией журнала. Rotation и эксплуатационная приёмка относятся к C11 |
| `A42` | OBSERVED npm package и Nix x86_64-linux / Ubuntu | `check:package`, `check:removal`, [GitHub Actions](https://github.com/apathoid/role-orchestrator/actions/runs/42619871758) для `nix build`, named/default apps, profile install, non-Git cwd и внешнего state. Нативная приёмка NixOS остаётся UNVERIFIED |

## C11 — регрессионная приёмка Linux (OBSERVED)

C11.1: `tests/core/diagnostics-taxonomy.test.js` — semantics и корреляция direct/parallel/defer/recovery; C11.2: `tests/integration/diagnostic-sink.test.js` — bounded NDJSON/rotation/fault injection; C11.3: `diagnostic-redaction.test.js`; C11.4: `diagnostic-export.test.js`; C11.5: `host-cli.test.js`; C11.6: `diagnostic-races.test.js`; C11.7: `diagnostic-bounds.test.js`. OBSERVED: [CI 42799512219](https://github.com/apathoid/role-orchestrator/actions/runs/42799512219), `e980a05`, Linux x86_64, Node 24; 4/4 foundation, 19/19 core, 46/46 contracts, 181/181 integration, Nix flake/package PASS. A21/A22 подтверждены в части существующего ledger/unknown usage и пределов; A27/A28 — локальным durable store и failure-path regression; A29/A34 — контекстом и bounded diagnostics; A36 — retention, redaction, sink/export fault-injection; A40 — trace/inspect и lifecycle/race regression на fixture. Все эти пункты **OBSERVED только в соответствующей контрактной/интеграционной области**, а не end-to-end в реальном Zed. Native остаётся UNVERIFIED.

### C11 — замечания ревью (2026-11-10)

OBSERVED: [CI #42805542909](https://github.com/apathoid/role-orchestrator/actions/runs/42805542909), commit `25abd709965ddf162ef65124a3264d6f760cef89`: 4 foundation, 19 core, 46 contract, 190 integration, Nix/package PASS. `diagnostic-sink.test.js` проверяет 10 000 ошибок и backpressure stderr (P2-1); `diagnostic-export.test.js` и `runtime.test.js` проверяют redaction секретов во всех идентификаторах и route через trusted config (P2-2); `diagnostic-export.test.js` сравнивает durable event reasons/ids с core reducer (P2-3); `diagnostic-bounds.test.js`, `context.test.js` проверяют предел 1 КиБ при ссылках по 100 КиБ и доступность истории через ContextPort (P2-4); `host-cli.test.js` проверяет типы state/launch paths и неопределённость cwd (P3). Все эти подтверждения относятся к fixtures/contract/integration; нативные модели, ACP/Zed и NixOS остаются UNVERIFIED.

## C12.1 — Traceability требований к сценариям и наблюдениям

Единственный индекс R → A → regression. Это **сопоставление наличия/исполнения тестов**, а не утверждение, что каждому требованию доказан весь заявленный scope. Тесты приведены как проверяемые representatives, а не исчерпывающий список. Automated evidence: [CI 42874365595](https://github.com/apathoid/role-orchestrator/actions/runs/42874365595), Linux x86_64 / Node 24, commit `1341d75`; all mandatory root suites + package/Nix completed successfully. Native providers/Zed/NixOS отдельно UNVERIFIED.

| Требование | Сценарии | Исполненные тестовые пути / проверочные scripts | Доказанное и пробел |
|---|---|---|---|
| R01 | A02, A07, A80 | `tests/core/core.test.js`; `tests/integration/host-cli.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R02 | A04, A47 | `tests/integration/orchestrator.test.js`; `tests/integration/reasoning-controller.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R03 | A05, A08, A10, A13, A14, A46, A47, A80 | `tests/integration/delegation.test.js`; `tests/integration/reasoning-delegation.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R04 | A08 | `tests/integration/handoff.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R05 | A03, A09, A10, A12, A46, A51 | `tests/core/action-graph.test.js`; `tests/integration/delegation.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R06 | A11, A46 | `tests/integration/delegation.test.js`; `tests/integration/reasoning-controller.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R07 | A15 | `tests/integration/permissions.test.js`; `tests/contracts/acp-provider.test.js` | CI fixture/process PASS; реальные provider/client/NixOS части UNVERIFIED |
| R08 | A15, A16, A30, A32, A45, A53, A79 | `tests/integration/permissions.test.js`; `tests/integration/host-acp.test.js` | CI fixture/process PASS; реальные provider/client/NixOS части UNVERIFIED |
| R09 | A17, A80 | `tests/integration/mutable-context.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R10 | A01, A07, A17 | `tests/integration/host-cli.test.js`; `tests/integration/runtime.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R11 | A29, A33, A34, A36, A50, A80 | `tests/integration/context-quality.test.js`; `tests/integration/evidence-addressing.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R12 | A13, A33, A34 | `tests/integration/context-quality.test.js`; `tests/integration/assessment.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R13 | A04, A13, A14, A35, A50, A80, A81 | `tests/integration/assessment.test.js`; `tests/integration/delegation.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R14 | A19, A20, A79 | `tests/integration/durable-dispatch.test.js`; `tests/integration/cli-process.test.js` | CI fixture/process PASS; реальные provider/client/NixOS части UNVERIFIED |
| R15 | A23, A24, A25, A26, A27, A28, A51, A52 | `tests/integration/durable-dispatch.test.js`; `tests/integration/resume.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R16 | A05, A06, A10, A21, A22, A47, A53, A80 | `tests/integration/delegation.test.js`; `tests/integration/reasoning-controller.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R17 | A18, A30, A44, A45, A52 | `tests/integration/configuration.test.js`; `tests/integration/reasoning-config.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R18 | A18, A20, A38, A49, A54, A77, A78, A80, A81, A82, A85, A86 | `tests/contracts/provider-port.test.js`; `tests/contracts/acp-provider.test.js`; `tests/integration/codex-provider.test.js` | CI fixture/process PASS; реальные provider/client/NixOS части UNVERIFIED |
| R19 | A16, A38, A48, A81, A84, A86 | `tests/integration/host-acp.test.js`; `tests/integration/host-cli.test.js` | CI fixture/process PASS; реальные provider/client/NixOS части UNVERIFIED |
| R20 | A31, A32, A39, A49 | `tests/contracts/plugin-api.test.js`; `tests/integration/extensions.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R21 | A36, A40, A53, A77, A78, A79, A80, A82, A83, A84, A85 | `tests/integration/diagnostic-export.test.js`; `tests/core/diagnostics-taxonomy.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R22 | A28, A36, A53, A77, A83, A84, A85 | `tests/integration/diagnostic-sink.test.js`; `tests/integration/durable-dispatch.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R23 | A03, A19, A20, A26, A40, A51, A78, A79, A82, A83, A84, A85 | `tests/integration/cli-process.test.js`; `tests/integration/local-control.test.js` | CI fixture/process PASS; реальные provider/client/NixOS части UNVERIFIED |
| R24 | A02, A05, A18, A22, A29, A39, A44, A48, A49, A50 | `tests/integration/configuration.test.js`; `tests/integration/codex-output.test.js` | CI fixture/process PASS; реальные provider/client/NixOS части UNVERIFIED |
| R25 | A01, A37, A42, A54 | `tests/foundation/foundation.test.js`; `scripts/check-package.mjs` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R26 | A12, A25, A27, A40, A48, A78, A80, A85, A86 | `tests/integration/local-store.test.js`; `tests/integration/durable-dispatch.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R27 | A35, A40, A81 | `tests/integration/diagnostic-export.test.js`; `tests/integration/host-cli.test.js` | CI fixture/process PASS; реальные provider/client/NixOS части UNVERIFIED |
| R28 | A06, A24 | `tests/integration/resume.test.js`; `tests/integration/host-acp.test.js` | CI fixture/process PASS; реальные provider/client/NixOS части UNVERIFIED |
| R29 | A41, A53 | `scripts/check-javascript.mjs`; `tests/foundation/foundation.test.js` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R30 | A42, A54, A81 | `scripts/check-nix-install.sh`; `.github/workflows/ci.yml` | CI fixture/process PASS; реальные provider/client/NixOS части UNVERIFIED |
| R31 | A43, A54, A77, A80, A81, A82, A83, A84, A85, A86 | `.github/workflows/ci.yml`; `scripts/check-specification.mjs` | CI automated PASS в области соответствующих сценариев; качество reasoning/новых сред не устанавливается |
| R32 | A44, A45, A46, A49, A50, A51, A52, A53, A54 | `tests/integration/reasoning-delegation.test.js`; `tests/contracts/acp-provider.test.js` | CI fixture/process PASS; реальные provider/client/NixOS части UNVERIFIED |
| R33 | A47, A48, A50, A51, A53, A54 | `tests/integration/reasoning-controller.test.js`; `tests/integration/reasoning-failure.test.js` | CI fixture/process PASS; реальные provider/client/NixOS части UNVERIFIED |

### Неподтверждённые условия и отсутствие ложного PASS

- A38 и A54: два независимых реальных агента, Codex CLI/ACP модель, Zed, native thought-level и реальный расход — **UNVERIFIED**. Наличие разрешённого select-option/CLI flag не является подтверждением глубины мышления.
- A17/A20/A40: сценарии изменения workspace/cancel/diagnostics с subprocess и fixture — OBSERVED; произвольный реальный провайдер, side effects и внешний клиент требуют native пробы.
- A41/A42/A43: JS/checkJs, npm/Nix flake и Linux install вне checkout подтверждены на `1341d75`; запуск на настоящем NixOS, другие CPU/OS и реальное ACP окружение не подтверждены.
- M01: active roadmap/STATUS и AGENTS/.agents существует; проверен закончившийся CI после удаления `development`. Независимый новый coding-agent launch **UNVERIFIED**.
- M02: все 54 исходных test-файла перенесены, 4 обязательные suites и packaging checks исполнились, missing обязательных suites должен FAIL; semantic equivalence дополнительно рассматривается в C12.2.
- M03: synthetic clean npm/Nix вне checkout **OBSERVED в CI**; для native providers — UNVERIFIED.
- M04: docs/spec checker успешно прошёл на дереве без `development`; historical Git links остаются историческими, не runtime зависимостями.

## C12 — завершённый Linux CI baseline, незакрытые native обязательства (2026-11-10)

**OBSERVED:** [CI 42878217644](https://github.com/apathoid/role-orchestrator/actions/runs/42878217644), commit `70ababf`, Linux x86_64 / Node v24.21.0, SUCCESS: foundation 4/4, core 25/25, contracts 52/52, integration 217/217, acceptance 4/4, total 302/302, plus clean npm tarball, Nix flake/build/profile, actual NixOS module *evaluation* and checksum/reproducible archive. This is the latest complete automated acceptance evidence for C12.0–.2/.5–.9 and M01–M04 within the Linux/synthetic scope. It does **not** close native A38/A54 or all native portions of A17/A20/A40–A43/A49–A53; two real independent LLM sessions, real Zed client and NixOS live host remain **UNVERIFIED**. The single operational status is [roadmap STATUS](../docs/roadmap/STATUS.md), and the reproducible native verification protocol is [NATIVE_ACCEPTANCE](../docs/roadmap/NATIVE_ACCEPTANCE.md).

### C12R regression additions

| Acceptance | Regression evidence |
|---|---|
| A08, A32, A38 | `tests/integration/handoff.test.js`, `extensions.test.js`, `codex-provider.test.js`, `tests/contracts/acp-provider.test.js`: selected skill material/metadata, scope, unavailable/truncated and actual subprocess/ACP prompt. Regression PASS on C12R implementation HEAD; native behavior UNVERIFIED. |
| A09–A12, A19–A26, A28, A40, A44–A54 | `reasoning-failure.test.js`, `reasoning-controller.test.js`, `resume.test.js`: local Controller failure, ready reservation fairness, mixed durable worker recovery; regression PASS. |

C12R.4 regression additions: `tests/integration/context.test.js` (ambiguous legacy references, directory/fetch cause, oversized missing/retained/present artifact); existing `evidence-addressing.test.js`, `context-quality.test.js`, `mcp-context.test.js` and finding/summary tests cover scoped historical retrieval and attribution. Regression PASS on the implementation HEAD.

C12R.5: ACP contract tests distinguish observed output cap and malformed terminal; orchestration tests verify retained slot, addressed cleanup reason and late detach. Existing cancellation, partial output, process ownership and recovery fixtures remain required. Native deep failure cause is UNVERIFIED.

C12R.6.1–6.4: `tests/integration/c12r-coordination.test.js` combines chosen skill scope and actual rendered prompt, independent worker effort, addressed rejection, opposing findings and canonical evidence, model-chosen verification and high next-Controller effort, and partial final Assessment. Existing `delegation.test.js`, `reasoning-controller.test.js`, `reasoning-delegation.test.js` and `orchestrator.test.js` retain the distinct direct/one/multiple/continue/cancel/replan paths. Fixture strategies demonstrate available decisions, not actual model selection or improved quality. No new runtime workflow or mandatory review. Regression PASS.

**C12R.7 OBSERVED:** [CI 42973275738](https://github.com/apathoid/role-orchestrator/actions/runs/42973275738) on `4ecf0e50fa4d8ce70644d3c925190a8b0abff298`, Linux x86_64 / Node v24.21.0, SUCCESS, 310/310 (foundation 4, core 25, contracts 53, integration 224, acceptance 4), zero failed/skipped; root repeat, package/clean install, Nix flake/build/install and NixOS module evaluation PASS. Historical baseline 302/302 verified on `6ce64e9`. Existing R/A/M requirements unchanged; C12R.2 snapshot provenance and C12R.3 durable contract/diagnostic categories pass the expanded reasoning-snapshot/orchestrator tests. Native model choice, effort effectiveness, skill auto-discovery impact, original deep PROTOCOL_ERROR cause, actual CLI/ACP independence, live Zed and real NixOS remain UNVERIFIED. No native quality or efficiency improvement inferred from fixture counts. See [STATUS](../docs/roadmap/STATUS.md) and [NATIVE_ACCEPTANCE](../docs/roadmap/NATIVE_ACCEPTANCE.md).

### C12R.8 — адресные регрессии и пределы evidence (2026-11-11)

| Приёмка | Измеримый scope | Результат |
|---|---|---|
| A08, A29, A33, A34 | `tests/integration/context.test.js`, `evidence-addressing.test.js`, `context-quality.test.js`, `handoff.test.js` — per-Attempt refs, ambiguity, known unavailable reasons, selected worker context без обязательного Host file discovery | Существующий C12R.4 regression **PASS**; никакой новый defect не обоснован; реальный native output gap **UNVERIFIED** |
| A18, A20, A34, A38 | `tests/integration/retrieval-guidance.test.js` (2), `mcp-context.test.js` (2 transport variants) — optional model-selected retrieval instructions, действительный MCP list/fetch и Assessment | **PASS**, fixture/transport; native model choice **UNVERIFIED** |
| A18, A20, A40 | `tests/integration/mcp-bridge-limits.test.js` (3) — bounded loopback MCP, 64 уникальных calls, idempotent ID, 4-way concurrency peak, request/response limit; `tests/contracts/external-tools.test.js` сохраняет cancellations/permission | **PASS**, технические границы проверены; их достаточность для long-running native tasks **UNVERIFIED** |
| A08, A15, A32, A38, A54 | `handoff.test.js`, `c12r-coordination.test.js`, ACP/CLI contract fixtures — skill status/version, отсутствие Host semantic selection, реальные subprocess/tool prompt deliveries | **PASS в fixture scope**, native provider skills, Zed, independent providers **UNVERIFIED** |

**OBSERVED:** [CI 43022735065](https://github.com/apathoid/role-orchestrator/actions/runs/43022735065) и [43022743035](https://github.com/apathoid/role-orchestrator/actions/runs/43022743035) на `8506ec0aeda9996d4fa8cfdca9042b131efe196f`, Linux/Node 24, 315/315, 0 failed/skipped; root `npm test`, `npm run check`, package/removal, Nix/check/build/install и NixOS evaluation PASS. Это проверка source/fixture/CI, **не** нативная приёмка. Клиенты Zed, две независимые настоящие LLM с tools, реальные tool permissions/cancel/recovery, NixOS native и comparative quality/performance **UNVERIFIED**; см. [STATUS](../docs/roadmap/STATUS.md).

### C12R.8R — корректирующая техническая регрессия (2026-11-11)

| Сценарии | Фактически проверенная граница | Результат / остающийся gap |
|---|---|---|
| A18, A20, A28, A34, A40, A50 | `tests/integration/mcp-bridge-limits.test.js`: полный MCP HTTP JSON-RPC response budget, корректный post-execution `ToolResult` с `status/effect/callId/ref`, nonconforming fallback effect unknown, bounded projection без изменения durable receipt; actual `createExternalToolPort` read/write/unknown и отдельная oversized реализации `AttemptTools` | CI PASS; обычный ToolPort не достигает oversized fallback по штатному bounded output. Реальный native MCP overflow UNVERIFIED |
| A20, A25, A28, A40 | `tests/integration/mcp-bridge-limits.test.js`, `tests/contracts/external-tools.test.js`, `external-tool-review.test.js`: совместный call budget history/external в обоих порядках; 4 active + peak 5, duplicate/conflicting/non-finite ID, cancellation/late unknown receipt, закрытие transport, независимая другая operation/bridge и reopen локального Store | CI PASS на loopback/fixtures и local durable state; реальные native adapters/permissions после аварии UNVERIFIED |
| A04, A08, A13, A34, A38, A54 | `tests/integration/retrieval-guidance.test.js`: direct Controller без обязательного retrieval при опубликованных MCP tools; `mcp-context.test.js`: explicit history fetch/Assessment; `context-quality.test.js`, `c12r-coordination.test.js`: divergent findings, truncation, replan | Synthetic paths PASS. Содержательное решение настоящей модели и native A/B quality/performance comparison UNVERIFIED |

**OBSERVED:** [GitHub Actions 43030150864](https://github.com/apathoid/role-orchestrator/actions/runs/43030150864) и [43030159396](https://github.com/apathoid/role-orchestrator/actions/runs/43030159396) на `4c3f324e11b8d7ab851f893bafcbd492fd03f26d` — SUCCESS, 324/324, 0 failures/skipped; repeated root `npm test`, npm check, package/removal, Nix flake/build/install и NixOS **evaluation**. Синтетика не заменяет native C12.3/C12.4/A38/A54 или сравнительный real-model benchmark. Детали и ограничения — в [STATUS](../docs/roadmap/STATUS.md), будущий протокол — в [NATIVE_ACCEPTANCE](../docs/roadmap/NATIVE_ACCEPTANCE.md).


## C12R.9 — непрерывность Controller / проверка качества

| Контракт | Automated regression | Native quality / performance |
| --- | --- | --- |
| Отсутствие 128-record cap, 64+ КиБ, несколько Controller turns | `context-continuity.test.js`, `evidence-addressing.test.js`, `context.test.js` (CI outcome привязан к commit) | UNVERIFIED |
| Inline technical duplication без потери raw refs и провайдерского provenance | `context-continuity.test.js` и существующие evidence tests | UNVERIFIED |
| Шесть раздельных byte budgets, legacy alias и MCP fetch | `configuration.test.js`, `context.test.js`, `mcp-context.test.js` | UNVERIFIED |
| Derived operation map, completed uncertainty, bounded history | `context-continuity.test.js`, `resume.test.js` | UNVERIFIED |
| No-MCP optional request refs/cursor + прямое завершение + native tools | `context-continuity.test.js`, `retrieval-guidance.test.js`, `handoff.test.js` | UNVERIFIED |
| Provider ACK, memory/tokens, comparative A/B/C, Zed, NixOS runtime | **NOT ESTABLISHED** синтетикой; точные значения только при наблюдении | UNVERIFIED |

Сравнение baseline 64 КиБ / исходный код 256–512 КиБ / исправленная архитектура с одинаковыми real model, provider/adapter/skills, task, workspace и permissions остаётся обязательной частью native acceptance; число Workers или synthetic PASS само по себе не доказывает качество. Отдельная матрица C12R.9 не создаётся.


### C12R.9 review P1/P2 — адресные проверки (отдельно от настоящих моделей)

| Поведение | Автоматизированный путь | Статус приёмки native |
| --- | --- | --- |
| Не дублировать совпадающее по adapter-proof final Worker body | `tests/integration/codex-provider.test.js` (real CLI subprocess), `tests/contracts/acp-provider.test.js` (real ACP protocol subprocess), `context-continuity.test.js` (independent equal-text claims остаются) | UNVERIFIED |
| Не терять факт неизвестных эффектов / отмен / dispatch / pending при переполнении | `tests/integration/context-continuity.test.js`: 200 possible-effect attempts, 200 cancellations, unknown terminal, active dispatch, 1-byte budget, workCursor | UNVERIFIED |
| Позиция и raw source provenance без MCP | `context-continuity.test.js` positional nextController; `context-chunks.test.js` giant-ref/denied/stale/bad refs | UNVERIFIED |
| Сохранённые >64/128 КиБ без семантического Host compaction | `context-chunks.test.js`: UTF‑8/base64, chunks, full/truncated artifact, SHA‑256/integrity/retention, cancel, reopened store, MCP, no‑MCP Controller turns | UNVERIFIED |
| Текущие бюджеты независимы и alias только Controller | `configuration.test.js`, `context.test.js`, `mcp-context.test.js`, `context-chunks.test.js` | UNVERIFIED |

Итоговая строка **automated regression verified** должна ссылаться на конечный green CI и его точный HEAD; успешный исходный C12R.9 commit `1633a30` не подтверждает эти review fixes.

### C12R.9 review — фактический статус CI после кодовых исправлений

**OBSERVED:** исходный `1633a30` — два SUCCESS workflows (см. [STATUS](../docs/roadmap/STATUS.md)). Review code через `edc0f8a` содержит регрессии для Codex CLI/ACP, полной технической карты, stale/ambiguous/denied positional refs, состояния после restart, 64/128 КиБ byte-chunks (включая malformed UTF‑16), missing/retention/in-flight cancel и no-MCP Controller. Исторически адресные тесты ожидали GitHub Actions из-за застрявших jobs. Последующий полный CI на `daefdbc` (43106917665) и исторический runtime `d57c11e` (43174314648) SUCCESS; промежуточные FAIL не являются текущим состоянием. Нативная модель/Zed/NixOS и сравнительная A/B/C приёмка — **UNVERIFIED**. Не менять эту матрицу на PASS до наблюдённого SUCCESS итогового SHA.

### C12R.9 повторное ревью — независимость транспортов и performance

| Проверка | Наблюдаемая регрессия | Native status |
| --- | --- | --- |
| Controller 8 КиБ + ContextPort 64 КиБ | `context-chunks.test.js`: optional model-selected Controller continuation, несколько base64 частей, непрерывные `offset/nextOffset`, полное восстановление сохранённого UTF-8 | UNVERIFIED |
| `fetchMaxBytes=128 КиБ` + per-call `maxBytes=4096` | `context-chunks.test.js`: все части укладываются в ограниченный сериализованный ответ, malformed limits reject | UNVERIFIED |
| `fetchMaxBytes=512 КиБ` + MCP 256 КиБ | `context-chunks.test.js`: ответ MCP включая JSON-RPC не превышает transport bound; nextOffset даёт возможность собрать весь body | UNVERIFIED |
| Последняя страница / нулевой прогресс workMap | `context-continuity.test.js`: нет phantom nextCursor, budget stall и invalid cursor различаются | UNVERIFIED |
| Повторное чтение 4 МиБ артефакта через разные ContextPort | `context-chunks.test.js`: actual I/O bytes не увеличиваются пропорционально числу страниц; stat-backed SHA cache, corruption/missing/caller mutation | UNVERIFIED |

Synthetic subprocess/CI PASS не означает проверенного качества поведения настоящих моделей. Итоговые results — только в STATUS и CI конечного HEAD.

### C12R.9 повторное ревью — workMap continuity and disposition

| Проверка | Regression | Status |
|---|---|---|
| Growing Controller history / stable journal-prefix pages | `context-continuity.test.js`, real orchestrator nextController.contextRequest, exactly one row per page, new retry Worker, no skips/repeats | **PASS (synthetic)** |
| Accepted-only execution disposition, cancellation/effect, duplicate admission | `context-continuity.test.js`, authoritative applyEvent/admitActions transitions, deferral vs terminal, omitted cancellations preview | **PASS (synthetic)** |
| Mutable lifecycle and durable cursor | accepted→Attempt, late outcome, retry, file-store reopen and real Controller recovery, snapshot decode | **PASS (synthetic)** |
| End, invalid cursor, budget | explicit end/stall and invalid historical offset; strict v1 Decision validation | **PASS (synthetic)** |

**OBSERVED:** [CI 43174314648](https://github.com/apathoid/role-orchestrator/actions/runs/43174314648) на `d57c11ee414de13d8451202d28a9b19a36f0edd1`, 367/367 (280 integration), 0 failures/skipped, checkJs, package, Nix build/install and NixOS evaluation SUCCESS. Native integration и comparative real-model quality/performance остаются **UNVERIFIED**.

### C12R.9 final P2 — history directory (synthetic)

| Проверка | Regression (`history-directory.test.js`) | Result |
|---|---|---|
| Growing prompt-only Controller directory | 256 KiB and 6000-byte budgets, 31 observations/Decision per turn, findings, new Worker, exact prefix and fresh traversal | PASS |
| Page size/count/visibility/positional refs | 32/8192, long refs, selected scope, invalid/end/closed | PASS |
| Partial delivery | refs consume budget, materialization and final packing, zero rows, tiny error/end coverage | PASS |
| Late observation/outcome | stable prefix membership and event-local positions, ambiguous legacy slot, canonical body | PASS |
| MCP | actual HTTP context_list across bridges with growing journal, same cursor contract | PASS |
| Recovery | snapshot encode/decode, file-store reopen, real Controller continuation | PASS |
| Decision v1 | structured cursor, 0, legacy numeric decode, malformed reject; contextCursor independent | PASS |

**OBSERVED:** [CI 43183117068](https://github.com/apathoid/role-orchestrator/actions/runs/43183117068) на `2cff795bcf851f05cba7febd1d7dc740bab99d96`, 375/375 (288 integration), 0 failed/skipped/cancelled; checkJs, package, Nix build/install, NixOS evaluation SUCCESS. Native real models/Zed/NixOS runtime and comparative quality/performance remain **UNVERIFIED**.


### C12R.10 — Controller contract and transport (synthetic)

| Проверка | Regression | Evidence status |
|---|---|---|
| Shared Decision v1 example, required findingRefs, actual ids and admission; exact user answer | `controller-contract.test.js` (direct structured ProviderPort, Markdown/Unicode/JSON string) | **PASS (synthetic)** |
| Actual CLI/ACP prompt and text parsing/correction | `codex-provider.test.js`, `acp-provider.test.js`, `acp-contract-agent.js`: current cursor types, invalid JSON/non-object/depth/missing field, preserved tool effects and exact answer | **PASS (synthetic)** |
| Strict contract and no repair | `controller-contract.test.js`, existing core decoder tests and `orchestrator.test.js`: fenced/malformed, valid primitives, array, depth, field/enum/admission, bounded correction | **PASS (synthetic)** |
| Explicit Host Catalog rejection, independent Workers and permissions | `controller-contract.test.js`, existing `handoff.test.js`, `delegation.test.js`, `permissions.test.js`, CLI/ACP contract regressions | **PASS (synthetic)** |
| Invalid Decision with proposed additions, live accepted Worker and unknown effect | `controller-contract.test.js`: no rejected dispatch or replay; existing recovery/cancel tests preserve provenance | **PASS (synthetic)** |
| C12R.9 pagination, bounded context, positional refs, recovery, and prior native obligations | existing `context-continuity.test.js`, `history-directory.test.js`, `context-chunks.test.js`, other suites | **PASS (synthetic)** |

**OBSERVED:** [CI 43247177766](https://github.com/apathoid/role-orchestrator/actions/runs/43247177766) on `823b993fee85298fdc3d99431ada67f8436e8c33`: 381/381, 0 failed/skipped/cancelled, full root npm test and all Nix/package/specification checks SUCCESS. The evidence-only follow-up has its own CI; [STATUS](../docs/roadmap/STATUS.md) records the actual verified implementation SHA. Real models, real Zed, NixOS runtime and comparative quality/performance remain UNVERIFIED; synthetic PASS is not native acceptance.


### C12R.10R — transport clarity and native transparency (synthetic)

| Проверка | Regression | Evidence status |
|---|---|---|
| Decision A in ordinary native tool result; final A, B or invalid | tests/contracts/acp-provider.test.js, tests/fixtures/acp-contract-agent.js: actual ACP SDK/subprocess tool_call/update, observe gate before end_turn, no premature admission/reservation/Worker, final admission or correction; source/ref and outcome | **PASS (synthetic)** |
| Same three variants, including fenced final text | tests/integration/codex-provider.test.js: actual CLI JSONL command_execution and agent_message, exit/turn contract, accepted/reserved/dispatched action and actual Worker output, tool/agent/model provenance | **PASS (synthetic)** |
| Model-facing boundary, nested refs and optional reason | tests/integration/controller-contract.test.js, codex-provider.test.js and ACP prompt fixture: actual delivered instructions, valid example, missing findingRefs, reason:null rejection and omitted reason success | **PASS (synthetic)** |
| Native transparency and optional history | ACP native subagent tool observation without bridge/Host Worker; missing no-MCP ref without phantom Action; existing capability/Catalog/permissions/context/recovery/cancellation tests | **PASS (synthetic)** |
| Prior Decision message A, later B; tool-only turn; prior A and no new message | acp-provider.test.js / acp-contract-agent.js / codex-provider.test.js: actual transport, journal/admission/reservation/dispatch, ACP observe gate, named vs anonymous, CLI missing message technical waiting | **PASS (synthetic)** |
| ACP result provenance across output resets | anonymous prior message / new empty named message: no stale outputObservationRef, earlier observations retained; correction without fallback | **PASS (synthetic)** |
| Exact optional reason and current prompt payload | controller-contract.test.js: null/empty/whitespace rejected; omitted/non-empty accepted unchanged. Actual direct/ACP/CLI Controller payload and Worker envelope separation | **PASS (synthetic)** |

Synthetic wire events prove adapter and Host coordination only, not real LLM comprehension or quality. **OBSERVED:** [CI 43305179978](https://github.com/apathoid/role-orchestrator/actions/runs/43305179978) on `c10b323f28ccbe0ee05b3f815640d0415ab452e0`, 389/389 root tests, 0 failures/skips/cancellations; all required Nix/package/specification checks SUCCESS. See [STATUS](../docs/roadmap/STATUS.md). Review follow-up **OBSERVED:** [CI 43308261449](https://github.com/apathoid/role-orchestrator/actions/runs/43308261449) on `9e80b19641f9e3df2aaa89a807e553121d0553e1`: 398/398 root tests, 0 failures/skips/cancellations; full required Nix/package/specification checks SUCCESS. Red baseline [CI 43307699883](https://github.com/apathoid/role-orchestrator/actions/runs/43307699883) on `028c9b8` reproduced stale ACP result identity; fixed in `36bb276`. Real native C12R.10.7/.10R.7 and prior native obligations remain UNVERIFIED.

### C12R.10R follow-up — evidence attribution and ACP teardown

| Контракт | Регрессия | Статус |
|---|---|---|
| Matching trusted Host observation preserves Outcome source; exit, aliases, Attempt isolation and late history unchanged | `evidence-addressing.test.js`, `orchestrator.test.js`, actual ACP reasoning/process `acp-provider.test.js` with ContextPort and durable reopen | **PASS (synthetic)** |
| ACP intentional close identity vs genuine stream errors, first teardown and cancellation/deadline, invalid Decision and partial evidence | `acp-provider.test.js` actual SDK fixture, `cli-process.test.js` real subprocess and injected cleanup EPERM | **PASS (synthetic)** |

**OBSERVED:** [CI 43468204790](https://github.com/apathoid/role-orchestrator/actions/runs/43468204790), job 132032898957, implementation SHA `699237ecfb41990bf9875d5625ee956a7d04354a`: full npm test 408/408 (4 foundation, 25 core, 67 contracts, 308 integration, 4 acceptance), zero failed/skipped/cancelled; all specification/checkJs/import, package/removal/clean install, Nix flake/build/install/NixOS evaluation, release evidence and unchanged lock-file checks SUCCESS. F0 SDK close identity observed on the existing synthetic ACP subprocess fixture. Native integration and comparative quality/performance remain **UNVERIFIED** (F4; see [STATUS](../docs/roadmap/STATUS.md)); no real model or real Zed/NixOS runtime acceptance claimed.

## C13 — Interaction and activity engineering acceptance

| ID | Требования | Сценарий и обязательное наблюдение | Уровень / владелец |
|---|---|---|---|
| A55 | R11,R18,R21,R22 | Optional bound activity, equal/missing native IDs, no subscriber/slow/throwing, identical model context/journal/dispatch: `tests/integration/activity.test.js` | C/I C13.1,.3,.6 |
| A56 | R08,R18,R19,R23 | Actual SDK raw/negotiated capability, explicit extension route, scoped request/reply/notification, wrong owner, permissions/FS: `tests/contracts/acp-extension-probe.test.js`, `tests/integration/host-acp.test.js` | C/I C13.2 |
| A57 | R11,R18,R21 | Actual ACP/CLI subprocess native events before terminal, unchanged observations/output, no inferred audience/finding: `tests/contracts/acp-provider.test.js`, `tests/integration/codex-provider.test.js` | C/I C13.3 |
| A58 | R08,R14,R16,R19,R28 | Live native input, manual/handler ownership, correlation, duplicate/late/invalid reply, deadline, cancel, standard ACP form: `tests/integration/interactions.test.js`, `tests/integration/host-acp.test.js` | I C13.4 |
| A59 | R21,R22,R23,R26 | Count/byte bounded delivery, gap, sink isolation, oversized activity, local owner token/scope/answer binding and same result: `tests/integration/delivery.test.js`, `tests/integration/local-control.test.js` | I C13.5 |
| A60 | R01,R03,R09,R10,R13,R16,R18,R31 | Parallel workers, non-Git changed file, deterministic no/fast/slow/throwing comparison, actual counts and fixture metrics, all prior mandatory suites; `tests/integration/activity.test.js`, existing delegation/recovery/context/skills/reasoning/permissions tests | I/E C13.6 |
| A61 | R13,R18,R19,R27,R30,R31 | Two actual executors/client, comparable before/after task/model/effort/budgets, native activity/interaction/clarification/continuation/cancel/relay/skills, real usage/latency and completeness; unavailable channels UNVERIFIED | N C13.7 |

C13.0–.5 fixture and CI evidence is recorded in [STATUS](../docs/roadmap/STATUS.md). C13.6 current full CI and C13.7 native/comparative remain separately tracked there. No fixture or provider installation is native acceptance.

**C13 engineering OBSERVED:** [CI 43649941333](https://github.com/apathoid/role-orchestrator/actions/runs/43649941333) exact `01457b373cf5bd8946d04031bb7a9fc1f247d00a`, 424/424, zero failures/skips/cancellations, all mandatory checks. A55–A60 fixture/engineering PASS. A61 actual native/comparative **UNVERIFIED**, blockers and next probes in [NATIVE_ACCEPTANCE](../docs/roadmap/NATIVE_ACCEPTANCE.md#c137--actual-native-and-comparative-disposition). No F4/C12 native closure.


## C14 — Client presentation acceptance

| ID | Требования | Сценарий и обязательное наблюдение | Уровень / владелец |
|---|---|---|---|
| A62 | R18,R21,R22 | Pure modes, native source/scoped IDs, accepted findings vs live reports, safe terminal display, gap and partial outcome: `tests/integration/presentation.test.js` | I C14.1 |
| A63 | R08,R14,R19,R22,R23 | Direct/attached CLI owner, permission options, native form, selection/EOF/cancel/unavailable, machine stdout compatibility: `tests/integration/cli-ux.test.js`, `host-cli.test.js`, `local-control.test.js`, actual Linux PTY transport fixture `tests/pty/cli.test.js` | I C14.2,.4 |
| A64 | R08,R18,R19,R21,R23 | Actual SDK standard ACP native thinking/tool/plan, scoped parallel IDs, no synthetic updates or ambiguous messages, final once/load/clarification/background routing: `tests/integration/host-acp.test.js` | I C14.3 |
| A65 | R01,R03,R09,R11,R13,R16,R18,R21,R26,R31 | All existing mandatory C13/baseline tests; identical deterministic execution across delivery modes, bounded slow/failing consumers and gap handling; CLI mode compatibility and SDK transport checks; installed package and Nix checks | I/E C14.4 |
| A66 | R13,R18,R19,R27,R30,R31 | Actual native executors/model settings, real CLI terminal and Zed/graphical client, native input/tools/finding as supported, matched comparative task/quality/latency; precise UNVERIFIED per unavailable capability | N C14.5 |

**C14 engineering OBSERVED:** [CI 43651158169](https://github.com/apathoid/role-orchestrator/actions/runs/43651158169), exact `42f65def24649dd28360c3ea8fc553e187206493`, 432/432 root tests plus 2/2 actual Linux PTY transport fixtures; zero failures/skips/cancellations, all mandatory checks including Nix/package/release evidence. A62–A65 engineering/fixture PASS. A66 real native model/client and comparative quality/performance **UNVERIFIED**; precise blockers and executable probes in [NATIVE_ACCEPTANCE](../docs/roadmap/NATIVE_ACCEPTANCE.md#c145--actual-native-and-comparative-disposition). No real LLM or graphical widget claim; A61/F4/C12 native obligations remain open.


## C13R / C14R — corrective interaction and presentation acceptance

| ID | Требования | Проверяемый сценарий / тесты | Уровень |
|---|---|---|---|
| A67 | R08,R14,R19,R23 | Reply rejection, lost-before/lost-after, timeout, parallel pending, polling failure, EOF/no automatic replay: `tests/integration/local-control.test.js` C13R.1 | I/socket |
| A68 | R08,R14,R19,R23 | Original work binding reconnect after last owner disconnect, settled input rejected, observer/no capability escalation, no redispatch: `local-control.test.js` C13R.2, C14 view; `tests/pty/cli.test.js` attached | I/PTY |
| A69 | R21,R22,R26,R31 | Ordered bounded normal finish, blocked/throwing/disconnected consumer, gap, no replay, final independently: `delivery.test.js`, `cli-ux.test.js`, `local-control.test.js`, `host-acp.test.js`; C14R.5R actual Writable callback/throw/error/close/timeout/late callback and final independent | I |
| A70 | R11,R18,R21,R27 | Long actual Codex subprocess beyond raw capture, result/terminal/usage/exit/evidence limits and malformed/oversized/incomplete stream, explicit late denial, no/fast/slow/throwing consumer equivalence: `codex-output.test.js`, `codex-provider.test.js`, existing process regressions; C13R.4R 1100 small commands journal/refs/fetch/snapshot, tiny/large byte bounds and exact omission | I/subprocess |
| A71 | R18,R21,R23 | ACP anonymous/identified native source and scoped IDs, Codex item identity: `presentation.test.js`, `host-acp.test.js` C14R.1 | I/SDK |
| A72 | R08,R14,R19,R23 | Old Worker A while new prompt B, permission/form/FS/extension request/notification and return to A: `host-acp.test.js` C14R.2 | I/SDK |
| A73 | R21,R22 | Consecutive native text only, parallel source switch and input boundary: `cli-ux.test.js`, `tests/pty/cli.test.js` C14R.3 | I/PTY |
| A74 | R18,R21,R22,R26,R31 | Measured repeated full snapshot cost; immutable scoped committed findings, no sink/unscoped body, bound invocation identity: `local-control.test.js`, `delivery.test.js`, `host-acp.test.js` | I |
| A75 | R21,R22 | Human TTY final/clarification escape/control display; Unicode/newline and raw JSON/redirected stdout preserved: `tests/pty/cli.test.js`, `host-cli.test.js`, `presentation.test.js`; C14R.5R broken CLI Writable does not change direct JSON or attached terminal result/permission | I/PTY |
| A76 | R18,R21,R22,R23 | Negotiated standard ACP notices, actual lifecycle/accepted findings, no notice without capability, no load replay/new-prompt contamination: `host-acp.test.js` C14R.6 | I/SDK |

C13R/C14R actual baseline and per-step evidence in [corrective roadmap](../docs/roadmap/C13R_C14R_INTERACTION_RELIABILITY.md) and [STATUS](../docs/roadmap/STATUS.md). A67–A76 engineering fixture PASS: [CI 43688606063](https://github.com/apathoid/role-orchestrator/actions/runs/43688606063), exact implementation/documentation SHA `bd2c93333e1f1d7851ad4b2d5955236c4f43b89e`, 448/448 root + 4/4 actual Linux PTY, zero failures/skips/cancellations, all mandatory package/Nix/release/lock checks SUCCESS. A61/A66 and F4/C12 real model/client and comparative obligations remain UNVERIFIED; see [NATIVE_ACCEPTANCE](../docs/roadmap/NATIVE_ACCEPTANCE.md).


**C13R.4R / C14R.5R final corrective engineering PASS:** [CI 43691063762](https://github.com/apathoid/role-orchestrator/actions/runs/43691063762), exact combined implementation SHA `b1ae0c88c54fdb99c3c39ecc01c97bf3288c329d`, 455/455 root + 4/4 actual Linux PTY, zero failures/skips/cancellations, all mandatory package/Nix/release/lock checks SUCCESS. Existing A69/A70/A75 coverage extended, seven new integration tests (no removed/weakened tests). C13R.4R red-only `6d323bd6` CI 43690793449 actual adapter observation count 1024 vs 1100, corrected actual adapter + Coordinator journal + attributed outputRefs + fetch/snapshot; all four activity modes equivalent; bounded tiny/large streams, exact omissions, latest terminal/result and late decline. C14R.5R actual Writable confirmation/error/close/timeout/late callback, unavailable prompt/no synthetic answer, non-rejecting local reports, direct execution/JSON and attached socket terminal result. Native/comparative A61/A66/F4/C12 remain UNVERIFIED, not substituted by fixtures. See STATUS and corrective roadmap.


## C15 — rich presentation and transcript

| ID | Requirements | Acceptance evidence | Level |
|---|---|---|---|
| A77 | R18,R21,R22,R31 | Scoped committed facts, trusted CLI styles, streaming source/escape boundaries, readable native tools/findings, permission/form exact choice: `presentation.test.js`, `delivery.test.js`, `cli-ux.test.js`, Linux PTY | I/PTY |
| A78 | R18,R21,R23,R26 | ACP default attributed inline, explicit notices, native updates and independent final/interaction, bounded queues: `host-acp.test.js`, `delivery.test.js` | I/SDK |
| A79 | R08,R14,R21,R23 | Exact session request/response boundaries, A→B→A, historical retry and repeated load, background attribution: `host-acp.test.js` | I/SDK |
| A80 | R01,R03,R09,R11,R13,R16,R18,R21,R26,R31 | Existing full regression, mode equivalence, measured deterministic presentation comparison and bounds; package/Nix/CI | I/E |
| A81 | R13,R18,R19,R27,R30,R31 | Real installed CLI and Zed/native model/provider, matched comparative quality/latency; explicit UNVERIFIED when unavailable | N |

C15 A77–A80 engineering verification: see exact checkpoint and CI in [STATUS](../docs/roadmap/STATUS.md). A81 native model/graphical client and matched comparative acceptance UNVERIFIED; existing F4/C12/A61/A66/C13R/C14R obligations remain open.


## C15R — presentation quality and fidelity (engineering PASS / native UNVERIFIED)

| ID | Requirements | Acceptance criteria / expected evidence | Level |
|---|---|---|---|
| A82 | R18,R21,R23,R31 | Actual native tool ID, sparse updates, same ID across attempts/different IDs same text, duplicate suppression, terminal/failure/unknown, gaps/eviction, distinct modes; red/green complete fixture transcript | I/SDK |
| A83 | R21,R22,R23,R31 | Rich append-only full transcript with source/Thinking blocks, exact streamed text modulo display decoration/sanitization, findings/permissions, direct/attached actual PTY, color/plain/narrow, slow/failed writes, gap and cancel | I/PTY |
| A84 | R19,R21,R22,R23,R31 | Authoritative final/clarification once before summary on shared human TTY, exact attempt/dispatch/budget counts, partial/unknown/cancel, unchanged machine/redirect/exit | I/PTY |
| A85 | R18,R21,R22,R23,R26,R31 | Live/history outcome report classification (ordinary/late/discrepancy/duplicate, explicit fallback when not recorded), stable IDs and exact A→B→A/old retry/boundaries; bounded resources, full execution equivalence, full CI and baseline measurements | I/SDK/E |
| A86 | R18,R19,R26,R31 | Installed native CLI visual re-acceptance and real ACP client, matched real task/model/usage/latency and separate changed skill diagnosis; unavailable explicitly UNVERIFIED | N |

C15R A82–A85 engineering PASS: [CI 43713292671](https://github.com/apathoid/role-orchestrator/actions/runs/43713292671), exact implementation `9c09318f729b20fa989e1d4c6474a7eea7c0eff5`, 476/476 root + 7/7 actual Linux PTY, full mandatory Nix/package/release and red/green/matched fixture benchmarks PASS. A86 real native/visual/comparative UNVERIFIED; [actual transcripts and measurements](../docs/roadmap/C15R_TRANSCRIPT_EVIDENCE.md). See [C15R](../docs/roadmap/C15R_PRESENTATION_QUALITY.md) and [STATUS](../docs/roadmap/STATUS.md). Earlier A77–A80 exact-SHA CI evidence retained; A81 and F4/C12/C13/C14/C13R/C14R native/comparative obligations remain open.


## C15R.6 — CLI interaction safety and presentation refinement

| ID | Requirements | Required observations / regression sources | Level |
|---|---|---|---|
| A87 | R08,R14,R19,R21,R23 | Permission positional/native-id collision and request-bound partial input, expire/reconnect/observer/no unintended grant: cli-ux.test.js, local-control.test.js, Linux PTY | I/PTY |
| A88 | R18,R19,R21,R23 | Pinned ACP 2.4.0 typed form projection, oneOf/enum/anyOf, free text and multiple fields, constraints, skip/cancel and original response identity: cli-ux.test.js, host-acp.test.js, PTY | I/SDK/PTY |
| A89 | R21,R22,R23 | One Thinking source across many readline chunks, delivered text and original typed reply, direct/attached: cli-ux.test.js, PTY | I/PTY |
| A90 | R18,R21,R22,R31 | Distinct native tools with same title, monotonic bounded aliases, sparse/terminal, human Markdown final authority, machine stdout: cli-tools.test.js, cli-ux.test.js, PTY | I/PTY |
| A91 | R08,R14,R21,R26 | Partial orphan/mixed historical associations and exact known boundaries, no guessed answer; long/repeated/aborted load: acp-history.test.js, host-acp.test.js | I/SDK |
| A92 | R01,R03,R09,R11,R13,R16,R18,R21,R26,R31 | Red/green baseline, deterministic mode equivalence, complete root/PTY/Nix/package/release checks, overhead and architectural audit | I/E |
| A93 | R13,R18,R19,R27,R30,R31 | Real installed CLI and graphical ACP, actual native question, paired changed skill and comparative outcome/latency/usage | N |

C15R.6 A87–A92 engineering PASS on `804bbaa24f606dc5be79a27db303489dda1dd27f`, [CI 43957276791](https://github.com/apathoid/role-orchestrator/actions/runs/43957276791) (485 root / 9 PTY). Subsequent C15R.6R follow-up was verified at `8b9be91a96f4657dd861647da13808f86f548e93`, [CI 44035000221](https://github.com/apathoid/role-orchestrator/actions/runs/44035000221) (500 root / 9 PTY). A93 installed/native/comparative UNVERIFIED. Earlier A81/A86/F4/C12/C13/C14/C13R/C14R remain open.


## C15R.6R — CLI interaction corrective regression

| ID | Requirements | Evidence required before PASS | Level |
|---|---|---|---|
| A94 | R14,R19,R21,R23 | Provider regex pathological red subprocess, bounded worker match/mismatch/invalid/timeout/cancel, concurrent permission unaffected, :json typed validation; typed :cancel/:decline while a regex is pending, worker abort, no late accept/error, exact action and current request correlation | I/E |
| A95 | R18,R19,R21,R23 | Pinned SDK native form >128 fields, bounded choices paging, empty Enter, exact optional/required, original field keys including __proto__, verified reply ownership | I/SDK |
| A96 | R18,R21,R22,R23 | Compact native tool locations/descriptions plus short aliases; original source question attribution and lifecycle identity; delivered details preserved in debug | I/PTY |
| A97 | R08,R21,R26 | Same known orphan initial/middle/trailing continuation in inline and notices; exact session turns/history classification, no fabricated response or execution | I/SDK |
| A98 | R01,R03,R09,R11,R13,R16,R18,R21,R26,R31 | Full regression and CI on corrective HEAD: checkJs, suites, Linux PTY, package/Nix/lock/release, side-effect equivalence | I/E |
| A99 | R13,R18,R19,R21,R31 | Real PTY actual SDK bounded regex, independent native questions/permissions/tools, authoritative single final and no unresolved ACK auto-replay; input-bound cancellation/decline during async validation, external abort, next valid form and stale alias safety | I/PTY |
| A100 | R13,R18,R19,R27,R30,R31 | Real installed native RO, provider/changed-skill comparison, Zed ACP and visual/quality/latency re-acceptance, precise blocker when unavailable | N |

C15R.6R A94–A99 **ENGINEERING PASS**: `8b9be91a96f4657dd861647da13808f86f548e93`, [CI 44035000221](https://github.com/apathoid/role-orchestrator/actions/runs/44035000221) SUCCESS (500/500 root, 9/9 actual Linux PTY, complete Nix/package/release). Dedicated real-module baseline-vs-current cancellation probe confirmed RED→GREEN for native :cancel/:decline in normal and :json input. No native acceptance inferred. A100 real native/visual/comparative **UNVERIFIED**. Prior A93/A86/A81 and F4/C12/C13/C14/C13R/C14R native obligations remain open. No synthetic fixture substitutes for a real provider.

## C15R-UX — CLI Visual Fidelity & Markdown Rendering (ENGINEERING CI PASS / NATIVE UNVERIFIED)

Новые критерии относятся только к пользовательскому представлению. Это не новый обязательный runtime workflow, схема model response или изменение Host authority. Новые интеграционные регрессии добавлены в `tests/integration/cli-visual.test.js`, а реальные color/plain PTY — в `tests/pty/cli.test.js`; инженерные A101–A107 проверены в CI [44186026545](https://github.com/apathoid/role-orchestrator/actions/runs/44186026545) на SHA `9480cb7fc642f4b4071d39e37ecd82fd7ea562eb` (505 root / 10 Linux PTY). После первого PASS добавлены safe Markdown/unknown TERM follow-ups `94c3b88475ae80de5f96f1117c0d8f3a44c03b6a` и `75410c365846d95b6d803187e0bb55bf3a5f2bfb` (literal ordinary identifiers), затем полностью проверены [CI 44187637516](https://github.com/apathoid/role-orchestrator/actions/runs/44187637516) на `7b5a29faf523ffe1652cfaa2f55f4a8b23576254` (505 root, 10 actual PTY, Nix); реальный installed native A108 **UNVERIFIED**. Детальный [план](../docs/roadmap/C15R_UX_CLI_VISUAL_FIDELITY.md), текущий статус в [STATUS](../docs/roadmap/STATUS.md).

| ID | Требования | Проверяемое наблюдение | Уровень |
|---|---|---|---|
| A101 | R13,R18,R21,R22 | Trusted segmented styling, terminal-only 2/1/0-column outer left margin (TTY width aware, empty lines and prompt intact) и ANSI safety, fixed Controller accent, arbitrary `roleId` → deterministic predefined palette without Worker-name special cases; plain/NO_COLOR/16/256/truecolor, unique visible Attempt attribution, unchanged input/readline | I/PTY |
| A102 | R08,R14,R19,R21,R23 | Native questions, multi-field forms, permissions and footer: distinct header/prompt/options/meta, all material source descriptions/constraints accessible; exact typed values, scopes/options/ACK, partial input, concurrent requests, reconnect/cancel | I/SDK/PTY |
| A103 | R03,R13,R18,R21,R26 | Controller + arbitrary-role Workers source switching, streaming chunks preserve Thinking continuity and exactly one external left margin per physical line under native interleaving; only actual dispatched workers, honest profile/model/effort, gap/retry, no invented plan or model-generated content rewriting | I/PTY |
| A104 | R11,R18,R21,R22,R23 | Identity-aware compact tools, meaningful transitions without generic duplicates, display truncation marked, separate completed vs succeeded, unknown/gap/out-of-order preserved, raw lifecycle codes only in debug, no native event/evidence filtering | I/SDK/PTY |
| A105 | R11,R13,R19,R21,R22 | Markdown from authoritative Assessment.answer rendered safely only human TTY with the same post-render outer margin, plain answer unstructured, code fences/Unicode/links/large fallback; output exactly once before summary, exact raw/machine/JSON/ACP and state fidelity | I/PTY |
| A106 | R11,R13,R14,R21,R22,R23 | Actual reported/recorded findings with uncertainty, factual status/footer/summaries, no inference from silence, no misleading success/ACK/effect claims; permission and unknown warnings visible | I/PTY |
| A107 | R01,R03,R05,R08,R09,R13,R16,R18,R21,R26,R31 | Golden complete transcript + actual Linux PTY at widths 120/80/40/24 (no artificial right-margin wrapping), non-Git and arbitrary role/tool fixture, independent Workers and unchanged skills/context/Invocation/Outcome; slow/broken writable and bounded memory/latency; full mandatory exact-SHA CI | I/E/PTY |
| A108 | R13,R18,R19,R21,R27,R30,R31 | Installed real CLI visual re-acceptance and real provider/standard ACP client/native skill comparison where available; precise UNVERIFIED blocker otherwise. Distinct from historical A100/A93/A86 obligations | N |


**C15R-UX-R2F corrective evidence:** [CI 44282977384](https://github.com/apathoid/role-orchestrator/actions/runs/44282977384) PASS on exact implementation `2dc1d2a433615dbb8d39ada08f1b6c42101c7475`, 535 root / 12 Linux PTY. Seven deterministic delayed-Writable tests cover initial native pages, field changes, `:back`, fast `:choices`, error/cancel and concurrent requests; existing A110/A114 remain authoritative. Final docs-only SHA requires separate exact-SHA CI; real installed model/Zed A115 remains UNVERIFIED. Earlier incomplete RED CI attempts are not counted as passing/failing evidence.

**C15R-UX-P1 spacing evidence:** [CI 44339483661](https://github.com/apathoid/role-orchestrator/actions/runs/44339483661) SUCCESS on implementation `619f907dc73697081e4ab77f6a944f18f21bed78` (540/540 root, 14/14 Linux PTY, Nix). Five new terminal layout integration tests and two PTY cases cover stream-partial lines, ANSI/Unicode/Markdown, native display receipts, TTY widths and raw/JSON/ACP fidelity. A101/A103/A105/A107/A114 are extended, no new IDs. Docs-only SHA has its own CI obligation; installed model/Zed A108/A115 remain UNVERIFIED.

## C15R-UX-R1 — CLI Interaction & Visual Fidelity Corrective Follow-up

Corrective scope **не меняет** A101–A108 и исходный C15R-UX. Это отдельные проверяемые факты отображения, не новое требование к ответу модели, native wire или Host authority. RED: [CI 44255128308](https://github.com/apathoid/role-orchestrator/actions/runs/44255128308), baseline `92221b18224b57690faed0b1e21f66fd65bb13a9`, 4/4 новых адресных теста воспроизвели дефекты. **GREEN:** full mandatory [CI 44257161408](https://github.com/apathoid/role-orchestrator/actions/runs/44257161408) **SUCCESS** на exact implementation SHA `1820ff700b8e25821597fe761bb52b1ba383cd4f` (514 root / 11 actual Linux PTY / Nix). A109–A114 engineering PASS on that SHA, **A115 real installed provider/Zed UNVERIFIED**. Эта docs-only запись имеет отдельный SHA и собственную проверку.

| ID | Требования | Проверяемое наблюдение | Уровень |
|---|---|---|---|
| A109 | R08,R14,R18,R21,R23 | Interaction/permission broker lifecycle results visible in compact/detailed, including actual `PERMISSION_UNAVAILABLE` broker reason; no invented request number, native ACK or provider confirmation; debug preserves original reason/event ID, gap/unknown remain explicit | I/PTY |
| A110 | R08,R14,R21,R22 | Original structured ACP form/permission fields yield segmented source/header/field/options/meta/input prompt; typed/omitted choices unchanged; 128+ fields, large options, only **successfully Writable-confirmed** numeric positions retained in bounded per-request page history, protected by active request and current field-render generation, exact native `id:<optionId>` remains explicit; concurrent/cancelled requests do not grant across identities | I/PTY |
| A111 | R11,R18,R21,R23 | Native `completed` neutral, not command-success verification; failed/unknown/late/conflict/item.completed without status honest; no guessed verification or change to native tool identity | I/PTY |
| A112 | R08,R14,R21,R22,R23 | Automatic native previews and form/legacy `:details [N]` use bounded fixed-key descriptor access without whole-object enumeration even for 300k keys; omissions disclosed. C25-R2 explicit structured permission pages expose arbitrary own JSON fields, with page-sized output, continuation/end, Unicode/terminal-safe display and no rendered cache; explicit traversal may enumerate wide keys and rescan prefixes. Request/permissions/draft untouched | I/PTY |
| A113 | R11,R18,R21 | First generic `pending` visible immediately; only true identity-scoped duplicates suppressed; no delay, timeout inference or fabricated terminal state | I/PTY |
| A114 | R01,R03,R05,R08,R09,R13,R16,R18,R21,R26,R31 | Direct/attached SDK/Linux PTY, truecolor/256/16/NO_COLOR/TERM=dumb, margin-aligned readline, slow/broken Writable, full transcript/Markdown final, before/after execution equivalence and exact-SHA mandatory Nix/package CI | I/E/PTY |
| A115 | R13,R18,R19,R21,R27,R30,R31 | Installed CLI with authenticated real provider, actual question/permission/tool/Workers and Zed ACP visual comparison, documented PASS/FAIL/UNVERIFIED blockers | N |

**R2.0–.6 targeted follow-up:** [RED CI 44265635274](https://github.com/apathoid/role-orchestrator/actions/runs/44265635274), [GREEN exact implementation SHA CI 44267481834](https://github.com/apathoid/role-orchestrator/actions/runs/44267481834) `5bb46f79cdf9d439933704741faf05d659e612ed` (528 root, 12 actual Linux PTY, Nix); R2 reuses A109/A110/A112/A114, so no new IDs. Real native A115 **UNVERIFIED**. A docs-only follow-up SHA requires separate verification.

**Planning baseline:** `bf117d405bf31cfc577021cb6cb12e2091df2b4b`; historical C15R.6R [CI 44035000221](https://github.com/apathoid/role-orchestrator/actions/runs/44035000221) covers only its original A94–A99, **not** C15R-UX. A100/A93/A86/A81 and other earlier native obligations remain UNVERIFIED.

## C15R-GUI — graphical standard ACP implementation (engineering CI PASS; native UNVERIFIED)

Baseline `420358abeea67a4cf40cfb7ae4fa433cd34914e9`; code and tests implemented on `feature/interactive-ux`. Historical C15R-UX evidence alone is not acceptance. Full [CI 44519422152](https://github.com/apathoid/role-orchestrator/actions/runs/44519422152) SUCCESS at `c0299bec` (546 root, 14 PTY, Nix/package/release); this verification-only documentation follow-up must be separately checked. New SDK and projection regressions: `tests/integration/presentation.test.js`, `tests/integration/host-acp.test.js`; preexisting `activity.test.js`, `delivery.test.js`, `acp-history.test.js` and permission/cancel test suites. [Status and exact SHA CI](../docs/roadmap/STATUS.md); [roadmap](../docs/roadmap/C15R_GUI_GRAPHICAL_ACP_PRESENTATION.md).

| ID | Требования | Проверяемое наблюдение | Уровень / статус |
|---|---|---|---|
| A116 | R02,R03,R18,R19 | Native Controller plan forwarded in all modes, absent/Worker-only/retry/empty passthrough; SDK session/load does not reconstruct native plan | C/I PASS c0299bec; Zed UNVERIFIED |
| A117 | R11,R13,R18,R19,R21 | Shared compact/detailed/debug typed selection, significant error/unknown/cancel only, true event/attempt IDs in debug, no duplicate acceptance/final | C/I R1 GREEN 31239fa; native UNVERIFIED |
| A118 | R08,R11,R18,R19,R21 | No builder/parser; original model Markdown untouched; plain-text notices preserve punctuation with safe controls; only RO-owned inline messages use Markdown escaping | C/I R1 GREEN 31239fa; Zed Markdown UNVERIFIED |
| A119 | R11,R12,R13,R18,R21 | Only recorded model findings; fixed label and indented untrusted multiline fields in RO-own inline/notice, no Host severity/confidence/verification | C/I R1 GREEN 31239fa; real model UNVERIFIED |
| A120 | R03,R08,R14,R16,R18,R19,R21,R23,R26 | Existing bounded transport, native thought/tools/plan/permissions and independent Workers unchanged; planning SHA vs corrected 3-round deterministic fast/slow/broken/disconnect comparison includes overflow and gaps | C/I R1 GREEN 31239fa; revised comparator final CI pending; real Zed UNVERIFIED |
| A121 | R11,R14,R15,R18,R19,R21,R28 | A→B→A, old Worker/late outcome/history classification, repeated load, no native reconstruction/replay/duplicate answer | C/I PASS c0299bec; real Zed UNVERIFIED |
| A122 | R03,R08,R13,R18,R19,R21,R27,R30,R31 | Exact final SHA full mandatory Node24/Nix/PTY CI and installed Zed client comparison | CI PASS c0299bec; later docs-only SHA pending; Zed/second graphical client UNVERIFIED |

**C15R-GUI-R1 corrective evidence:** RED [44528875854](https://github.com/apathoid/role-orchestrator/actions/runs/44528875854), GREEN code [44530205461](https://github.com/apathoid/role-orchestrator/actions/runs/44530205461). `presentation.test.js` contains R1-F1–F4 exact typed-event/notice/multiline/injection/route tests; existing host ACP SDK, activity, history, form/permission, cancellation and PTY suites retained. `scripts/c15r-gui-r1-transport-benchmark.mjs` runs in mandatory CI to compare planning-SHA projections and unchanged bounded queue. Original model content and trusted stored findings untouched. Real Zed/second ACP client and actual model/provider delivery UNVERIFIED; follow-up docs-only SHA has its own exact CI obligation.

**C15R-GUI-R2 — compact ACP UX:** R2 reuses A116–A122 (primarily A117/A118/A120/A121) without new IDs. Engineering regression: `presentation.test.js` tests omission of compact accepted, routine completed outcome and assessment when authoritative final exists, missing/empty/unconfirmed final, unknown effect/late/conflict/error/cancel/wait, reliable arbitrary role/profile/retry, same inline/notices policy and R1 finding boundary; `host-acp.test.js` tests actual ACP SDK native Controller plan/thought/tools/final with parallel Workers and repeated load in three modes, negotiated notices; `acp-history.test.js` verifies original historical facts accessible in detailed and correct compact recovered turns. Code [CI 44549574441](https://github.com/apathoid/role-orchestrator/actions/runs/44549574441) full PASS at `4d1311ec22ad5072536e79fea9721a98803aa782`. [Full exact implementation+comparator SHA CI 44551217099](https://github.com/apathoid/role-orchestrator/actions/runs/44551217099) SUCCESS at `0aeacb1ca1454d0188865a34f32452d168a6a0a2`: 557 root/14 PTY, Nix/release, 48 three-round deterministic R1→R2 cases. Compact own direct/parallel/intense 4→2 / 10→8 / 13→11 (inline), debug unchanged; native counts not suppressed. This evidence-only documentation update receives separate SHA/CI. Real Zed/second graphical client and authenticated model remain **UNVERIFIED**. No model/execution changes and no master merge.

**C15R-GUI-R2F — model assessment compact visibility (existing A117/A118/A121):** Fix at `src/hosts/presentation.js` only: `overall=complete` plus nonempty answer produces no redundant own compact status; `partial` or `unresolved` plus nonempty answer produces one clearly model-attributed status; all three with empty final preserve both known model status and absence of text, and unknown status never becomes an invented verdict. Tests: `tests/integration/presentation.test.js` (status/answer matrix, identical inline/notices policy, no regression of detailed/debug or unknown provider effect); `tests/integration/host-acp.test.js` with `tests/fixtures/host-plugin.js` (real ACP SDK, partial model Markdown, unresolved answer, original final once, repeated load, negotiated notices); `tests/integration/acp-history.test.js` (journal projection/repeated history/attribution without native replay). RED [44601136344](https://github.com/apathoid/role-orchestrator/actions/runs/44601136344), code GREEN [44601922257](https://github.com/apathoid/role-orchestrator/actions/runs/44601922257) at `5bda2fac`, 560 root/14 PTY/Nix. No new acceptance ID; docs+code [full CI #44603084212](https://github.com/apathoid/role-orchestrator/actions/runs/44603084212) SUCCESS at `e9f2a75` (later SHA independent); actual Zed and second graphical ACP client UNVERIFIED.


## C16 — Controller Reliability & Decision Recovery

Synthetic regression source: `tests/integration/c16-controller-reliability.test.js`; additionally `controller-contract.test.js`, `context-continuity.test.js`, `resume.test.js`, `host-acp.test.js` and earlier C12R.10 independent Worker/native tool tests. Exact CI and deviations belong to [STATUS](../docs/roadmap/STATUS.md), not to the test's existence. RED test-only [run 44620740812 attempt 2](https://github.com/apathoid/role-orchestrator/actions/runs/44620740812) yielded four expected failures; full code [GREEN 44623424777](https://github.com/apathoid/role-orchestrator/actions/runs/44623424777) passed 571 root / 14 PTY at `59751950`. The completed C16 baseline [full exact-final CI #44624794657](https://github.com/apathoid/role-orchestrator/actions/runs/44624794657) succeeded at `8e8f5521` (571 root/14 PTY). C16R targeted regressions [full code CI #44629076306](https://github.com/apathoid/role-orchestrator/actions/runs/44629076306) succeeded at `d930af08` (577 root/475 integration/14 PTY); its later docs SHA needs an independent run. Existing **A05/A06/A21/A24/A121** remain applicable. New A123/A124 capture additional observable contracts; native acceptance stays separate.

| ID | Требования | Проверяемое наблюдение | Уровень / статус |
|---|---|---|---|
| A123 | R03,R11,R15,R24,R28 | After finished A→B or waiting:question/technical, original Request and last accepted user ContextItem are distinct literal messages with stable `ref`, provenance, journal positions; Host only identifies chronology, not active intent, and long user messages survive optional history budget. No active-operation steering. | U/I engineering PASS at C16 final `8e8f5521` and C16R code `d930af08`; native user/provider interpretation UNVERIFIED |
| A124 | R03,R15,R16,R21,R23,R24 | Parser/decoder/admission errors keep actual stage and bounded technical fields; 5 identical / 10 total invalid Decisions stop Controller via local technical wait without free extra budget, survive crash/duplicates/restart; accepted Decision and new user input reset only respective series/period; independent accepted Workers, native capabilities and unknown-effect policy unchanged. | U/I engineering PASS at C16 final `8e8f5521` and C16R code `d930af08`; docs-SHA check pending; native UNVERIFIED |
| A125 | R03,R11,R13,R20,R27 | Controlled same-provider/model/settings baseline vs C16 Host-only vs C16 prompt comparison includes Decision acceptance, task quality, native tools/skills, delegation, user-turn understanding, resource usage and unknown effects. | N UNVERIFIED; actual OpenCode ACP/llamacpp-small and stronger control required |
| A126 | R15,R17,R24,R27 | C23: deterministic logical config path, identical JSON/different paths, default unchanged, explicit override/relative paths/XDG/symlinks, API contract, old Store direct access without migration/discovery | U/I C23/C23-R PASS at 0c519ebf (native UNVERIFIED where applicable) |
| A127 | R09,R10,R15,R18,R19,R23 | C23: overlapping CLI/ACP/ACP operations, same workspace, separate RO-owned resources, physical single writer/compatible attach (scope superseded by C30 A180–A184/A188), same-process API lifecycle, close/crash/partial cleanup, nested default retention | I/SDK C23/C23-R PASS at 0c519ebf (native UNVERIFIED where applicable) |
| A128 | R08,R14,R15,R19,R23,R28 | C23: live cancel/inspect/trace/export independent of client config with explicit Store or unchanged automatic Store after config edit; token/request/answer/reconnect scope preserved; run/resume execution compatibility includes relative configuration context; no authority/recovery change | I C23/C23-R PASS at 0c519ebf (native UNVERIFIED where applicable) |
| A129 | R15,R21,R22,R23,R27 | C23: offline administrative access without writer reservation/runtime/provider initialization or maintenance, including active writer with unreachable endpoint; validated snapshots and identity/errors, no cross-Store discovery, truthful no-live cancellation after ownership observation, base redaction + optional current known-secret masking/coverage, atomic export | I C23/C23-R PASS at 0c519ebf (native UNVERIFIED where applicable) |
| A130 | R14,R15,R18,R19,R21,R23,R27,R28 | C23: ownership races/stale descriptor/no replay, ACP restart with modified config and saved session, static diagnose and unchanged machine/PTY/ACP presentation | I/SDK/PTY C23/C23-R PASS at 0c519ebf (native UNVERIFIED where applicable) |
| A131 | R13,R18,R19,R27,R30,R31 | C23: exact-SHA mandatory full CI/Nix/PTY and distinct real native parallel runtime/restart/recovery evidence or explicit UNVERIFIED; no external reliability compensation | I/N C23/C23-R PASS at 0c519ebf (native UNVERIFIED where applicable) |
| A132 | R07,R08,R17,R18,R24,R32 | C24: trusted feature templates, explicit profile references, provider bindings, native sentinel, validation and no authority expansion; unrelated profiles unaffected | OBSERVED U/I: c24-feature-config, reasoning-config; validation and explicit references |
| A133 | R03,R15,R16,R21,R32,R33 | C24: reasoning schema transfer without model selection/default/pending/correction/recovery regressions; user Controller default does not affect Worker or concurrent operation | OBSERVED U/I: reasoning suites and C24 native settings scope fixture |
| A134 | R17,R18,R19,R26,R27 | C24: shared logical settings/descriptors, atomic profile/feature changes, independent scopes, no native launches for UI/list/update | OBSERVED I/SDK: host-acp selector lifecycle and host-cli/API shared descriptor |
| A135 | R05,R08,R14,R15,R21,R23,R28 | C24: accepted settings identity, explicit continuation, redelivery after UI changes, recovery, scoped state, historical provenance and existing replay equivalence | OBSERVED I: ACP persistence/redelivery, local-control identity, reasoning-recovery and C23; native crash behavior UNVERIFIED |
| A136 | R07,R17,R18,R21,R24,R32 | C24: exact adapter binding, native protocol application, readback distinction, no heuristic or reconciliation, unchanged third-party provider boundary | OBSERVED C/I/SDK: exact opaque selectors and legacy sessionMode, existing adapter contracts; real agent IDs UNVERIFIED |
| A137 | R02,R03,R07,R08,R13,R18,R24 | C24: Controller-only native collaboration, compatible approval propagation, independent model choice and existing permissions; no Host mode policy | OBSERVED I/SDK: native collaboration/approval scope fixture, permission regression; native behavior UNVERIFIED |
| A138 | R03,R07,R08,R09,R10,R19,R20 | C24: shared file skill shortcuts, precedence and provenance, no native skill inventory/gate, real workspace and registered skill distinction | OBSERVED I/SDK: agent-skills, ACP shortcut removal/unknown slash, CLI skill selection |
| A139 | R01,R04,R11,R15,R18,R19,R22,R24,R28 | C24: ordered mixed input and follow-up/history, model-selected attachment handoff, truthful transport support, scoped durable payload and limits without resource emulation | OBSERVED I/SDK: mixed wire >1MiB, follow-up, selected Worker, reload, retention/commit cleanup, limit, text-only unsupported history; actual modality interpretation UNVERIFIED |
| A140 | R01,R14,R18,R19,R23,R27,R28 | C24: standard ACP config options, commands, capabilities, content/history and existing interaction/relay/cancellation regression | OBSERVED I/SDK: configOptions/commands, replay, existing host/relay/permissions regression; Zed actions UNVERIFIED |
| A141 | R01,R08,R17,R18,R19,R26,R28 | C24: CLI/API common settings and content, compatible local control, no owner launch mutation or broadened scope, C23 offline behavior | OBSERVED I/PTY: CLI flags/continuation, shared API, local-control payload identity, existing C23 and PTY |
| A142 | R02,R03,R13,R18,R19,R25,R27,R30,R31 | C24: exact-SHA full regression/Nix/PTY, applicable direct vs RO native comparison, no new restrictions/launches for ordinary path, D27 review and explicit UNVERIFIED | ENGINEERING CI PASS; fixture comparison measured; real native and independent architecture review UNVERIFIED |
| A143 | R07,R18,R19,R23,R24 | C25: actual native ACP SDK accepts messages beyond former RO 1 MiB override, several supported message classes and fragmentation; use SDK default without product-hardcoded size | OBSERVED C/I/SDK: actual fragmented SDK notification, response, permission; RED/GREEN |
| A144 | R07,R08,R11,R13,R14,R18,R19,R23,R24 | C25: native lifecycle, permission requests/decisions, current result and optional capture independent; complete MCP/text result and honest incomplete result, no forced retry or capture gate | OBSERVED C/I: complete MCP/text, incomplete text rejected; native permission and capture independence |
| A145 | R05,R14,R15,R16,R21,R23,R24,R26 | C25: typed transport limit before/after dispatch, distinguish provider errors, cancellation race, trusted terminal/cleanup; preserve dispatch/effect, durable outcome and recovery/no replay | OBSERVED C/I: typed failures, cancellation, trusted cleanup and actual Store reopen; no replay |
| A146 | R16,R21,R22,R23,R26,R27,R31 | C25: bounded owned resources, large-message/concurrent/cancel probes, no unjustified copying without consumer, truthful diagnostics and release; no dynamic resource manager | OBSERVED C/I/E: actual SDK resource probes, concurrent/cancel and redundant clone RED/GREEN; measured scope only |
| A147 | R02,R07,R08,R18,R19,R20,R25,R27,R28,R30,R31 | C25: substantial native presentation and interactions retained, C20-R/C23/C24 regressions, ordinary path and arbitrary skill unchanged, conditional CLI/MCP audit and applicable native comparator; exact-SHA engineering checks | ENGINEERING PASS (exact-SHA CI); real native comparator and independent review UNVERIFIED |
| A148 | R03,R11,R12,R16,R24 | C26: total and tail on one captured length, absolute numeric cursor/resume, growth and budget gaps without silent skips; existing order | OBSERVED U/I: EV total, tail, gap, snapshot and growth; C26-R: read isolation for ordinary/tail/filtered directory metadata; C26-R2: directory/pagination unchanged |
| A149 | R11,R12,R17,R18,R21,R24 | C26: exact scoped native call filter on stored records, sparse/interleaved/gaps/metadata omission, no inference or completeness claims, missing identity does not disable ordinary retrieval | OBSERVED C/I/SDK: scoped filter, interleaved calls, omission and independent scopes; C26-R: native filter regression and source metadata isolation; C26-R2: native correlation unchanged |
| A150 | R04,R11,R15,R23,R24 | C26: invocation-local positional fetch yields canonical ref, closed/out-of-range rejected, live positions not historical or durable citations, C24 content identities unchanged | OBSERVED U/I: same canonical/positional record, closed and invalid refs, historical and citation separation; C26-R: independent canonical and positional value results; C26-R2: same positional fetch |
| A151 | R04,R05,R08,R11,R15,R21,R24 | C26: preserve existing scoped alias/canonical identity, repeated aliases across invocations and pointer/history collisions, preflight/admission consistency, no alias expansion by default | OBSERVED U/I: existing alias/outcome/history regression and correction preflight/admission parity; audit no change; C26-R: deduplication, conflict detection, canonical identity and durable reopen; C26-R2: historical and registered receipt identity/ownership; Final correction: OC01–10 exact string equality and correct correction refs; parsed correlation unchanged |
| A152 | R03,R11,R12,R16,R18,R24 | C26: value default, explicit value, implicit first-chunk fallback when exact actual MCP envelope cannot fit, explicit byte ranges/invalid combinations and honest budget failure | OBSERVED I/SDK: exact 256 KiB wire boundary, explicit/implicit modes and positive fallback; defensive no-fit beyond production bounds not fault-injected; C26-R: exact fetch metadata boundaries and actual fallback unchanged; C26-R2: actual lossless MCP fallback and exact offsets |
| A153 | R08,R11,R12,R15,R21,R22,R24 | C26: exact stored values incl null/falsy/opaque strings, original provenance/completeness, byte reassembly, historical scope, cancellation and no new capture/store; external MCP and submission unchanged | OBSERVED C/I/SDK: raw stored value and byte reassembly, completeness, provenance, scope and unchanged delivery; C26-R: isolated values/metadata, deep/wide accepted JSON, exact chunks and actual Store; C26-R2: LB/HM/ER lossless bytes, historical isolation, real registered receipt/durable reopen/deep-wide output and late effects; Final correction: HV01–09 actual Store accepted deep object/array/mixed ordinary historical fetch and mutation isolation |
| A154 | R02,R03,R07,R09,R10,R13,R18,R20,R25,R27,R30,R31 | C26: no retrieval remains valid, arbitrary native work/skills, direct answer/delegation unchanged, no extra model/native invocations or semantic gates; exact-SHA engineering and optional comparable native evaluation | ENGINEERING PASS (exact-SHA CI); real native comparator and independent review UNVERIFIED; C26-R exact-SHA CI; no prompt/schema or production MCP/lifecycle change; C26-R2 exact-SHA CI; unchanged model-facing contracts; Final correction exact-SHA engineering PASS; no model-facing change, P3.2 out of scope |
| A155 | R03,R13,R18,R24 | C27: transport-specific ControllerIntent examples match actual intent_text/intent_mcp and negotiated aliases; legacy Decision and Worker unchanged | PASS — actual ACP arguments/normalized Intent; legacy and Worker preserved; CI 46491584124; see STATUS |
| A156 | R02,R03,R07,R13,R18,R24 | C27: remove demonstrated redundant RO-owned static explanations only; preserve normal dual Intent structure description and bounded fallback, user/configured role/skill/project instructions and external/native definitions | PASS — instruction audit and normal/fallback wire preservation; CI 46491584124; see STATUS |
| A157 | R05,R08,R16,R18,R20,R23,R24 | C27: investigate annotation-only inner Intent schema; conditional on positive affected-native compatibility, unchanged envelope/registration/replacement/admission and actual wire availability of all previously deliverable definitions, aliases/pages and limits; otherwise justified NO CHANGE | PASS — justified NO CHANGE; 29 local Ajv cases equal, alternative native compatibility UNVERIFIED; CI 46491584124; see STATUS |
| A158 | R03,R04,R17,R18,R20,R24,R32 | C27: investigate exact capability-map overlap; conditional compact model-facing Catalog preserves all individual facts and direct accessibility without extra retrieval, trusted Catalog/resolution/reasoning/admission unchanged; justified NO CHANGE allowed | PASS — justified NO CHANGE; exact candidate reconstruction and net bytes measured, alternative native benefit UNVERIFIED; CI 46491584124; see STATUS |
| A159 | R04,R11,R12,R15,R16,R21,R24 | C27: WorkMap audit; preserve actual delivered identities, technical relationships incl Output→Outcome, unique refs, availability, pagination, explicit requests and budgets; no semantic filtering/repacking/refill; conditional change or justified NO CHANGE | PASS — WorkMap unchanged; high/low overlap exact relation coverage; CI 46491584124; see STATUS |
| A160 | R04,R08,R11,R12,R15,R21,R22,R24,R26 | C27: lifecycle/historical representation audit; retain unique facts/unknown effects, exact values, scope/provenance, relations and capture attribution; test duplicate target after packing incl excerpt/omission, explicit requests and recovery; conditional change or justified NO CHANGE | PASS — scoped historical correction; actual alias RED/GREEN, omission/ranges unchanged; partial target limitation documented; CI 46491584124; see STATUS |
| A161 | R03,R13,R18,R19,R24 | C27: limited stable-prefix investigation; preserve content, instruction hierarchy and actual native delivery; no new cache invariant or lifecycle change; conditional change or justified NO CHANGE | PASS — actual consecutive prompt pairs and ACP delivery regressions; native cache effect UNVERIFIED; CI 46491584124; see STATUS |
| A162 | R05,R07,R08,R11,R14,R15,R16,R18,R21,R22,R23,R24,R26 | C27: existing decoding, registration, preflight, admission, execution, permissions, cancellation, recovery, resource and C26 evidence contracts unchanged; compare actual deterministic fixtures and wire boundaries | PASS — full engineering regression suite at cad9dab1; CI 46491584124; see STATUS |
| A163 | R11,R12,R16,R21,R25,R27,R29,R30,R31 | C27: same-input byte/resource and identity/relationship-level accessibility comparison, including exact value/completeness/scope, not only aggregate counts; full exact-SHA engineering verification | PASS — quantitative comparison, 12 exact same-snapshot cases and actual request fixtures; CI 46491584124; see STATUS |
| A164 | R02,R03,R07,R09,R10,R13,R18,R20,R25,R27,R30,R31 | C27: no new formal or effective retrieval/delegation/continuation obligation caused by presentation, native capabilities and independent ordinary path preserved; separate comparable native evaluation or explicit UNVERIFIED | PASS — engineering and independent architecture APPROVED; native comparative acceptance UNVERIFIED; CI 46491584124; see STATUS |
| A165 | R03,R04,R11,R12,R16,R18,R21,R24 | C28: baseline and actual accepted information flows; separate native result/declaration identity, WorkMap relationships, Decisions and voluntary Controller handoff; report known/unknown and evidence-based conditional decisions | C28-R2 four-finding RED/GREEN and accepted-flow comparison PASS; §17; CI 46690865077 |
| A166 | R03,R11,R12,R13,R18,R20,R24 | C28: preserve existing Controller findings; research real Worker paths, prefer existing native/plain output, optional extension only for demonstrated RO need; no symmetry requirement | NO CHANGE — existing optional findings/ordinary Worker paths; R2 retains contracts; CI 46690865077 |
| A167 | R03,R11,R12,R13,R24 | C28: model-owned finding identity/author/claims/supports/supersedes; empty supports and no findings valid; no semantic ranking, merge or mandatory reporting; optional declaration failure does not destroy valid ordinary result | PASS for exercised original claims/identity/support and ordinary delivery; R2 evidence §17; CI 46690865077 |
| A168 | R04,R08,R11,R12,R15,R18,R21,R24 | C28: C26 live/historical evidence discovery and exact scoped refs, provenance, completeness and ranges; no mandatory evidence, no authority through supports; conditional correction only | NO CHANGE — original C26 access/range/scope; R2 canonical/positional/range receiver; CI 46690865077 |
| A169 | R03,R11,R12,R16,R24 | C28: findings directly delivered within existing budget independent of raw activity; packing competition with current state, new results, old Decisions, explicit requests and correction verified; truthful coverage | PASS — latest result receipt boundary under saturated budget; bounded attribution/body priority; CI 46690865077 |
| A170 | R03,R04,R11,R12,R15,R21,R24 | C28: ordinary/structured Worker and technically identified model results directly delivered under adequate budget; deduped/empty/incomplete/late/failed outputs retain exact identity, provenance and durable relations; no findings required | PASS — prior R2 ordinary/late identity retained; fragmented actual ACP synthetic correction and independent proof; §18; CI 46700827553 |
| A171 | R03,R07,R09,R11,R12,R13,R18,R20,R24 | C28: default intermediate native history excluded, original captured data remain accessible; exact results, explicit selection and correction preserved; no native tool/skill/subagent semantic classification or forced registration | PASS — intermediate native history excluded, compact status lookup retains exact original retrieval; CI 46690865077 |
| A172 | R04,R11,R12,R15,R16,R21,R24 | C28: no full WorkMap or exhaustive history refs in ordinary prompt; existing WorkMap/workCursor retained for explicit pages, stable membership and current facts, complete technical relationships and existing budget/invalid/end semantics | PASS — existing explicit WorkMap/cursor and relations retained; CI 46690865077 |
| A173 | R04,R05,R08,R14,R15,R16,R21,R23,R26 | C28: current accepted/pending/deferred work, dependencies, admission results, active attempts, outcomes, cancellations, unresolved/unknown effects and late facts accessible directly within budget; no replacement historical map or consumed-knowledge state | PASS for exercised current coordination, late receipt and status/unknown-effect/cleanup paths; CI 46690865077 |
| A174 | R03,R04,R08,R11,R12,R16,R18,R24 | C28: effective scoped discovery of historical records/relations via retained WorkMap and ContextPort, actual applicable MCP and non-MCP routes; conditional minimal extension or justified NO CHANGE; no broadened authority | PASS for existing scoped discovery; no new tool/filter/authority; CI 46690865077 |
| A175 | R03,R04,R08,R11,R12,R18,R24 | C28: Controller-selected inter-model context, ordinary reports/findings/evidence/artifacts/Decisions with original identity and user content; no transitive grant through supports, independent model assessment preserved | PASS for attributed explicit selected Worker, both-order bounded body comparison and scope denial; native receiver quality UNVERIFIED; CI 46690865077 |
| A176 | R01,R05,R07,R08,R09,R10,R11,R14,R15,R16,R18,R19,R22,R23,R24,R26,R28 | C28: actual continuation, literal ordered user input, native capabilities, correction, lifecycle, permission/cancellation/recovery and C25–C27 evidence/identity contracts preserved except deliberate default presentation change; no replay | PASS — full exact-code-SHA regression, including correction recovery; CI 46700827553 |
| A177 | R11,R12,R16,R21,R25,R27,R29,R30,R31 | C28: exact same-snapshot serialized prompt and Host cost comparison with original refs/values/relations/scope; distinguish excluded/budget/unavailable; no proportional standard prompt growth with intermediate activity at fixed knowledge/state; no fixed token target | PASS — existing C27/C28/C28-R and four targeted R2 comparisons; no native token inference; CI 46690865077 |
| A178 | R02,R03,R07,R09,R10,R13,R18,R20,R25,R27,R30,R31 | C28: engineering behavior invariants: direct answer, bare continue, no findings/retrieval, independent ordinary/native/Worker path, no new model obligation or auto fallback; exact-SHA engineering regressions | PASS — exact-code-SHA engineering invariants; final R3 review pending; CI 46700827553 |
| A179 | R02,R03,R07,R09,R10,R13,R18,R20,R27,R31 | C28: separate native comparative quality/efficiency (C27 vs C28, applicable direct provider control); natural voluntary handoff, no-findings and native subagent cases; task-level outcomes, cost and uncertainty; PASS/FAIL/UNVERIFIED independent of engineering | NATIVE UNVERIFIED — real models/client N1–N12 not run; protocol fixtures only; CI 46700827553 |
| A180 | R15,R19,R23,R26 | C30: Independent runtime/chat opens and runs concurrently using same configuration-scoped Store; CLI/API coexist; no store-wide writer or artificial count limit | C30-R4 targeted engineering PASS at fa151a5c: same-Store actual ACP/CLI subprocess regression and open-peer shared-session load. See STATUS for final SHA CI |
| A181 | R11,R15,R22,R23,R26 | C30: Operation-local snapshot/artifact/temp persistence and independent writes; safe IDs and no foreign startup cleanup | C30-R2 targeted engineering PASS at 2a30051a: same digest/local cleanup, deterministic losing initial reservation and UUID collision. See STATUS for follow-up CI |
| A182 | R05,R14,R15,R23,R26 | C30: Exclusive Operation ownership including pending commits, Workers and late callback paths; same-operation conflicts and release/reacquire/crash | C30-R5 targeted engineering PASS at cbc76ee5: actual held local work remains cancellable after membership failure; no new authority on duplicate; prior Operation ownership evidence retained. See STATUS for final SHA CI |
| A183 | R05,R15,R22,R24 | C30: Atomic publication, revision CAS and truthful confirmed/unconfirmed outcomes; no lost or foreign mutation | C30-R5 targeted engineering PASS at cbc76ee5: actual SQLite contention and before/after rename membership errors, completion-boundary recovery or truthful warning; earlier pending/cancellation faults retained. See STATUS for final SHA CI |
| A184 | R05,R08,R15,R19,R23,R24 | C30: Scoped continuation/ACP request identity, initial redelivery/conflict, exact addressability and no foreign active false completion or unknown replay | C30-R5 targeted engineering PASS at cbc76ee5: accepted initial target order independent of membership recovery, missing accepted pending identity, exact redelivery and unknown binding refusal; existing question/settings correlation retained. See STATUS for final SHA CI |
| A185 | R01,R08,R11,R12,R15,R22 | C30: Scoped artifacts, retention, protected accepted user bytes, hash/ranges/provenance and authorized cross-operation retrieval | C30-R2 targeted engineering PASS at 2a30051a: artifact source isolation and protected input, rejected transition retention and actual capture interruption, exact foreign/historical range bytes; legacy embedded replay specific fixture UNVERIFIED. See STATUS for follow-up CI |
| A186 | R05,R15,R19,R23,R28 | C30: Independent session journals, independent same-session reads and short addressed mutation protection, durable turn association and load/history without replay | C30-R5 targeted engineering PASS at cbc76ee5: stable default across reload recovery, addressed journal association and no skill state writes, actual same-session independent load retained. See STATUS for final SHA CI |
| A187 | R17,R18,R19,R27,R28 | C30: Independent accepted/session settings and native selectors, config changes without forced restart of other chats | C30-R5 targeted engineering PASS at cbc76ee5: existing accepted settings and question correlation retained; initial target stable; post-fix native retest UNVERIFIED. See STATUS for final SHA CI |
| A188 | R08,R14,R15,R19,R21,R23,R24 | C30: Addressed CLI/local control and authorized reconnect; offline management without provider/runtime/maintenance; stale owner/lost response | C30-R5 targeted engineering PASS at cbc76ee5: existing local control and stale tokens retained, no foreign route or takeover; ordinary peer prompt refuses active unassociated Operation. See STATUS for final SHA CI |
| A189 | R14,R15,R16,R23,R26 | C30: Isolated cancellation/shutdown/crash recovery, preserved unknown effects and per-runtime/per-Operation resource boundaries | C30-R5 targeted engineering PASS at cbc76ee5: held-provider membership failure and cancellation, independent runtime, unchanged R3 cancellation; actual EOF follow-up fixture verification on final SHA, journal-specific SIGKILL UNVERIFIED. See STATUS for final SHA CI |
| A190 | R07,R08,R18,R19,R20 | C30: Authority, native tool/permission/interaction/client capability correlation preserved without new global broker | C30-R5 targeted engineering PASS at cbc76ee5: full post-response skill lists including clearing under contention with no mutation; existing Worker native authority and progress tests retained. See STATUS for final SHA CI |
| A191 | R21,R22,R23,R27 | C30: Independent diagnostic writers/rotation and truthful export/redaction; owned resource cleanup | C30-R4 targeted engineering PASS at fa151a5c: existing diagnostic suites plus structured session lock contention/non-contention error test and release. See STATUS for final SHA CI |
| A192 | R11,R15,R17,R25,R27,R29,R30 | C30: Historical read-only data retained; deferred legacy resume, safe historical redelivery, public API and package/platform boundaries | C30-R5 targeted engineering PASS at cbc76ee5: legacy read-only history and old skillsAdvertised field readable without migration; exact redelivery preserved. See STATUS for final SHA CI |
| A193 | R02,R03,R07,R09,R10,R11,R12,R13,R16,R18,R20,R25,R26,R31 | C30: Focused comparative infrastructure cost and model-facing preservation, existing C24–C28 capabilities and no additional semantic/workspace gates or invocation obligations | C30-R5 targeted engineering PASS at cbc76ee5: five interleaved exact R3/R4/R5 samples C30R5_SESSION_COMPARISON, unchanged prompt journal writes/FD; severe outlier not reproduced, no new performance machinery. See STATUS for final SHA CI |
| A194 | R18,R19,R26,R27,R31 | C30: Separate actual Zed multi-chat, parallel progress/cancel, independent settings, native capability and recovery acceptance, including R4 slash-command suggestions and Reload Agent | OPEN: user-observed R3 new chats/IDs/settings/ordinary prompts PASS; slash suggestions and Reload Agent NATIVE FAIL. Post-fix N-R4.1–4 and actual parallel tasks UNVERIFIED; see NATIVE_ACCEPTANCE |
| A195 | R03,R11,R12,R16,R18,R21,R24,R31 | C31: Current exact baseline, reproducible actual accepted data flow, demonstrated inefficiencies and matched measurement; evidence distinguishes historical hypotheses, technical duplicates and native cost. | ENGINEERING PASS — exact baselines and matched C31-R1 comparison; see STATUS |
| A196 | R07,R08,R17,R18,R20,R24 | C31: Native approval research against actual version/transport; supported existing opt-in configuration, minimal confirmed bridge/metadata correction or justified NO CHANGE; no policy emulation. | IMPLEMENTED — pinned-source analysis, bounded read metadata, no native policy override; native behavior UNVERIFIED |
| A197 | R05,R07,R08,R14,R16,R17,R18,R19,R20,R23,R24,R26 | C31: Preserve default permissions, deny/revoke, independent session settings, external authorization/aliases, native completion and admission/cancellation; any actual policy change explicitly authorized. | ENGINEERING PASS — unchanged permissions/native contracts and complete regression at C31-R1 implementation SHA; see STATUS |
| A198 | R03,R11,R12,R16,R24 | C31: Conservative Decision/Finding duplicate-body presentation only on proven accepted identity and same-Invocation full delivery; preserve membership, provenance, independent claims and canonical records; material safe saving or justified NO CHANGE. | ENGINEERING PASS — complete/mixed projection, exact net-saving boundary, distinct event identity and actual Store reopen verified; see STATUS |
| A199 | R03,R11,R12,R16,R24,R28 | C31: Conservative Decision/Assessment duplicate-body presentation only for proven accepted equivalent; preserve full assessment, generation and independent equal answers; material safe saving or justified NO CHANGE. | NO CHANGE — no existing authoritative Decision-to-finished-Assessment identity; originals retained |
| A200 | R04,R08,R11,R12,R15,R16,R21,R24 | C31: Actual final packed delivery, tight budgets, partial/omitted targets and explicit whole/positional/range access; no lost unique facts, dangling inline links, changed priorities, Worker scope or forced retrieval. | ENGINEERING PASS — target-state, explicit whole/positional/range access, handoff, correction, WorkMap and ACP payload checks; see STATUS |
| A201 | R02,R03,R04,R07,R09,R10,R13,R17,R18,R20,R24,R32,R33 | C31: Targeted RO interface discovery: actual namespaces/aliases/fields and optional Worker invocation/result chain; native capabilities and environment transparent; correction only for proved deficiency or NO CHANGE; no usage-frequency target. | ENGINEERING PASS — clarified Worker mapping and bounded result path in all three rendered modes; native understanding UNVERIFIED |
| A202 | R02,R03,R04,R13,R17,R18,R20,R24,R32 | C31: Catalog/instructions only reduce proved technical redundancy with direct accessibility and clarity preserved; no mandatory retrieval or specific-model/workflow guidance; justified NO CHANGE allowed. | NO CHANGE — no proved safe material catalog/instruction reduction |
| A203 | R03,R11,R12,R16,R21,R25,R29,R31 | C31: Matched final Invocation comparisons: net bytes, unique information, completeness/coverage, construction time/resource cost, no-duplicate and long histories; no disproportionate new complexity or claim of native savings from bytes. | ENGINEERING PASS — B/C/R, 256 KiB and moderate/heavy/direct scenarios; information/coverage equal, native quality and efficiency UNVERIFIED |
| A204 | R05,R07,R08,R09,R10,R11,R14,R15,R16,R18,R19,R20,R21,R22,R23,R24,R25,R26,R28,R29,R30,R31 | C31: Preserve C28/C30 contracts and existing native/ordinary paths, actual scoped payload and independent runtimes; mandatory exact-SHA CI, package/Nix/PTy and existing suites; no new runtime state or gates. | ENGINEERING PASS at C31-R1 implementation SHA — 5/5 workflows, 14/14 jobs; final evidence-only HEAD CI separate; see STATUS |
| A205 | R02,R03,R04,R07,R08,R09,R11,R12,R13,R16,R18,R19,R20,R26,R27,R31 | C31: Separate native matched whole-Operation quality and efficiency comparisons, direct-provider control where applicable, actual approval evidence/optional Worker chain, local/cloud where available; no preference/usage quota; UNVERIFIED without native evidence. | OPEN — native UNVERIFIED |
| A206 | R03,R04,R11,R12,R17,R18,R20,R24,R32,R33 | C32: Audit actual Controller/Worker payloads, native delivery modes, fallback, structured plugin and selected contexts. Distinguish internal contract, adapter support, model-facing read/use/publication/evidence availability and actual native usability. | ENGINEERING PASS — R1 delivery audit; native availability UNVERIFIED |
| A207 | R03,R11,R12,R13,R24 | C32: Explain practical value of model-selected reusable claims, provenance and uncertainty; recommendation conditional on model judgment. Separate reading/using existing findings from ability to publish; no mandatory reporting or false publication promise. | ENGINEERING PASS — implementation SHA in STATUS |
| A208 | R04,R11,R12,R15,R16,R21,R24 | C32: Explain Operation/Invocation lifecycle; distinguish persistence, availability, bounded delivery, scope, retrieval and actual use; no guaranteed full native history, freshness or verification. | ENGINEERING PASS — implementation SHA in STATUS |
| A209 | R02,R03,R05,R11,R12,R13,R16,R23,R24 | C32: No findings or Workers required; final with findings requires no extra Invocation; optional findings-channel absence/error alone does not invalidate successful ordinary output, require retry or alter native outcome semantics. | ENGINEERING PASS — implementation SHA in STATUS |
| A210 | R03,R04,R05,R13,R16,R17,R18,R20 | C32: Explain actual RO Worker profile/role/context, potential specialization/concurrency/assessment and coordination costs; no guaranteed isolation, savings or native capability. | ENGINEERING PASS — implementation SHA in STATUS |
| A211 | R02,R03,R07,R08,R09,R10,R13,R17,R18,R20,R24,R32,R33 | C32: Preserve autonomy, native environment and mechanisms; discoverability follows availability, not usage history/model identity; no preference, mandatory workflow, new required transport capability or environment control. | ENGINEERING PASS — implementation SHA in STATUS |
| A212 | R03,R12,R18,R20,R24 | C32: Mode-correct Decision/ControllerIntent author rules, actual alias/envelope and fallback, without prose-dependent replacements; preserve arbitrary role/profile/skill/custom instruction content and structured provider path; examples valid if changed. | ENGINEERING PASS — implementation SHA in STATUS |
| A213 | R04,R08,R11,R12,R17,R18,R20,R24 | C32: Establish actual read/use, publication and live evidence paths per adapter/version; distinguish scoped read authority, reference integrity and admission; record uncertainty. | ENGINEERING PASS — R1 delivery audit; native availability UNVERIFIED |
| A214 | R03,R04,R05,R08,R11,R12,R16,R18,R23,R24 | C32: Justified minimal shared knowledge integration via existing contracts or NO CHANGE/separate proposal; no Controller-specific authority/lifecycle expansion, new public contract, early admission, required submission or parallel store. | RESEARCH COMPLETE — NO CHANGE |
| A215 | R05,R07,R08,R09,R10,R11,R14,R15,R16,R18,R19,R20,R21,R22,R23,R24,R25,R26,R28,R29,R30,R31 | C32: Preserve C28/C30/C31, original history and native/ordinary paths, trusted authority, scope including no new reference-existence disclosure, resources, cancellation, late/unknown outcome, identity and external plugin compatibility. | ENGINEERING PASS — implementation SHA in STATUS |
| A216 | R03,R11,R12,R16,R21,R24,R25,R29,R31 | C32: Matched actual rendered prompts and original instruction integrity, discoverability, source/coverage, bytes and construction overhead; retain historical comparisons and mandatory exact-SHA CI. No native savings inferred from bytes. | ENGINEERING PASS — implementation SHA in STATUS |
| A217 | R02,R03,R04,R07,R08,R09,R11,R12,R13,R16,R18,R19,R20,R26,R27,R31 | C32: Separate matched native N32 scenarios, direct-provider control where applicable, actual context/truncation and inference overhead, independent quality and justified reuse/delegation, no usage quota; UNVERIFIED without sufficient actual evidence. | PARTIAL / OPEN — observed native functionality PASS (N32-05); matched comparison UNVERIFIED |
| A218 | R03,R14,R15,R21,R24,R31 | C33: Independently establish each suspected violation, owner, reachable boundary, root cause and reproducer; classify disproved/unverified/out-of-scope cases without unnecessary production changes. | PASS — engineering reproduced/qualified dispositions; four R3 and R3.1 Application RED/GREEN |
| A219 | R05,R06,R08,R14,R15,R22,R23 | C33: Accepted cancellation authority survives partial durable transition, known failure and unconfirmed publication; original provenance retained. | PASS — durable fault, repeated ACK and R2.1 confirmed-prefix stop |
| A220 | R05,R06,R08,R14,R15,R16,R23 | C33: No new unauthorized reservation/dispatch at actual RO-controlled boundary after accepted withdrawal, including recovery, queued/opening Workers and historical partial prefixes; no unknown-effect replay. | PASS — actual queued/opening/reservation/dispatch fences |
| A221 | R05,R06,R14,R15,R16,R23,R26 | C33: Independent authorized Actions, dependency types, known/unknown outcomes, late receipts and resource ownership preserved; historical replay remains readable. | PASS — independent work, ownership, R2.2/R2.3 restart, R3 and R3.1 terminal dependency consistency |
| A222 | R02,R03,R11,R13,R14,R15,R23,R24,R28 | C33: Preserve exact accepted final Assessment after unequivocal technical settlement and applicable recovery, with continuation/whole-Operation cancellation fences; preserve existing wait semantics and document ambiguity rather than invent workflow. | PASS — exact final, historical closure, R2.1 and R3 selection/withdrawal parity |
| A223 | R02,R03,R13,R14,R16,R23,R27,R33 | C33: No extra Controller invocation or inference allowance solely for Host settlement; no Host classification of semantic significance; separate user-visible technical uncertainty without rewriting Assessment. | PASS — no extra inference, R3 exact final at exhausted allowance, CLI/ACP/PTY receiving |
| A224 | R04,R08,R11,R14,R15,R21,R24 | C33: Worker gets existing mandatory effect uncertainties even in isolation; no duplicate, scope expansion or forced investigation; actual dispatch context/hash/budget contract retained. | PASS — engineering Worker facts and retained regressions |
| A225 | R03,R12,R18,R21,R24 | C33: Active correction exactly once with correct provenance and bytes on actual ACP/CLI receiving boundaries despite Application/adapter metadata; historical/lookalike errors not activated; literal instructions preserved. | PASS — engineering actual receiving tests |
| A226 | R07,R08,R17,R18,R20,R24 | C33: ACP explicitly required integration capability checks reflect invocation-specific bridge availability and actual negotiation, with truthful refusal before workload prompt when known. | PASS — engineering actual SDK negotiation matrix |
| A227 | R02,R03,R07,R08,R09,R10,R18,R19,R20 | C33: Optional fallback, native tools/skills/subagents/permissions and direct execution remain available; no new required capability or environment gate. | PASS — engineering optional fallback and native independence; N33 open |
| A228 | R03,R04,R11,R12,R21,R24 | C33: Advisory preflight avoids false not_in_snapshot for selectable refs; uses truthful unchecked when exact determination unavailable; verifies actual handoff/fetch path. | PASS — engineering advisory accuracy |
| A229 | R04,R08,R11,R12,R20,R24 | C33: Identity, evidence eligibility, context selection, read authority, availability and delivery remain distinct; no admission veto, scope disclosure or evidence/alias expansion. | PASS — engineering scoped authority |
| A230 | R05,R08,R14,R15,R16,R19,R21,R22,R23,R24,R26,R28 | C33: Preserve authority, cancellation, durable publication, historical replay, independent Operations, resource ownership, exact redelivery, provenance and unknown effects. | PASS — scoped fault, authority, ownership, R2.3 unsent reservation, R3 rejection parity and R3.1 acknowledgement failure |
| A231 | R02,R03,R04,R07,R08,R09,R10,R11,R12,R13,R17,R18,R20,R24,R25,R26,R32,R33 | C33: Retain C28/C30/C31/C32 invariants, literal/native delivery, optional knowledge and delegation, stale Stop at queued/open/invoke/capture boundaries; no environment or OS assumptions. | PASS — retained regressions and actual queue boundary |
| A232 | R11,R15,R16,R21,R22,R23,R24,R29,R31 | C33: RED/GREEN for confirmed defects, valid durable prefixes, deterministic fault injection, receiving-boundary and matched comparative evidence; no disproportionate new scanning, calls, commits or bytes. | PASS — matched B/C/R1/R2/R2.1/R2.2/R2.3/R3/R3.1 probes and targeted RED/GREEN |
| A233 | R25,R29,R30,R31 | C33: All five mandatory CI workflows succeed on exact final SHA, retaining strict checkJs/import boundaries, regression, comparative/resource and npm/Nix distribution/Linux PTY checks. | PASS at [verified implementation SHA](https://github.com/apathoid/role-orchestrator/commit/b6e636633816641b46712ce3cd466620b52bbc7b) — five workflows; documentation follow-up exact SHA separately checked |
| A234 | R18,R19,R21,R24,R27,R31 | C33: Documentation and engineering/native evidence reflect observed results; N33-01–08 separately marked with unverified gaps, prior A217 remains separate. | PASS — R3.1 engineering closure evidence; unchanged N33 functional/partial observations and exact-SHA native gaps |
| A235 | R03,R04,R11,R12,R17,R18,R20,R24,R31 | C34: Audit actual knowledge/evidence/retrieval/provider contracts and capability matrix; reuse existing mechanisms, establish native model-facing availability and ordinary-path independence. | PARTIAL / R1 actual ACP/CLI fixtures, R4 rendered delivery and R5 control discovery audit; reported native usefulness, full availability matrix UNVERIFIED |
| A236 | R03,R11,R12,R16,R21,R24,R31 | C34: Measure current baseline projection/retrieval inefficiencies on valid matched histories; distinguish historical hypotheses from actual measurements. | ENGINEERING PASS / matched C33–R4 histories and actual Store/MCP counts; reported 25 matching Decision/Assessment pairs, 106165 B matching bodies (not guaranteed net savings) |
| A237 | R03,R11,R12,R16,R24,R28 | C34: Remove safe duplicate Decision/Assessment presentation only with durable common provenance and positive net saving; justified NO CHANGE when proof is absent or disproportionate. | NO CHANGE / durable common provenance not established; deferred separate investigation, no new persisted correlation |
| A238 | R04,R08,R11,R12,R15,R16,R21,R24 | C34: Preserve canonical history, completeness, explicit retrieval, handoff, correction and budget priorities; no new history state machine or forced fetch. | ENGINEERING PASS / canonical presentation unchanged; historical position and scope regressions |
| A239 | R04,R11,R12,R18,R20,R24 | C34: Establish actual model-visible evidence identities and scope; justified minimal improvement or retain adequate existing mechanism; no native wrappers. | PARTIAL / canonical/alias and own live scope controls; residual C34R1-E07 existence disclosure OPEN; complete native visibility UNVERIFIED |
| A240 | R04,R11,R12,R16,R18,R20,R24 | C34: Implement bounded historical/live batch retrieval in supported transports; preserve single-fetch and existing tool discovery, no hidden extra reads. | ENGINEERING PASS / scoped fetch-many, actual transport and single-fetch compatibility; measured one undelivered sizing read |
| A241 | R04,R08,R11,R12,R16,R20,R24 | C34: Batch and applicable filters preserve ordered selected refs, scope, cursor, range, partial results, cancellation, completeness, aggregate actual wire bounds and continuation progress. | ENGINEERING PASS / ordered items, ranges, positions, duplicates, actual bounds, continuation and delivery-time revoke/closure controls |
| A242 | R03,R04,R08,R11,R12,R18,R20,R24 | C34: Worker own live evidence via common port; no foreign live access, historical scope or Controller authority expansion; native workspace/tools remain independent. | ENGINEERING PASS / common port, concurrent scope and ACP/CLI Worker fixtures |
| A243 | R03,R04,R08,R11,R12,R18,R20,R24 | C34: Common provider-agnostic independent Finding publication for Controller/Worker through real native or existing supported bridge; optional and no new ordinary startup/completion prerequisite. | ENGINEERING PASS / optional trusted port and negotiated bridge; voluntary intermediate publication reported on cloud native runs; full native matrix UNVERIFIED |
| A244 | R02,R03,R05,R11,R12,R13,R16,R23,R24 | C34: Save chosen Findings during authorized active Invocation independently of Decision/ordinary result; no forced usage, draft lifecycle, additional inference or coordination. | ENGINEERING PASS / nonterminal publication, no extra Invocation, retained authorized Worker continuation, preparation failure isolation |
| A245 | R11,R12,R14,R15,R16,R21,R24,R26 | C34: Shared narrow durable observation registration across publication/ordinary outcome/late report; one journal, no duplicate durable bodies or conflated execution semantics. | ENGINEERING PASS representative / R2.1 exact late prefix ACK, shared observation registration and R3 exact final regression verified; R5 presentation correction does not change registration; permanent Store loss not guaranteed |
| A246 | R04,R08,R11,R12,R14,R15,R21,R24,R26 | C34: Atomic Finding and necessary new supporting observations; identity, provenance, reference closure, artifact retention, live/historical positions and historical compatibility preserved. | ENGINEERING PASS representative / atomic support closure, artifact, positions, retention and Store reopen; no exhaustive filesystem fault claim |
| A247 | R05,R08,R14,R15,R16,R21,R22,R23,R24,R26,R28 | C34: Exact idempotency, conflicts, visible-unacknowledged commit, lost receipt, queued admission, revocation, pending-write lifetime, concurrent publication and recovery; no extra writer or blind retry. | PARTIAL / R1–R3 recovery/receipt controls verified at exact R4 baseline; R5 tests own ACK presentation without changing durability; C34R1-E07 residual existence OPEN |
| A248 | R03,R04,R11,R12,R14,R15,R21,R24,R28 | C34: Preserve Decision.findings, ProviderResult.findings and exact ordinary/rejected/late receipt correlation for previously persisted observations; own new refs usable without global scope expansion. | ENGINEERING PASS representative / ordinary/rejected/late and own acknowledged retrieval/preflight correlation verified at R4 baseline; R5 original publication identity retained; no scope expansion |
| A249 | R02,R03,R04,R11,R12,R13,R17,R18,R20,R24,R32,R33 | C34: Minimum sufficient model-facing guidance via familiar working-note/source/agent concepts, practical value and material limits; actual advertised capabilities, literal instructions, no workflow or usage bias; measure schema/prompt overhead. | B SELECTED / R4 exact candidate verified; reported voluntary cloud note use and continued research; +262 to +505 rendered bytes, no universal efficacy/cost claim; R5 guidance unchanged |
| A250 | R02,R03,R04,R05,R07,R08,R09,R10,R11,R12,R13,R14,R15,R16,R17,R18,R19,R20,R21,R23,R24,R26,R28 | C34: Preserve C18/C21/C26/C28/C30/C31/C32/C33 contracts; native files/skills/scripts/subagents, non-Git and mutable environment, independent authority, ordinary execution without optional tools. | ENGINEERING PASS at exact R4 fce55b25a95c; R5 checkpoint integration 1060/1060 at e5212f9b6969, cleanup test normalization corrected; final regression required; F06 barrier retained |
| A251 | R03,R11,R15,R16,R21,R24,R25,R29,R31 | C34: Matched comparative and resource evidence: bytes, reads, calls, commits, serialization/write amplification, startup/discovery, ordinary cost, queue delay and memory; no disproportionate regression or mandatory additional inference. | PARTIAL / R5 matched comparison PASS at e5212f9b6969, exact +83 control metadata bytes; unchanged prompts/context/structural costs, isolated peak heap and native cost UNVERIFIED |
| A252 | R25,R29,R30,R31 | C34: All five mandatory workflows SUCCESS on exact final SHA; strict checkJs/import boundaries, regression, comparative/resource and npm/Nix distribution/Linux PTY. | R4 exact baseline PASS at fce55b25a95c / R5 exact candidate verification pending |
| A253 | R02,R03,R04,R07,R08,R09,R11,R12,R13,R16,R18,R19,R20,R26,R27,R31 | C34: Separate real matched native N/B/C scenarios, including outside RO/coding, natural choice and explicit controls; no usage KPI or fixture substitution; gaps UNVERIFIED. | PARTIAL / reported cloud voluntary intermediate publication, supporting refs, continued work, 5/5 recent Controller Invocations; full matched A/B/N34 and R5 Guardian control UNVERIFIED |
| A254 | R18,R19,R21,R24,R27,R31 | C34: Document actual contracts, narrow C32 successor, compatibility, architectural decisions, exact-SHA engineering/native evidence and limitations; prior native obligations unchanged. | DOCUMENTED to R5 candidate / see roadmap sections 15–17; B selected, known OPEN and UNVERIFIED obligations preserved |

| A255 | R03,R11,R12,R16,R21,R24,R31 | C35: Baseline and reproducible matched measurements; RED confirmed defects; distinguish reported self-noise mentions from proven origin. | UNVERIFIED — B35 |
| A256 | R03,R11,R12,R16,R24 | C35: Analyze eligible duplicates across entire authorized Operation, not fixed recent window; per-kind dispositions. | UNVERIFIED — D35 |
| A257 | R11,R12,R15,R21,R24 | C35: Assessment provenance from actual accepted Decision or explicit validated relation, no inference from text alone. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (D35) |
| A258 | R15,R21,R24,R28 | C35: Legacy snapshots/reopen without migration or invented provenance. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (D35) |
| A259 | R04,R08,R11,R12,R24 | C35: Dedup preserves independent identity, provenance, journal positions and original fetch; no user-text changes. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (D35) |
| A260 | R11,R12,R16,R24 | C35: Only exact full target in final delivery, no dangling/transitive/cyclic references or required extra fetch; comprehension separately tested. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (D35/N35) |
| A261 | R04,R08,R11,R16,R20,R24 | C35: Existing packing priorities, scope, coverage, mandatory technical/user input, explicit selection and wire budgets preserved. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (D35) |
| A262 | R03,R11,R16,R24,R31 | C35: Positive net serialized saving after marker/renderer overhead; A first, B only if warranted; fallback when unproven. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (D35) |
| A263 | R14,R15,R23,R28 | C35: Ordinary ACP Stop and next input continue same Operation; new chat/newOperation remain independent. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (O35) |
| A264 | R14,R15,R18,R23,R28 | C35: Disconnect/shutdown and new input permit safe continuation; read/load alone no execution. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (O35) |
| A265 | R14,R15,R21,R23,R26,R28 | C35: Orphan settlement and ACK preserve Operation target, canonical request/membership and unknown effects. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (O35) |
| A266 | R05,R08,R14,R15,R16,R23,R24 | C35: Cancelled Actions/Attempts cannot regain authority; ordinary question/technical continuation retains authorized Workers; old receipts stay attributable. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (O35) |
| A267 | R05,R08,R14,R15,R16,R19,R21,R22,R23,R24,R26,R28 | C35: Ownership, exact request identity, late receipts, durability, stale Stop, resources and current trusted permission preserved; no external replay. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (O35) |
| A268 | R11,R12,R18,R20,R24 | C35: Optional technical metadata only from actual structured events, bounded and attributable, no semantic classification or native gate. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (E35/R35) |
| A269 | R04,R08,R11,R12,R18,R20,R24 | C35: Trusted native scope distinguishes one-to-many updates and repeated IDs across Attempts; no guessed relation. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (E35/R35) |
| A270 | R04,R08,R11,R12,R16,R20,R24 | C35: Live list supports agreed optional metadata filters, original accepted metadata, legacy cursor and own scope. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (E35) |
| A271 | R04,R08,R11,R12,R16,R20,R24 | C35: Historical list supports agreed filters through ContextPort; retain historical non-MCP fallback and no new forced continuation. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (E35) |
| A272 | R04,R08,R11,R12,R20,R24 | C35: relatedTo resolves authorized anchor and trusted group; no foreign ref disclosure. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (E35) |
| A273 | R04,R08,R11,R16,R20,R24 | C35: Stable positions/prefix, filter/order binding, sparse/empty progress, append/late data, limits and legacy cursor correctness. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (E35) |
| A274 | R04,R11,R12,R16,R20,R24 | C35: Explicit optional bounded previews, metadata-only default, no costly extra materialization or reads, actual serialized limits. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (E35) |
| A275 | R04,R11,R12,R16,R20,R24 | C35: Preview truncation vs capture distinction, original whole/range/batch fetch and page coverage preserved. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (E35) |
| A276 | R04,R08,R11,R12,R18,R20,R24 | C35: No authority/disclosure expansion via filters, preview, counts or errors; closed scope and external tool collisions preserved. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (E35/R35) |
| A277 | R02,R03,R07,R08,R09,R10,R13,R16,R18,R19,R20,R25,R31 | C35: Ordinary path no added inference/Store operations, no forced optional usage or native capabilities regression; provider and portability controls. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (B35/E35/N35) |
| A278 | R03,R11,R15,R16,R21,R24,R31 | C35: Matched long-history and event-density resource measurements; conditional ControllerIntent investigation with no validation weakening. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (C35.6–7) |
| A279 | R18,R19,R21,R24,R27,R31 | C35: Normative docs, roadmap and evidence traceability updated truthfully; prior obligations retained. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (C35.8) |
| A280 | R25,R29,R30,R31 | C35: All five mandatory workflows SUCCESS on exact candidate SHA; native acceptance separate with observed/UNVERIFIED status. | PASS — five workflows at ff3593ba; native UNVERIFIED; documentation follow-up separate |
| A281 | R04,R11,R12,R18,R20,R24 | C35: Audit actual model-visible refs; minimal supported native bridge only when proven, otherwise compact provider-independent scoped discovery; no synthetic native events/wrappers. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (R35/N35) |
| A282 | R04,R08,R11,R12,R18,R20,R24 | C35: Correct identity and one-to-many correlation with no hook/metadata, aliases, legacy or repeated IDs; native work unaffected. | PARTIAL — engineering checkpoint ff3593ba PASS; individual/native gaps retained (R35) |
| A283 | R04,R08,R11,R12,R16,R18,R20,R24 | C35: Reduce proven RO retrieval mirror self-noise in ordinary discovery/context without mandatory filters; no name/payload inference, preserve original records/ref/fetch/positions/diagnostics and explicit inclusion; ambiguous origin retained. | OPEN — no proven mirror correlation; positive discovery verified, native UNVERIFIED |
| A284 | R02,R03,R07,R08,R11,R12,R16,R18,R19,R20,R24,R31 | C35: Self-noise reduction measured via repeated actual bridge calls; source records, external/native name collisions, errors, permissions and publication/decision receipts unaffected; no extra inference or ordinary I/O. | OPEN — no proven mirror correlation; positive discovery verified, native UNVERIFIED |
| A285 | R11,R16,R21,R31 | C36 — Baseline and candidate use identical inputs and receiving boundaries. F36-01–12 have provenance, actual results and explicit reproduction gaps. | I/E UNVERIFIED |
| A286 | R11,R16,R24,R27 | C36 — The next Controller sees known history loss after capture saturation. No completeness claim for unobserved data. | C: ACP SDK FIFO receiver fixture. I/E UNVERIFIED |
| A287 | R11,R12,R24 | C36 — Distinguish missing capture, eviction, partial capture, excerpt, omitted delivery and unavailable original in list and fetch. | C: ACP SDK fixture for eviction and uncaptured payloads. Other cases UNVERIFIED |
| A288 | R08,R11,R12,R20 | C36 — Historical and live coverage remain scoped and bounded across eviction, page continuation, stable refs and in-flight publication. | C/I UNVERIFIED |
| A289 | R08,R11,R14,R19,R23 | C36 — History pressure preserves the independent final result, permissions, cancellation, progress and repeated-call correlation. | C/I UNVERIFIED |
| A290 | R11,R16,R22,R23,R31 | C36 — Compare equal-budget retention variants and artifact trade-offs. FIFO retains recent eligible payloads without flushing for an impossible item, mutating committed refs or hiding retained buffers. | I/E UNVERIFIED |
| A291 | R03,R04,R17,R32 | C36 — Only registered profiles allowed by the explicit Worker role can be selected. Empty grants yield no eligible profile. | U/C UNVERIFIED |
| A292 | R04,R08,R17,R24 | C36 — A missing role or profile and a disallowed pair cause zero provider calls for that action with precise reasons. | C/I UNVERIFIED |
| A293 | R05,R08,R15,R17 | C36 — Recovery, retry and queued dispatch recheck current eligibility after configuration change. | I/E UNVERIFIED |
| A294 | R02,R03,R07,R32 | C36 — Controller chooses any eligible combination and effort or answers directly. No substitution or restriction of native roles. | U/E UNVERIFIED |
| A295 | R03,R16,R20 | C36 — When discovery works, show purpose and accurate authorized counts without recurring full catalog or availability claims. | PARTIAL — R17-T04 verifies exact scoped counts and indexed membership work for typed/no-MCP/MCP projection. Installed-native discovery, quality and cost remain UNVERIFIED. |
| A296 | R03,R04,R16,R20 | C36 — One catalog_list request resolves multiple categories and typed entries with summary/full, deterministic paging and explicit overflow. | PARTIAL — R16-T04 and R17-T04 verify bounded explicit pair/detail pages, typed refusal, changed membership cursor, and actual inline/MCP projection parity; complete native discovery and all compound queries remain UNVERIFIED. |
| A297 | R08,R17,R20 | C36 — Catalog pages, counts and errors reveal no secrets, hidden commands, unauthorized resources or unrequested skill bodies. | C/I UNVERIFIED |
| A298 | R03,R04,R18 | C36 — A no-MCP Controller can delegate from compact valid pairs on its first turn and request omitted entries on overflow. | PARTIAL — R16-T04 tests an actionable oversized role through no-MCP next-context and current scoped Catalog. Installed-native discovery/quality remains UNVERIFIED. |
| A299 | R04,R08,R11 | C36 — contextRefs controls inline selection and retrieval. accessibleRefs adds scoped retrieval only. Acknowledged own publications remain usable. | U/C UNVERIFIED |
| A300 | R04,R08,R20 | C36 — No access escalation via alias, cursor, related record, support, nested ref, artifact or stale grant. | C/I UNVERIFIED |
| A301 | R04,R08,R18 | C36 — Missing retrieval is visible and never implicitly expands a Worker's authorization or inline content. | C/E UNVERIFIED |
| A302 | R01,R04,R16 | C36 — Entire serialized Worker context fits handoffMaxBytes including user records, envelopes, technical facts and omission notices. | C/I UNVERIFIED |
| A303 | R04,R11,R16,R24 | C36 — Bounded technical state retains counts and visibility of unresolved attempts, failures and uncertain effects at scale. | U/I UNVERIFIED |
| A304 | R04,R16,R24 | C36 — Test exact byte boundaries, escaped Unicode, long IDs and impossible minimum with a scoped pre-dispatch failure. | U/C UNVERIFIED |
| A305 | R04,R05,R15 | C36 — Retry and duplicate identities distinguish changed assignments, selection and effective scope while respecting canonical aliases. | PARTIAL — R17-T03 verifies canonical aliases, repeated inline refs, retrieval-only grants and exact provider idempotency key/one effect on the Application fixture. Changed order/grants and unmatched historical proofs refuse; installed-native idempotency and compound recovery remain UNVERIFIED. |
| A306 | R04,R06,R11 | C36 — Next eligible Controller receives new Worker results within budget, with status, provenance and explicit gaps. | I/E UNVERIFIED |
| A307 | R04,R11,R16 | C36 — Repeated turns omit previously delivered full report bodies unless explicitly selected or technically due. Compare actual payload bytes. | I/E UNVERIFIED |
| A308 | R06,R11,R12,R15 | C36 — Late, partial and skipped reports stay discoverable via WorkMap and history across later receipts, restart and session loss. | I: `tests/integration/c36-incremental-results.test.js` covers an excerpted body across turns and snapshot round-trip. Skipped bodies, process restart and E UNVERIFIED. |
| A309 | R01,R11,R28 | C36 — Initial user body appears once across objective, history, ordered blocks and actual wire presentation. | C/E UNVERIFIED |
| A310 | R01,R11,R28 | C36 — Each new message reaches the first handling Controller intact. Earlier originals are addressable and identical inputs remain distinct. | C/E UNVERIFIED |
| A311 | R01,R05,R08,R19 | C36 — Chronology, request identity, selected skills, ordered attachment provenance and permissions survive repeated selection and recovery. | I/E UNVERIFIED |
| A312 | R03,R07,R20,R33 | C36 — ro_help gives current role- and capability-specific guidance. Core completion remains possible without help. | C/E UNVERIFIED |
| A313 | R08,R16,R20 | C36 — Multi-topic read is bounded and side-effect free. Test unknown topics, collisions, pagination and no implicit publication. | PARTIAL — R16-T05 cites actual multi-topic, unknown, pagination, alias, external-call and closed-invocation assertions; complete side-effect and native checks remain UNVERIFIED. |
| A314 | R03,R20,R29 | C36 — Prompt, tool descriptions and help share contract fragments and stay consistent with schemas and runtime availability. | U/C UNVERIFIED |
| A315 | R11,R18,R23 | C36 — Supported successive Controller Invocations in one Operation reuse one compatible native session across separate processes. | PARTIAL — ACP SDK subprocess reuse after close passes on the worktree; native RO path UNVERIFIED. |
| A316 | R15,R18,R23 | C36 — Restart restores the authorized binding when supported. A fresh-only provider still works. | PARTIAL — ACP SDK fixture disk reopen and fresh-only execution pass on the worktree; native restart UNVERIFIED. |
| A317 | R05,R08,R11,R19,R24 | C36 — Replay cannot cause live evidence, Activity, final output, Decisions, grants, Findings or repeated tool effects. | PARTIAL — SDK fixture fences resume/load message replay, including reuse of a historical message ID, and blocks pre-prompt MCP calls; other replay channels UNVERIFIED. |
| A318 | R08,R18,R20,R23 | C36 — A fresh MCP endpoint works for the current Invocation only. Old credentials, pending requests and stale tool sets confer no access. | PARTIAL — ACP SDK fixture observes current MCP discovery, rejects old endpoint and permits active current calls; cached descriptors and native RO path UNVERIFIED. |
| A319 | R08,R17,R18,R32,R33 | C36 — Model, mode and reasoning changes take effect or report specific refusal. No silent execution under old settings. | PARTIAL — ACP SDK subprocess reselects current model after resume; combined mode and reasoning changes after resume UNVERIFIED. |
| A320 | R11,R12,R15,R18 | C36 — Native session loss preserves scoped knowledge and the ability to continue safely from RO history. | E/N UNVERIFIED |
| A321 | R11,R19,R21,R23 | C36 — Reused native session IDs remain correlated with their own Operation, attempt and provider scope. | C/I UNVERIFIED |
| A322 | R11,R15,R24 | C36 — Delivery decisions use confirmed technical facts. Reservation, packing, resume and model cursor cannot independently establish transmission. | U/I UNVERIFIED |
| A323 | R05,R14,R15,R22,R23 | C36 — Stop, cancellation during negotiation, crash, late outcome and ambiguous send preserve withdrawal, cleanup and no automatic replay. | PARTIAL — R16-T01 adds shutdown, attachment close and late pre-prompt result controls; R17-T01 adds correlated peer-cancelled restore and authentic old-writer compatibility. Acquisition before a durable receipt and complete native crash combinations remain UNVERIFIED. |
| A324 | R02,R03,R16,R20,R31 | C36 — Compare full, deduplicated and help-based instructions for correct completion, discovery and end-to-end cost. Reject unsupported reductions. | E/N UNVERIFIED |
| A325 | R16,R23,R25,R29,R30,R31 | C36 — Report exact regression, resource, comparative, package, PTY and Nix results with limitations. | I/E UNVERIFIED |
| A326 | R18,R19,R27,R31 | C36 — Record N36-01–21 by version and evidence. Verify five successful push workflows on the exact final implementation SHA. | PARTIAL — five successful push workflows were independently verified on R16 d286c4b; exact R17 workflow evidence is reported with the final SHA externally. Installed-native N36-01–21 remain UNVERIFIED. |
| A327 | R11,R18,R19 | C36 — Handle supported ACP compaction notifications with attributed lifecycle and optional summary. | PARTIAL — SDK fixtures verify ordered chunks, patches, replacement, clears, missing summary, unknown status and unfinished compaction. R17-T02 adds the same-native-session continuation and next-wire coverage boundary. Full installed-native lifecycle UNVERIFIED. |
| A328 | R07,R11,R18 | C36 — Absence of compaction capability or events leaves ordinary execution and retrieval usable. | C/E UNVERIFIED |
| A329 | R05,R11,R19 | C36 — Loaded historical events cannot generate new compaction activity for the current Invocation. | PARTIAL — SDK fixture verifies a historical compaction notification during load produces no live capture. Outer ACP multiplexing and native RO replay UNVERIFIED. |
| A330 | R01,R05,R15,R28 | C36 — Automatic user delivery occurs once in normal execution. Proven not_sent remains due and ambiguous sends are never blindly replayed. | I/E UNVERIFIED |
| A331 | R01,R11,R12,R18 | C36 — After loss, compaction, restart or provider switch the original remains explicitly retrievable without automatic full repetition. | E/N UNVERIFIED |
| A332 | R01,R08,R11 | C36 — Historical recordKind=user selects original messages only, preserving source filters, query binding, current scope and existing live semantics. | C/I UNVERIFIED |
| A333 | R03,R11,R13 | C36 — No host inference about model memory or task relevance determines delivery, invalidation, completion or retry. | U/E UNVERIFIED |
| A334 | R03,R11,R12,R24 | C36 — Fresh context contains the current completion contract, technical limitations, addresses and a functioning recovery path. | E/N UNVERIFIED |
| A335 | R03,R11,R16 | C36 — Self-describing counts, refs and availability require no duplicate field legend. Test interpretation through actual selection. | C/E UNVERIFIED |
| A336 | R11,R16,R23 | C36 — Measure added bytes, traversals, serialization and retention across long histories. No unbounded duplicate technical ledger. | I/E UNVERIFIED |
| A337 | R03,R05,R06,R33 | C36 — Wait plus context and optional effort binds once to the next eligible turn. No implicit trigger or immediate continue plus wait. | U/I UNVERIFIED |
| A338 | R03,R11,R12,R33 | C36 — A fresh no-MCP Controller can explicitly reselect previously delivered input without a refs-only cycle or automatic retry. | E UNVERIFIED |
| A339 | R01,R11,R16 | C36 — A selected 70,000-byte original fitting the Controller budget reaches one requested turn despite a 65,536-byte fetch limit. Test smaller budgets and exact byte continuation. | C/E UNVERIFIED |
| A340 | R03,R04,R05,R06 | C36 — A disallowed pair, unavailable or failed Worker leaves valid siblings runnable, dependencies respected and replanning with the Controller. | I/E UNVERIFIED |
| A341 | R04,R05,R24 | C36 — Missing role on a recognizable Worker action yields an isolated failure. Malformed envelope and ambiguous graph checks remain. | PARTIAL — R16-T05 cites recognizable invalid action decoding and mixed sibling refusal/dispatch assertions. Full malformed graph/recovery combination and E remain UNVERIFIED. |
| A342 | R04,R16,R23 | C36 — Bound temporary handoff allocation and serialization work through 10,000 attempts, including impossible minimum and large selected records. | PARTIAL — R16-T03 checks bounded scoped body materialization through 10,000 attempts and selected/unselected original projections. Actual peak contention and all impossible-minimum combinations remain UNVERIFIED. |
| A343 | R04,R08,R11 | C36 — Omitted or forbidden records cannot leak through totals, coverage, previews, cursors, timing of grant changes or related identities. | PARTIAL — R16-T03/T05 cite scoped membership/count and unselected fetch assertions. R25-T01 covers private work-map pointers, visible-only reduced row counts and pagination. Full related cursor/artifact and changed grant timing composition remains UNVERIFIED. |
| A344 | R14,R23,R26 | C36 — A Decision preceding actual detachment cannot authorize overlapping use of that session. Waiting is cancellable and unrelated work advances. | PARTIAL — R17-T01 verifies the correlated peer-cancelled restore setup boundary and no blind fresh acquisition in a compatible Operation. Real provider overlap, complete detachment/timeout combinations and installed-native execution remain UNVERIFIED. |
| A345 | R08,R15,R17,R23 | C36 — Incompatible provider scope, switch back and late previous completion cannot resurrect a stale binding or cross Operations. | I/E UNVERIFIED |
| A346 | R03,R18,R20 | C36 — Actual discovery and successful current tool execution are verified separately. Configuration alone never proves discoverability. | C/I UNVERIFIED |
| A347 | R05,R08,R19,R23 | C36 — Reused ACP and MCP request IDs across generations cannot cross-grant permission, duplicate admission or corrupt current results. | C/I UNVERIFIED |
| A348 | R14,R23,R26 | C36 — Slow preparation does not block the coordinator, cancellation or other Operations. Exercise timeout and failed cleanup. | I/E UNVERIFIED |
| A349 | R05,R06,R08,R15 | C36 — Exactly one negotiated projection uses the reserved snapshot with a final authority check. Later journal changes remain due. | I/E UNVERIFIED |
| A350 | R11,R18,R19 | C36 — Compaction updates respect patch, clear, chunk and replacement semantics, absent summaries, interruption and unknown events. | PARTIAL — R16-T02 checks SDK identity, terminal chunk, interruption coverage and bounded tracking; R17-T02 checks conservative chunk-only identity across resume/load, explicit status and the next actual prompt. Installed-native lifecycle combinations remain UNVERIFIED. |
| A351 | R08,R19,R21,R26 | C36 — One outer ACP chat multiplexes independent native sessions without conflating IDs, lifecycle, progress, compaction or usage. | I partial: the outer ACP SDK fixture restores two independent native sessions on one chat, fences replay and scopes reused compaction IDs. Native provider, usage and broader progress coverage UNVERIFIED. |
| A352 | R07,R08,R20 | C36 — Native unregistered skills, files, scripts, tools and subagents remain usable with normal provider permissions. | E/N UNVERIFIED |
| A353 | R09,R10,R11 | C36 — Mutable workspace, absent Git and no-workspace requests cause no fingerprint checks, forced reset, invalidation or new gate. | E/N UNVERIFIED |
| A354 | R10,R17,R18,R29,R30 | C36 — New runtime paths use portable APIs and provider-neutral contracts. Exercise distinct path conventions and non-shell execution. | C/I UNVERIFIED |
| A355 | R02,R07,R16,R18,R31 | C36 — Compare direct native execution with matched baseline, optimized fresh and continued variants. Report quality, cost and capability differences. | E partial: matched synthetic A–D wire comparison checks exact answers and reread cost on a no-MCP workload. Matched direct native variant and wider workloads UNVERIFIED. |
| A356 | R02,R03,R13,R16 | C36 — Simple direct answer completes in one Controller call with zero compulsory Workers, help, discovery, publication, continuation or extra inference. | E partial: synthetic ACP single-turn case uses one prompt and no Workers or MCP. OpenCode 2.5.1 with `opencode/hy4-flash-free` answered 391 through RO in one Controller invocation without MCP or Workers. Other providers and model settings remain UNVERIFIED. |

C36 [implementation scope](../docs/roadmap/C36_NATIVE_CONTROLLER_CONTINUITY.md) extends R01–R33. A285–A356 are planned. Historical statuses remain tied to their tested revisions. For C36, A309–A311 and A330–A339 refine the earlier automatic presentation rules in A123, A176 and A261 while preserving provenance, original access and mandatory first delivery. Track [native evidence](../docs/roadmap/NATIVE_ACCEPTANCE.md#c36-native-acceptance) independently.

### C36-R1 verification

| Case | Boundary checked | Candidate evidence and remaining scope |
|---|---|---|
| C36R1-T01 | Diagnostic baseline | Fixed 52fc177, 18 cases, 8 passed, 10 failed, 0 skipped. |
| C36R1-T02–04 | ACP result and permission metadata | SDK peer checks anonymous valid finalization, 700 updates, and retained title, kind and location at 70,000 bytes. Additional compound permutations remain UNVERIFIED. |
| C36R1-T05–07 | Permission lifecycle and capture rotation | The 400-update fixture retains ID 399 and the 160 × 16 KiB case checks protected publication and payload loss. ProviderPort RED/GREEN checks fence evicted ordinals and preserve eviction eligibility on preparation failure. LocalStateStore faults check protection for uncertain publication and durable reopen. Peak resource measurements and combined descriptor races remain UNVERIFIED. |
| C36R1-T08–11 | Worker eligibility and Catalog visibility | Generic ProviderPort tests cover revoked or changed routes at open and confirm authorized compact projection. Full native transport permutations remain UNVERIFIED. |
| C36R1-T12 | Standalone attachment re-selection | The real SDK subprocess received image and embedded text blocks on turns one and three and none on turn two. The unmodified test failed against `52fc177` and passed against the candidate. Resolver failure and reopened transport remain UNVERIFIED for this case. |
| C36R1-T14 | Accepted original identity | The rendered prompt contains one 70,009-byte original with both reference forms at both requested budget pairs. Distinct accepted equal-text records remain separate. |
| C36R1-T16 | Next-turn triggers | Decision decode and the provider-boundary fixture accept Actions without an explicit wait and run them with or without a history selection. The decoder rejects options alone, simultaneous wait and continue, and clarification with continuation. Restart and other compound cases are tracked in T17. |
| C36R1-T18 | Worker retrieval visibility | The rendered Worker prompt reports one additional record without the selected body or an unknown identifier. Scoped fetch succeeds for the selected record and refuses an unselected ref. Native retrieval and resource-scale coverage remain UNVERIFIED. |
| C36R1-T19 | Handoff scale | Existing fixed 10,000-attempt test checks strict final serialized size. Intermediate allocation measurements remain UNVERIFIED. |
| C36R1-T20–21 | Worker report delivery across correction | Confirmed sent, ambiguous and unsent correction fixtures distinguish repeated bodies. Full combined restart and late-result scenarios remain UNVERIFIED. |
| C36R1-T22–24 | Single preparation and module ownership | Synthetic preparation measurements and held negotiation tests cover one pack against the dispatch snapshot. Shared history and ACP current result have independent state ownership. |
| C36R1-T25 | Restore error boundaries | Actual ACP SDK peer distinguishes method absence, which permits fresh pre-prompt setup, from invalid session, denial, busy and internal error, which produce known no-send with no new session. Existing interruption cases cover cancelled and disconnected restoration. Native session deletion and its standardized error classification remain UNVERIFIED. |
| C36R1-T26–30 | Native restore and session compatibility | Existing SDK evidence in E01–E32 covers isolated replay, close, cancellation, compatible reuse and A→B→A. Native provider compatibility, overlapping session ownership and the full multiplexing permutations remain UNVERIFIED. |
| C36R1-T31 | Invocation-specific help | Actual loopback MCP lists Controller guidance under text completion and preserves the negotiated aliases under MCP completion. Full help/completion quality comparison remains UNVERIFIED. |
| C36R1-T13/T15/T17 | Compound delivery | Restart with provider switch, full range and budget combinations, and choices across duplicate and rejected responses remain partially verified by the C36 suites below. |
| C36R1-T32–T36 | Comparative, resource and native acceptance | Historical measurements are revision-specific. Full comparison of instruction variants, native resource and retrieval cost, and final SHA workflows remain UNVERIFIED at this checkpoint. |

### C36 adversarial verification

The entries below distinguish fixture coverage from the remaining integrated boundary. Native results are tracked separately.

| Case | Engineering evidence and remaining gap |
|---|---|
| E01 | SDK verified — resume after completed compaction and disk reopen keeps the original patch once and fences its replay. Real-provider compaction followed by RO resume is UNVERIFIED. |
| E02 | PARTIAL — ACP FIFO preserves canonical refs with explicit missing bodies and next-turn coverage. A resumed session with incomplete native memory is UNVERIFIED. |
| E03 | PARTIAL — the 16 KiB SDK Controller projection carries explicitly selected original text. A reduced provider window after restore is UNVERIFIED. |
| E04 | PARTIAL — SDK resume and negotiated load are exercised with changed advertised support. Capability loss across a real provider restart is UNVERIFIED. |
| E05 | PARTIAL — ACP C28-R3 corrects rejected text intent and keeps correction identity. The same case across resumed generations is UNVERIFIED. |
| E06 | SDK verified — disconnect after receipt of a restored prompt preserves unknown dispatch certainty and effect, without opening a fresh session. Native interruption is UNVERIFIED. |
| E07 | PARTIAL — C36.5 late results remain due after the dispatch snapshot boundary. The combined staged ACP projection and late receipt is UNVERIFIED. |
| E08 | PARTIAL — C36.5 preserves a partial report ref across packing and snapshot encode/decode. Complete omission across a process restart is UNVERIFIED. |
| E09 | SDK verified — a replacement peer with no earlier prompt sees the complete current Controller instruction contract and current user input after restore. Model behavior after native memory loss is UNVERIFIED. |
| E10 | PARTIAL — existing Stop-then-input regressions and A351 Stop during restore pass separately. New input after stopping a restored session is UNVERIFIED. |
| E11 | PARTIAL — queued and later C36.2 admissions recheck configured grants. Configuration changes while a native restore is pending are UNVERIFIED. |
| E12 | PARTIAL — C36.6 distinguishes chronological user turns and preserves original access. A changed goal after session loss has no matched trace. |
| E13 | PARTIAL — SDK definitive session rejection causes no second prompt. Actual native session deletion is UNVERIFIED. |
| E14 | PARTIAL — fixture disk reopen and orderly detach are observed. RO-mediated process kill and subsequent native recovery are UNVERIFIED. |
| E15 | SDK verified — transport loss while resume holds historical traffic leaves the prompt unsent and replay fenced. Native provider boundary UNVERIFIED. |
| E16 | SDK verified — outer ACP Stop during held restore leaves the prompt unsent with no effect. Native provider boundary UNVERIFIED. |
| E17 | PARTIAL — resumed model selection is confirmed in the SDK peer. Model change following Stop is UNVERIFIED. |
| E18 | PARTIAL — the new bridge is discovered and the old endpoint is revoked in SDK tests. Bridge loss after the current native restore is UNVERIFIED. |
| E19 | PARTIAL — C30 external ACP recovery covers repeated request identity and scope. Reused request IDs straddling a restored generation are UNVERIFIED. |
| E20 | PARTIAL — C30 fences late provider replies across Operation ownership. Late completion of a previous restored generation is UNVERIFIED. |
| E21 | PARTIAL — resume/load replay stays out of live SDK observations. Replay of a prior Decision submission on a new bridge has no dedicated trace. |
| E22 | PARTIAL — C12R.9 artifact fetch fixtures cover integrity and retention after reopen. A missing artifact selected after ACP restore is UNVERIFIED. |
| E23 | PARTIAL — handoff packing covers 10,000 attempts and exact minimum checks. Intermediate resource use with large selected history remains UNVERIFIED. |
| E24 | PARTIAL — A351 restores separate provider sessions from one outer chat. Multiple concurrent outer chats with native providers are UNVERIFIED. |
| E25 | PARTIAL — C36.2 rechecks current grants at queued dispatch and on a later turn. Role changes across persistent recovery are UNVERIFIED. |
| E26 | PARTIAL — A351 scopes identical compaction IDs to separate Operations. Reused tool-call IDs across ACP generations remain UNVERIFIED. |
| E27 | SDK verified — C36.10 captures a compaction event with no summary and preserves the ordinary result. Native provider boundary UNVERIFIED. |
| E28 | PARTIAL — baseline and fresh-only ACP fixtures run without compaction events. A negotiated loss of compaction support in a live session is UNVERIFIED. |
| E29 | PARTIAL — C36.6 delivers a 70,000-byte original first and retrieves it later. Full budget boundary combinations are UNVERIFIED. |
| E30 | Fixture verified — C36.6 explicitly rereads the complete 70,000-byte original on the selected no-MCP Controller turn. Matched synthetic ACP wire comparison covers a shorter original. |
| E31 | SDK verified — the impossible ordered user handoff budget yields a scoped refusal and zero Worker sends. Exact-size combinations remain UNVERIFIED. |
| E32 | PARTIAL — A→B→A uses three fresh bindings and the fourth compatible turn resumes the third. A late outcome during the switch and real-provider switching are UNVERIFIED. |

| Requirement | Additional C36 scenarios |
|---|---|
| `R01` | A302, A309, A310, A311, A330, A331, A332, A339 |
| `R02` | A294, A324, A355, A356 |
| `R03` | A291, A294, A295, A296, A298, A312, A314, A324, A333, A334, A335, A337, A338, A340, A346, A356 |
| `R04` | A291, A292, A296, A298, A299, A300, A301, A302, A303, A304, A305, A306, A307, A340, A341, A342, A343 |
| `R05` | A293, A305, A311, A317, A323, A329, A330, A337, A340, A341, A347, A349 |
| `R06` | A306, A308, A337, A340, A349 |
| `R07` | A294, A312, A328, A352, A355 |
| `R08` | A288, A289, A292, A293, A297, A299, A300, A301, A311, A313, A317, A318, A319, A332, A343, A345, A347, A349, A351, A352 |
| `R09` | A353 |
| `R10` | A353, A354 |
| `R11` | A285, A286, A287, A288, A289, A290, A299, A303, A306, A307, A308, A309, A310, A315, A317, A320, A321, A322, A327, A328, A329, A331, A332, A333, A334, A335, A336, A338, A339, A343, A350, A353 |
| `R12` | A287, A288, A308, A320, A331, A334, A338 |
| `R13` | A333, A356 |
| `R14` | A289, A323, A344, A348 |
| `R15` | A293, A305, A308, A316, A320, A322, A323, A330, A345, A349 |
| `R16` | A285, A286, A290, A295, A296, A302, A303, A304, A307, A313, A324, A325, A335, A336, A339, A342, A355, A356 |
| `R17` | A291, A292, A293, A297, A319, A345, A354 |
| `R18` | A298, A301, A315, A316, A318, A319, A320, A326, A327, A328, A331, A346, A350, A354, A355 |
| `R19` | A289, A311, A317, A321, A326, A327, A329, A347, A350, A351 |
| `R20` | A288, A295, A296, A297, A300, A312, A313, A314, A318, A324, A346, A352 |
| `R21` | A285, A321, A351 |
| `R22` | A290, A323 |
| `R23` | A289, A290, A315, A316, A318, A321, A323, A325, A336, A342, A344, A345, A347, A348 |
| `R24` | A286, A287, A292, A303, A304, A317, A322, A334, A341 |
| `R25` | A325 |
| `R26` | A344, A348, A351 |
| `R27` | A286, A326 |
| `R28` | A309, A310, A330 |
| `R29` | A314, A325, A354 |
| `R30` | A325, A354 |
| `R31` | A285, A290, A324, A325, A326, A355 |
| `R32` | A291, A294, A319 |
| `R33` | A312, A319, A337, A338 |

C35 approved scope: [detailed plan](../docs/roadmap/C35_CONTEXT_EFFICIENCY_CONTINUITY.md). A255–A284 extend existing R traceability. B35/D35/O35/E35/R35 and N35 are verification families, not prescribed test counts or runtime stages. All C35 criteria initially UNVERIFIED. Intermediate engineering evidence: the C35 targeted suite passed at 72f9c8ec and matched renderer/Store comparison succeeded on the same SHA; provider-contracts passed at 156ce301. Candidate claims remain provisional until exact final SHA and remaining cases are verified; see the plan's continuation implementation evidence. Record exact test path, exit, run and candidate SHA; native evidence separate. C34 and earlier dispositions retained.

C32 approved scope: [detailed plan](../docs/roadmap/C32_CAPABILITY_CLARITY.md). A206–A217 map to existing R requirements. Guidance/renderer changes, matched comparison, exact implementation SHA CI and C32.4 NO CHANGE source audit are recorded in STATUS and DECISIONS. A207–A212/A215/A216 engineering PASS at the implementation checkpoint; A214 research complete NO CHANGE; A206/A213 source/fixture audit with external native versions and availability UNVERIFIED. Evidence-only documentation follow-up requires separate CI. A217 remains separate native acceptance; no synthetic native PASS. Existing prior criteria and evidence remain unchanged.

C33 engineering scope: [detailed plan](../docs/roadmap/C33_CONTRACT_RELIABILITY.md). A218–A234 map to existing R requirements; no new runtime requirements. T33-01–77 and R33-T01–09 are verification scenarios, not a prescribed test count. Observed evidence and remaining gaps are recorded in the [C33-R1 verification section](../docs/roadmap/C33_CONTRACT_RELIABILITY.md#c33-r1--review-remediation-and-engineering-evidence-2026-12-10), including supplemental C33R1-E01–E30 and F01–F14; [R2 verification and dispositions](../docs/roadmap/C33_CONTRACT_RELIABILITY.md#c33-r2--residual-finalization-and-recovery-boundaries-2026-12-10) cover R33R2-T01–T24; [R2.1 targeted verification](../docs/roadmap/C33_CONTRACT_RELIABILITY.md#c33-r21--final-targeted-contract-verification-2026-12-10) covers R33R21-T01–T03 with RED/GREEN (T01 has two variants); [R2.2 restart verification](../docs/roadmap/C33_CONTRACT_RELIABILITY.md#c33-r22--historical-action-recovery-consistency-2026-12-10) covers R33R22-T01–T02 with actual process restart RED/GREEN; [R2.3 recovery verification](../docs/roadmap/C33_CONTRACT_RELIABILITY.md#c33-r23--accepted-execution-obligations-recovery-2026-12-10) covers R33R23-T01–T02 with actual process restart RED/GREEN and the adjacent audit. [R3 semantic parity verification](../docs/roadmap/C33_CONTRACT_RELIABILITY.md#c33-r3--execution--recovery-semantic-parity-2026-12-11) covers R33R3-T01–T05, four RED/GREEN defects and adjacent controls. [R3.1 terminal dependency verification](../docs/roadmap/C33_CONTRACT_RELIABILITY.md#c33-r31--terminal-dependency-consistency--engineering-closure-2026-12-11) covers R33R31-T01–T03, including actual restart, shared and later-selected predecessor, and revision-acknowledgement failure. Engineering PASS reflects sufficient contract evidence, not every theoretical interleaving. No unexecuted scenario is PASS. Justified NO CHANGE for disproved hypotheses is valid; necessary unexecuted checks remain UNVERIFIED. Native N33 is separate; A217 remains PARTIAL / OPEN.

C34 approved scope: [detailed plan](../docs/roadmap/C34_KNOWLEDGE_ACCESSIBILITY.md). A235–A254 extend existing R traceability; current dispositions are linked to the C34 implementation evidence, T34 families and N34 scenarios are verification obligations, not prescribed test counts or runtime stages. No retrospective change to C32.4 or prior native evidence. C34R4-E01–E25 refine A235–A254 (especially A249, A251–A254); see roadmap section 16. Recommended practices are guidance, not new admission or runtime obligations. Candidate B selected in R5 on reported practical observations; native efficacy remains separate from engineering verification. C34R5-E01–E26 refine A235–A254; see roadmap section 17 for precise dispositions, exact metadata-only comparison and targeted verification. No change to prior criteria.

### C32-R1 — Knowledge Guidance Consistency & Verification

Remediation baseline `934cb77ee8eedccfd019b7a82020cd3ce1fea391`; implementation checkpoint `e317584d65b989b66d0a57da9ad22ba8edfbfeeb`; see STATUS for exact-SHA CI including first failure and successful unchanged rerun, DECISIONS for V01–V10. These supplemental criteria do not replace A206–A217.

| ID | Evidence | Engineering disposition |
| --- | --- | --- |
| C32R1-E01 | Actual admitted Finding arrives during reservation/open; baseline loses guidance, remediation retains it. | PASS |
| C32R1-E02 | Independent common guidance survives complete, truncated and omitted delivery; no false availability promise. | PASS |
| C32R1-E03 | Actual Invocation rehash matches durable route; changed request differs; existing retry checks pass. | PASS |
| C32R1-E04 | Independent history scan removed; no additional index/cache. | PASS |
| C32R1-E05 | Compact knowledge and Worker capability explanations retain unique semantics. | PASS |
| C32R1-E06 | Literal role/skill and repeated Unicode task constraints preserved at receiving boundaries. | PASS |
| C32R1-E07 | Scoped retrieval, denied unselected record, ordinary reports and unchanged Invocation count. | PASS |
| C32R1-E08 | Reservation/open barriers, parallel Workers and queued cancellation exercised. | PASS |
| C32R1-E09 | B/C/R comparisons on 12/260-event accepted histories; context/coverage equality, bytes and timings. | PASS |
| C32R1-E10 | V01–V10 actual SDK child/CLI stdin/structured ProviderPort audit. | PASS |
| C32R1-E11 | Final MCP Finding admitted only after end_turn, correct author/identity and one Invocation. | PASS |
| C32R1-E12 | C32.4 research extended; NO CHANGE; actual external executor versions/native use unverified. | PASS |
| C32R1-E13 | C28–C32 contracts unchanged and regression suites passed. | PASS |
| C32R1-E14 | All five mandatory workflows pass exact implementation SHA; Regression rerun after one intermittent C30 test failure, no test changes. | PASS |
| C32R1-E15 | STATUS/DECISIONS/matrix/native procedure record actual evidence; docs-only HEAD requires separate CI. | PASS |
| C32R1-E16 | Engineering results separated from native acceptance; A217 remains OPEN/UNVERIFIED. | PASS |

A206/A213 engineering delivery audit complete; A207–A212/A215/A216 engineering PASS at R; A214 research NO CHANGE; A217 OPEN/UNVERIFIED. No native PASS inferred, no earlier obligation superseded.

### C32-R2 — Background Worker Cancellation Reliability & Native Acceptance

B/C/R and exact evidence checkpoint `6528083394f7432a3a5a737589ccd35ef5a8e868`; see STATUS for job links, retained failures and limits. Engineering only; no runtime change. Supplemental criteria do not replace earlier A or R1 criteria.

| ID | Evidence | Disposition |
| --- | --- | --- |
| C32R2-E01 | B/C/R unmodified and diagnostic series; both lockfiles identical. | PASS |
| C32R2-E02 | Observed pre-C32 fixture TypeError, exact original CI failure untraceable retrospectively. | PASS (observed mechanism) |
| C32R2-E03 | Trace confirms both Worker opening orders; exact slow profile/Attempt barrier. | PASS |
| C32R2-E04 | Fixture corrected, no production correction required; assertions strengthened. | PASS |
| C32R2-E05 | Slow-only RED (TypeError, unknown, no abort) and GREEN on each B/C/R. | PASS |
| C32R2-E06 | Stale Stop rejected; open/invoke/artifact target unaffected; exact resource-queue combination not separately exercised. | PASS (targeted boundaries) |
| C32R2-E07 | Existing actual cancellation, close, RPC abort and EOF/shutdown regressions retained. | PASS |
| C32R2-E08 | Peer snapshot unchanged and writer idle, new prompt; existing independent runtimes suite. | PASS |
| C32R2-E09 | Both Worker completions, ordinary result, exact committed outcome and artifact bytes; existing unknown/late outcome contracts retained. | PASS |
| C32R2-E10 | Changed fixture holds slow by profile or exact invocation/capture barrier; no ordinal open selection. | PASS |
| C32R2-E11 | Full regression and comparative jobs including C32-R1 at evidence checkpoint. | PASS |
| C32R2-E12 | All five evidence checkpoint workflows successful; exact final cleanup/documentation HEAD separate. | PASS at evidence checkpoint; final CI separate |
| C32R2-E13 | A217 native UNVERIFIED; reproducible user procedure and N32 scenario status recorded. | PASS (documentation only) |
| C32R2-E14 | Original and diagnostic failures, evidence, uncertainty and native status retained. | PASS |

| Lifecycle scenario | Existing or extended coverage (host-acp.test.js unless noted) |
| --- | --- |
| T-R2-01 | C30-R9.2 finished/background/redelivery |
| T-R2-02 | UNVERIFIED exact stale Stop while queued for a slot; C32-R1 queued cancellation and reservation-wait tests retained (not equivalent). |
| T-R2-03 | C30-R9.2 background: reserved exact slow profile held in provider.open |
| T-R2-04 | C30-R9.2 background-invoke: actual durable dispatched Attempt held inside invoke |
| T-R2-05 | C30-R9.2 background-invoke |
| T-R2-06 | C30-R9.2 background-artifact, writeArtifact entry held, exact ref and bytes |
| T-R2-07 | C30-R9.2 twice stale Stop, both requests correlated, unchanged snapshot |
| T-R2-08 | C30-R9.2 held peer; C30 A180/A186/A189 separate runtimes |
| T-R2-09 | C30-R9.2 next prompt; C30-R9.1 stale native wire cancellation |
| T-R2-10 | C30-R9.1 S01-S06 ordinary Stop; C30-R9 T41-T45 native RPC abort |
| T-R2-11 | C32-R1 actual queued Operation cancellation; C30-R9.2 failed-cancel path retains failure semantics |
| T-R2-12 | C30-R9 T17-T19 background close, T16/T39-T40 multiple Workers; C30-R7 T06 background EOF |
| T-R2-13 | retry.test.js unknown outcome changes delivered context; orchestrator.test.js timeout/unknown effects; controlled RED preserves unknown |
| T-R2-14 | C30-R9 T22/T33 late provider reply; orchestrator.test.js correlated reply during cleanup |
| T-R2-15 | C30-R9 T17-T19 and T22/T33 reloaded attachment; C30-R9.2 next prompt |

A206–A213/A215/A216 remain engineering PASS subject to observed scope above; A214 NO CHANGE. Independent review verified all five workflows at `de5fdc733ca5f21000549cc715e1bf068e3bd9be`, 1098/1098 root and 15/15 Linux PTY. Subsequent user-native evidence: A217 PARTIAL / OPEN; N32-05 PASS, observed voluntary Findings/reuse and mutable continuation verified, remaining exact and matched comparative checks UNVERIFIED; N32-07 N/A. See [native results](../docs/roadmap/NATIVE_ACCEPTANCE.md#c32--observed-native-acceptance-results-2026-12-10). Historical checkpoint dispositions above retained; no claim that all scheduling orders, task quality or external provider behavior have been verified.



C31 approved scope: [detailed plan](../docs/roadmap/C31_ORCHESTRATION_EFFICIENCY.md). A195–A205 map to existing R requirements above; planned criteria are not evidence of PASS. Prior criteria, results and native obligations retain their recorded scope. See STATUS for implementation and exact-SHA evidence.

C30 approved scope: [detailed plan](../docs/roadmap/C30_OPERATION_SCOPED_PERSISTENCE.md). A03 duplicate protection remains within approved identity scopes; A127's physical Store-wide writer and automatic Store-owner attach are superseded by A180–A184/A188, not its other guarantees. Prior results remain historical at their recorded SHAs. C30 focused regression: `operation-store.test.js`, `host-acp.test.js`, `c23-configuration-state.test.js`, `local-control.test.js`, `runtime.test.js`, existing PTY, diagnostics/retention/context suites and `c20-scale-probe.mjs`. Final exact-SHA evidence is recorded in STATUS; native N1–N5 remain UNVERIFIED. Earlier criteria retain their existing unsuperseded scope.

**C16R (reuses A124; no new IDs):** `tests/integration/c16-controller-reliability.test.js` adds **six** Node24 integration scenarios: reserved unsent Worker restart with reused attempt ID and retained budget; dispatched unknown-effect Worker without lookup (no replay); dispatched unknown-effect Worker with permitted negotiated lookup (same attempt settled); parser `non_object` and `depth` through actual `parseDecisionText()`, Application rejection, durable snapshot, lost-ACK/restart correction and valid Decision; provider invocation failure without a declared Decision does not count. They exercise model-accepted Action provenance via reducer-valid journal and actual local StateStore close/reopen; no physical external Worker continuation is asserted. Existing C16 5/10, crash-gap, counter reset, A→B and concurrent Worker regressions retained. Initial [CI #44628672064](https://github.com/apathoid/role-orchestrator/actions/runs/44628672064) failed two overstrict test assertions about original provider evidence; no production defect. Corrected [full CI #44629076306](https://github.com/apathoid/role-orchestrator/actions/runs/44629076306) passed on `d930af08`. No production code/Decision v1 change, final docs SHA requires its own CI; A125 remains native UNVERIFIED.

## C17 — Controller context efficiency and reliability

Extend existing A05/A06/A21/A24/A123–A125, A95 and compact CLI lifecycle/PTY coverage; no new mandatory strategy, provider capability or transport contract. Exact final-SHA engineering status belongs to [STATUS](../docs/roadmap/STATUS.md).

| Coverage | Evidence and verification boundary |
|---|---|
| A05/A123/A124: faithful Controller text sections, literal constraints/history, same Decision parser and decoder, byte-exact Worker prompt | `tests/integration/controller-contract.test.js`, `scripts/c17-prompt-comparison.mjs` (actual approved baseline, deterministic RED old section marker/GREEN new projection, bytes and literal copy counts); existing C16/C16R parser/admission/restart paths |
| A05/A06/A21/A24/A124: proven correlation, bounded recovery and older snapshots | `tests/integration/c17-decision-recovery.test.js`, C16/C16R and context/continuity/restart regressions; no forced retrieval/replay |
| A125: passive observation and explicit capture | `tests/integration/c17-prompt-diagnostics.test.js`, existing ACP/Codex contract and transport regressions; real provider metrics and comparative effectiveness UNVERIFIED |
| A95 and existing CLI UX: arbitrary native optional text, required/omitted/empty, exact broker payload, stale/cancel protections | Integration native form and actual Linux SDK PTY fixtures; native questions/GUI UNVERIFIED |
| Compact terminal outcome | `tests/integration/c17-cli-summary.test.js`, actual Linux PTY/attached transport and existing CLI presentation tests; preserve authoritative summary, progress, non-equivalent late events and machine output |
| A125 native | [C17.4 operator procedure](../docs/roadmap/NATIVE_ACCEPTANCE.md), A/B/C/D fixed conditions, at least three independent runs; UNVERIFIED until authorized real evidence |

### C17R corrective coverage

Reuses A05/A06/A21/A24/A123–A125 and existing CLI/ACP interaction/presentation entries. `c17-decision-recovery.test.js`: actual parser/decoder/admission, mismatch/unattested and wrong pointers, large/omitted recovery, requested refs/page, chronology/cross-attempt/late cancellation. `c16-controller-reliability.test.js`: existing production StateStore restart/crash-gap/independent Worker fixtures now validate persisted result reference, scoped fetch, turn reset and chronology. `c17-prompt-diagnostics.test.js`, configuration/redaction/diagnostic-sink, host CLI/ACP: UTF-8/serialized capture bounds, real production sink modes and delivery separation. `c17-cli-summary.test.js` + existing real Linux PTY tests: compact gap/late/cancel/wait/partial/unresolved and original machine output. `scripts/c17r-preparation-benchmark.mjs`: exact baseline/C17/C17R preparation, deterministic provider boundary, counted StateStore writes/model calls and available time/byte metrics. Exact CI result in STATUS. Real model `changed` and smoke A/B/C/D comparisons remain UNVERIFIED.

## C18 — Controller Intent & Deferred Decision Admission (synthetic regression; native UNVERIFIED)

| Scenario | Engineering coverage | Status |
| --- | --- | --- |
| Full model-owned Decision v1 fields, trust binding, null/unknown fields, Unicode and large result | `tests/core/controller-intent.test.js` through production `decodeDecision` | Implemented; exact-SHA CI required |
| Same-turn corrections, explicit concurrent replacement last-wins, unrelated conflict, invalid replacement, finality and cancellation | `tests/integration/c18-controller-proposals.test.js` against production proposal registry / HTTP MCP bridge | Implemented; exact-SHA CI required |
| Correct completed intent admission, missing result and final invalid correction | `tests/integration/c18-orchestrator.test.js` with real Operation lifecycle | Implemented; exact-SHA CI required |
| Actual ACP SDK subprocess: text fallback, HTTP MCP submission/correction and continuing native activity | `tests/contracts/acp-provider.test.js`, `tests/fixtures/acp-contract-agent.js` | Implemented; exact-SHA CI required |
| Cross-process crash-gap, unknown effect, release-package checks, Node 24/Nix and real model autonomy/quality | Historical C16/C17R regressions, required C18.8 native operator comparison | Additional review / native UNVERIFIED |

No fixture-generated MCP call is evidence that a real model chose the right work, discovered a native skill, or preserved quality/latency. Only exact commit + full CI after the final edits may be marked ENGINEERING PASS.

## C18R — Corrective capture/finality, observed replacements, tool namespace and durable recovery

| Review scenario | Executable evidence | Engineering status |
| --- | --- | --- |
| R1.1–R1.6 valid MCP proposal then >1 MiB ACP tool updates; missing/refusal/cancel/text failure with truthful truncation | `tests/contracts/acp-provider.test.js`, actual SDK fixture `acp-contract-agent.js` | RED #45016896522; GREEN exact-SHA CI required |
| R2.1–R2.8 duplicate request ID, known explicit replacement, correction, unknown/foreign ref, malformed message and continuation | `tests/integration/c18-controller-proposals.test.js` with live HTTP MCP; registry unit tests | Exact-SHA CI required |
| R3.1–R3.5 alias resolves `submit_decision` collision while preserving the original external ToolPort | `tests/integration/c18-controller-proposals.test.js` | Exact-SHA CI required |
| R4.1–R4.8 stable Controller receipt id/content/attempt identity; durable outcome and responded ACK gaps; accepted Worker crash-gap and historical C16 unknown effect | `tests/integration/c18-orchestrator.test.js`, Core reducer/snapshot, existing C16R persisted tests | Exact-SHA CI required |
| R5.1–R5.18 registration barrier, independent control/ordinary budgets, near 2 MiB UTF-8, oversize 413, abort/late/cross-invocation, no Worker control capability | C18R HTTP registry tests, `tests/contracts/acp-provider.test.js`, ACP SDK/Operation path | Exact-SHA CI required |
| Real LLM native tool/skill/subagent autonomy and comparative quality | `docs/roadmap/NATIVE_ACCEPTANCE.md` operator protocol | **NATIVE UNVERIFIED** |

Final engineering PASS is contingent on full mandatory CI on the **last** committed SHA, not previous green commits. Native ACP fixture and PTY are not real-model acceptance.


**C18R engineering verification:** [CI #45017738925](https://github.com/apathoid/role-orchestrator/actions/runs/45017738925) SUCCESS on `fab92fd037a0169e9e12ac6706801c3c6d4d1666` (29 foundation, 77 core, 526 applicable integration, 15 Linux PTY, complete required Nix/release; no failed required step). Newer SHA requires separate exact-SHA CI. Real native/provider correctness remains **UNVERIFIED**.

## C18N — Live evidence, advisory correction and minimal MCP (ENGINEERING CI PASS on 42293b6; native UNVERIFIED)

| Checkpoint | Test / observable acceptance evidence | Engineering evidence / residual |
| --- | --- | --- |
| C18N.0 | Baseline branch `45cc5219`; historical 64-call cap and retained all-call Map statically confirmed in `mcp-bridge.js`; earlier operator OpenCode failure documented in C18N plan | Static baseline SUPPORTED; no separate executable RED baseline CI claimed |
| C18N.1 | `tests/integration/c18n-live-evidence.test.js`: canonical provider-ref hash identity, source/provider provenance and later journal evidence; ACP SDK scenario `c18n-live` | CI PASS 42293b6 |
| C18N.2 | Bounded append-only cursor, current-attempt fetch/offset, empty/capture-gap/closed/foreign ref, collision-safe namespace; independent historical cursor | CI PASS 42293b6 |
| C18N.3 | General Controller evidence contract with optional discovery/retrieval; no action/file-specific source heuristics; legacy adapters remain | Source inspection; synthetic CI PASS 42293b6 |
| C18N.4 | Registered proposal with `preflight` warning; fresh reference-index copies; unchecked fallback; no preflight-as-admission | HTTP/ACP SDK automated verification required |
| C18N.5 | Same-turn correction, unrelated conflict, explicit known-lineage last-wins, cross-invocation `replaces` unchanged | C18/C18R and new SDK regressions: CI PASS 42293b6 |
| C18N.6 | `mcp-bridge-limits.test.js`: 300+ ordinary calls, in-flight duplicate/conflict, post-completion replay permissible, 4-slot concurrency, continued cancellation/late effect receipts | CI PASS 42293b6 |
| C18N.7 | Actual ACP SDK native tool provenance and exact Unicode+Markdown `Assessment.answer` through MCP/Intent/Decision/journal | CI PASS 42293b6; real LLM UNVERIFIED |
| C18N.8 | Full integration/ACP SDK/PTY/restart/security/cancellation suites and `scripts/c18n-mcp-memory-probe.mjs` GC heap snapshots after 250/500/750/1000 calls | CI PASS 42293b6 |
| C18N.9 | Model-led direct/legacy/C18N real workspace trials, independent provider, permissions/skills/subagents, latency/quality and source correctness | **UNVERIFIED** (no authenticated real model or native client) |
| C18N.10 | Node 24, checkJs, npm suites, Nix flake/install/systemPackages, release artifact, precise workflow SHA and final docs | CI PASS 42293b6 |

**Interpretation:** Automated tests confirm transport/reference and lifecycle contracts only; they do not establish model-selected evidence relevance, native skill discovery or run quality. Ordinary completed request IDs are intentionally not transport exactly-once; this does not weaken `submit_decision` and durable RO guarantees. Earlier failed C18N intermediate runs are not PASS.


**C18N exact-SHA engineering result:** [CI #45260312459](https://github.com/apathoid/role-orchestrator/actions/runs/45260312459) SUCCESS at `42293b6dc6ff7168888a83f07d31cef433f3178d`: 29 foundation, 78 core, 534 integration, 15 PTY, whole root test suite, ACP SDK/contract, Nix flake/install/evaluation, release/package; the 1000-call synthetic heap-growth probe passed (+4,143,856 bytes after GC). **Real-model native acceptance remains UNVERIFIED**. No claim of exactly-once ordinary replay.


## C18N-R — Corrective review production path, performance and native distinction

| Finding | RED evidence at 1a53134d | GREEN regression | Engineering |
| --- | --- | --- | --- |
| R1 actual External ToolPort stops at call 33 | [RED CI #45266076178](https://github.com/apathoid/role-orchestrator/actions/runs/45266076178) call 33 `budget` | `c18nr-corrective.test.js` real compiled registered tool, 120 calls, permissions, receipt effects; old cancellation/late/large-result cases remain | [CI #45268444761](https://github.com/apathoid/role-orchestrator/actions/runs/45268444761) PASS at 0687a40; documentation SHA rerun pending |
| R2 unbounded repeated preflight scan | Same RED run: 15k items scanned per correction; ~246 ms / 12 corrections on runner | indexed-record Proxy count, historical findings/output refs, alias conflicts, late additions; `scripts/c18nr-correction-probe.mjs` baseline vs indexed: 20k refs 3.003 vs 0.008 ms/correction, first indexing 4.084 ms | [CI #45268444761](https://github.com/apathoid/role-orchestrator/actions/runs/45268444761) SUCCESS at `0687a40`, including final extra cases |
| R3 real registration bans `context_list` | Same RED run, compiler returns undefined | five actual `compileExternalTool` registrations, distinct built-in aliases, real ToolPort dispatch and prompt names | CI #45268444761 PASS at 0687a40 |
| R4 exhausted live cursor absent | Same RED run, undefined resume cursor | empty, late append, full/exhausted page, same-cursor and closed scope | CI #45268444761 PASS at 0687a40 |
| R5 one oversized metadata item blocks traversal | Same RED run, `unavailable:budget` page | large Unicode sourceId, consecutive oversized records, explicit positional gap, later normal records, raw byte fetch and envelope limit | CI #45268444761 PASS at 0687a40 |

**Unchanged regression contracts:** C18/C18R strong `submit_decision` request identity/last-wins/native finality, authoritative durable admission/restart, ordinary active request-ID dedup versus intentionally weak late replay, continued direct answer and optional discovery, native skills/terminal/subagents/permissions. Actual native LLM/provider comparison: **UNVERIFIED**.

**C18N-R final code verification:** [CI #45268444761](https://github.com/apathoid/role-orchestrator/actions/runs/45268444761) SUCCESS on `0687a40a8cf2d2886ab1f722aa8e91663e9e43eb` (36/36 steps; 29 foundation, 78 core, 543 integration, 15 PTY; full root npm/ACP SDK, Nix package/release); exact current documentation-only HEAD still requires its own successful CI. Native OpenCode/Ornith/Zed tests UNVERIFIED.


## C19 — Model-facing evidence and answer clarity (ENGINEERING PASS; native UNVERIFIED)

| Checkpoint | Regression | Engineering |
| --- | --- | --- |
| C19.3 (partial), C19.4 | `tests/integration/controller-contract.test.js`: shared answer guidance exactly once in Decision, text Intent and MCP Intent; capture completeness distinct from tool success; unchanged Unicode/Markdown answer parsing | [CI #45471947421](https://github.com/apathoid/role-orchestrator/actions/runs/45471947421) at 7ba7bffc: integration and root npm PASS; full workflow FAIL at historical C17 static contract equality. Historical failure, superseded by verified C19-R checkpoint below. |

| C19.1–C19.2 | `c18n-live-evidence.test.js` optional current-event native metadata, invalid/oversized fields, canonical ref and first snapshot, historical list/fetch and live pagination; `acp-provider.test.js` actual SDK start/completion/status-less event and final admission | PASS on C19-R exact checkpoint below; includes local-store reopen, Codex command metadata, 120-record directory byte/cost comparison. |


### C19-R — Corrective review

| Check | Evidence |
| --- | --- |
| R1 Local State Store reopen | [CI #45473023553](https://github.com/apathoid/role-orchestrator/actions/runs/45473023553) FAIL at 9fc48206: `STATE_STORE_IN_USE`; explicit fixture-owned close before reopen, full durable metadata/body/provenance assertions retained. |
| R2 optional metadata boundary | `c18n-live-evidence.test.js`: complete snapshot vs temporary omission overhead, absent/full/whole/partial/marker-only/exact bounds, prior markers, escaped/Unicode, pagination and raw fetch. `context-chunks.test.js`: raw chunk capacity unchanged at saturated budget. |
| R3 positional identity | `context-chunks.test.js`: both canonical and positional fetch with large optional native metadata, exact/large budget, genuine long-ref fallback, original bytes. |
| Full engineering | [CI #45481524744](https://github.com/apathoid/role-orchestrator/actions/runs/45481524744) SUCCESS at `876a33c7e57c4fb2e0970905396149b28827eb0c`, 36/36 steps, 553/553 integration; RED #45481171483 reproduced all three defects. Native UNVERIFIED. |


### C20 (ENGINEERING PASS; native UNVERIFIED)

`c20-resource-lifetime.test.js`: default/null/finite authority precedence, 45 actual Controller invocations, snapshot roundtrip, no execution timer and cancellation; finite budget counterpart. `interactions.test.js`: inherited deadline only, indefinite user response and cancellation. `resume.test.js`: no recovery deadline, independent allowed work and cancellation. `acp-provider.test.js`: real SDK silent initialize/session.new with no deadline, owner cancellation and deadline attribution. [CI #45484371885](https://github.com/apathoid/role-orchestrator/actions/runs/45484371885) SUCCESS at `e092712f5400bee20ea5ab4bb6ef0fac619a9c1d`, 37/37 steps, 561 integration/84 contracts/15 PTY; 45/90/120-invocation scale probe PASS. Native UNVERIFIED.

### C20-R (ENGINEERING PASS; native UNVERIFIED)

RED [#45487892013](https://github.com/apathoid/role-orchestrator/actions/runs/45487892013) (79/84 contracts): exact result/provenance missing in five new expectations. Actual SDK tests in `acp-provider.test.js`: all four paths after overflow, message ID transition/same ID, anonymous first-call/duplicate/status/Worker, oversized result/identity exhaustion, Unicode, refusal/cancel/deadline/disconnect. `c20r-acp-capture-probe.mjs`: actual SDK 1/4/16 MiB tool events; exact result and independent bounds. Exact GREEN below; native acceptance UNVERIFIED.

C20-R intermediate CI #45488246167: 94/96 contracts; all four delivery paths and 12 new identity/failure tests pass. Update old oversize diagnostic reference and missing MCP declaration evidence expectation without changing failure/admission assertions. Added Controller retrieval and real StateStore reopen for an actual ACP Worker and exact rejected native result correlation/correction.

**Final engineering PASS:** [`c86d3e5e47bffc7bb7eb4ff42763865b360faae5`](https://github.com/apathoid/role-orchestrator/commit/c86d3e5e47bffc7bb7eb4ff42763865b360faae5) / [CI #45488863848](https://github.com/apathoid/role-orchestrator/actions/runs/45488863848), 38/38 steps; 98/98 contracts, 561/561 integration, 15/15 PTY, root npm, checkJs, benchmarks and Nix/release. All four delivery paths and actual Worker retrieval/reopen, rejected-result correlation/correction, native identity/finality, capture/Unicode and cancellation regressions PASS; 1/4/16 MiB actual SDK traffic and exact 500000 bytes/50000 chunks probe PASS. Native N1–N8 UNVERIFIED; see [procedure](../docs/roadmap/NATIVE_ACCEPTANCE.md#c19c20-r--native-acceptance-procedure-n1n8) and [STATUS](../docs/roadmap/STATUS.md).

### C21 — Model-facing Information Clarity (engineering CI PASS at 2ed30f83; real native UNVERIFIED)

Checkpoint C `2ed30f83fddaf6d34ab562c4774bc4704277cd92` / [CI #45661813661](https://github.com/apathoid/role-orchestrator/actions/runs/45661813661) SUCCESS: all 39 steps, root 699/699, Integration 564/564, Provider contracts 98/98, Linux PTY 15/15 and deterministic A/B/C comparison passed. The following engineering scenarios were covered by passing fixtures and suites; actual native acceptance and standalone exhaustive C21-specific empty/reused ID and late inherited-metadata permutations are not established. Existing invocation-scope/late/C20-R regressions passed.
C21.6–.8: existing Controller contract and retrieval guidance regressions preserve role/authority/transport and optional retrieval while removing default history strategy; `scripts/c21-model-facing-comparison.mjs` runs actual historical A/B and current renderers and MCP endpoints with identical deterministic fixture, asserting context, schema, pagination and answer fidelity; CI measurements recorded in [STATUS](../docs/roadmap/STATUS.md), not native acceptance.

C21.2 candidate extends existing C19/A05/A06/A21/A24 and C18N SDK fixtures: same-call inherited title/kind attribution, distinct current status, changed/parallel/unknown call identity and duplicate original event; immutable optional metadata validation and round-trip, paired omission across byte boundaries, canonical ref/raw payload preservation. `tests/fixtures/acp-contract-agent.js`, `tests/contracts/acp-provider.test.js`, `tests/integration/c18n-live-evidence.test.js`. Engineering execution verified; real native and additional permutations remain UNVERIFIED; exact results in [STATUS](../docs/roadmap/STATUS.md). No new mandatory retrieval or native strategy.

C21.3–.5 candidate: live MCP tool schemas unchanged; captured-value indicator (when budget permits), captured/absent body and resume, explicit ACP clear, canonical scope vs truth, and MCP-only end-of-turn guidance tested in existing suites. Existing actual ACP post-proposal/replacement/failure/cancel and text/legacy paths remain mandatory. Full engineering verification on C passed.

C21 corrected candidate extends local-store commit/reopen and historical duplicate/conflict fixture with inheritedFields; actual CLI renderer uses negotiated aliases and no-MCP Worker has no Controller-only continuation; production child Worker and scoped bridge tests cover these. Exact corrected-C CI passed.

### C21-R — Model-facing Clarity & Comparison Refinement (engineering PASS at dbcc6d88; real native UNVERIFIED)

R1: existing retrieval/Controller/actual MCP tests verify optional discovery, self-contained cursor/chunk and attribution descriptions, negotiated aliases, role-specific availability, proposal/replacement and exact answer. Worker MCP retains material missing-evidence guidance because Controller instructions are not delivered to Workers. R2: existing `scripts/c21-model-facing-comparison.mjs` retains 17-record prompt and pagination fixture, adds pinned A/B/C/current D actual ACP SDK subprocess, Orchestrator and MCP directory/fetch comparison with a single common native event sequence. Assert source attribution, current status, inheritedFields, same canonical ref and original payload, committed observation and exact answer; existing C21 paired-omission regressions remain mandatory. R3/R4: baseline and historical status corrected; [CI #45667902352](https://github.com/apathoid/role-orchestrator/actions/runs/45667902352) SUCCESS on `dbcc6d881074ceee8a8cd123f69962b0f92e4d45`, root 699/699, Provider contracts 98/98, Integration 564/564, PTY 15/15; actual sparse-event comparison and existing paired-omission regression passed. Exact checkpoint metrics in [STATUS](../docs/roadmap/STATUS.md). No runtime changes, actual model utility UNVERIFIED.

### C22 — Model-facing Technical Information Accessibility (engineering PASS at 8ad7f541; real native UNVERIFIED)

Existing C18/C18N/C20/C20-R/C21 rows and tests remain mandatory; no new admission/runtime requirements. F1: `tests/core/controller-intent.test.js` actual field sets, Intent/Decision difference, unknown/nested/enum/defaulted fields; F2/F4: `tests/integration/c18n-live-evidence.test.js` actual paginated MCP tools/list, unchanged inputSchema, all four invalid-input paths and no retrieval, bounded Unicode; `context-chunks.test.js` preserves unavailable cause plus existing decoder diagnostic. F3: `c18-controller-proposals.test.js` actual registered/unregistered refs and subsequent correction, bounded wire fallback with large RPC ID and preserved lineage, and large external tool page with unchanged external definition/availability; existing C18 barrier/replacement/conflict/correlation/cancel tests. F5/bounds: `c18-orchestrator.test.js` actual rendered correction across delivery variants, missing/conflict/invalid distinction, snapshot roundtrip and same repeated-error threshold under changing/oversize optional details. Existing recovery, provider and native SDK tests remain required. `scripts/c21-model-facing-comparison.mjs` adds pinned C22A/current comparison of primary invalid-input/receipt causes, selected proposal, decoder/materialization, correction/lifecycle/outcome/exact answer and presentation byte counts, retaining previous C21 comparisons. Engineering PASS on `8ad7f5415de3be64286a41aa90d2a30634c78d4d`, [CI #45706899430](https://github.com/apathoid/role-orchestrator/actions/runs/45706899430) SUCCESS (39/39 steps; foundation/package 4/4, core 30/30, provider contracts 98/98, integration 570/570, acceptance 4/4, root 706/706, actual Linux PTY 15/15; all resource probes, historical comparisons, Nix and release checks). Documentation closure changes no runtime/test files; exact closure HEAD CI must be checked separately. See [STATUS](../docs/roadmap/STATUS.md) for exact run evidence and comparison measurements. Fixture coverage is not real-client compatibility or model utility.

### C22-R — Retrieval Argument Diagnostic Refinement (engineering PASS at 8061e88e; native UNVERIFIED)

P2.1 only. `core/controller-intent.test.js`: same accepted/normalized Intent and legacy Decision reference, range and cursor forms (including legacy nonzero numbers), exact nested error causes/allowedFields, root alternative hints. `integration/history-directory.test.js`: actual historical MCP list/fetch alternative diagnostics, no port call on invalid input, unchanged valid string/positional retrieval, omitted/0/positional cursor and legacy invalid_cursor. `c18n-live-evidence.test.js`: existing actual F2/F4 wire and schema tests retain exact primary cause. `c18-controller-proposals.test.js`: bounded control wire hint omission and same registered lineage/replacement. `c18-orchestrator.test.js`: mixed legacy and enriched error identity, threshold, correction delivery, bounded omission and snapshot roundtrip. Existing C21/C22 comparator retains normalized values and primary errors for additional context shapes. Engineering PASS on `8061e88e0b6f40f05e41f43924e735f0d9b78908` / [CI #45747522796](https://github.com/apathoid/role-orchestrator/actions/runs/45747522796) SUCCESS (39/39 steps; foundation/package 4/4, core 31/31, provider contracts 98/98, integration 573/573, acceptance 4/4, root 710/710, actual Linux PTY 15/15; all historical comparisons, resource probes, Nix and release checks). Real native and model utility UNVERIFIED; P3.1/P3.2 unchanged. See STATUS for verification provenance.

### C22-R2 — Technical Interface Reliability & Diagnostic Accuracy (engineering PASS at 6bbdbcb6; native UNVERIFIED)

C22-R2 review baseline c5d4d333, CI #45747991614 SUCCESS. F1 actual Node24 HTTP RED #45750281616 (573/574; previous proposal resurrected); `c18-controller-proposals.test.js` verifies parsed replacement loss, separate serialization_failed transport outcome, unaffected unrelated/ordinary/malformed inputs, same-ID equivalence/correction, cancellation and ordered registry finality, optional selectedProposalRef and wire bound. `c18nr-corrective.test.js`: accurate shared validation issues, duplicates, attachment evidence remains invalid, old alias/late checks retained. `c18-orchestrator.test.js`: actual MCP advisory receipt -> corrected selection -> Worker handoff with attachment/observation/finding and existing alias/collision behavior; duplicate requirement warning is advisory and final admission still rejects. `context-chunks.test.js`: actual current/shared fetch authorization/positional scope and full/short tool descriptions, unchanged external definition at old envelope boundary. Engineering PASS on `6bbdbcb61cf283b65d6637ea9bd56096ee1e475e` / [CI #45750885864](https://github.com/apathoid/role-orchestrator/actions/runs/45750885864) SUCCESS (39/39 steps; foundation/package 4/4, core 31/31, provider contracts 98/98, integration 581/581, acceptance 4/4, root 718/718, actual Linux PTY 15/15; historical comparisons, resource probes, Nix, installation and release checks). Real native compatibility/model utility UNVERIFIED; see STATUS for exact RED/GREEN provenance and bounds.

### C22-R2 review follow-up — mixed conflict and transport failure (engineering PASS at acb93c62)

`c18-controller-proposals.test.js`: actual MCP HTTP RED on v24.21.0 for A selected / B registered conflict / observed replacement A failing fingerprint or same-ID correlation (581/583, #45752207531). Four focused cases cover both causes, queued finality, unrelated/unknown/no replacement, valid corrections of known lineages after invalidation, genuine subsequent conflict, cancellation and fatal budget precedence. No new lifecycle or provider mapping. Engineering PASS on `acb93c62e4e792459576ec3f491e979106af907f` / [CI #45752408795](https://github.com/apathoid/role-orchestrator/actions/runs/45752408795) SUCCESS (39/39 steps; root 722/722, integration 585/585, Linux PTY 15/15; all four new regressions, historical comparisons, resource probes, Nix and release checks). Native compatibility/model utility UNVERIFIED.


### C23 — Configuration-scoped State & Concurrent Runtime Support (engineering PASS at d45fcfa2; native UNVERIFIED)

A126–A131: detailed scenarios and scope in [C23 plan](../docs/roadmap/C23_CONFIGURATION_SCOPED_STATE.md). Existing storage, local control, diagnostic export, cancellation/recovery, provider and presentation regressions remain mandatory. Initial four RED/GREEN scenarios observed on production SHA b9f8fa54. Expanded multi-process, SDK and API tests in c23-configuration-state.test.js, host-acp.test.js, runtime.test.js. Expanded engineering verification: `d45fcfa2d188f0df2d08f59fc1bf0adaed309e3d` / [CI #46021141243](https://github.com/apathoid/role-orchestrator/actions/runs/46021141243) SUCCESS on Node 24.21.0: 596/596 integration (all 11 C23 tests), 733/733 root, 15/15 Linux PTY, zero skipped/failed; specification/checkJs/import boundaries, historical comparators/resource probes, locked Nix build/package/install, NixOS evaluation and release checks PASS. Actual overlapping RO subprocesses, actual ACP SDK transport and same-process API tested with deterministic provider fixtures. Native real providers/clients and NixOS runtime remain UNVERIFIED. This evidence-only follow-up has its own CI; engineering evidence refers to the exact tested SHA. Exact evidence belongs in STATUS.

### C24 — Unified User Configuration & Native Input Capabilities (engineering CI PASS at dc00645e; native UNVERIFIED)

A132–A142: [подробный план](../docs/roadmap/C24_UNIFIED_USER_CONFIGURATION.md). Existing A01–A131 retained. Implementation and RED/GREEN evidence in STATUS. Engineering CI passed; real native comparison and independent review UNVERIFIED. D27 provider-first is a development invariant, not a new runtime gate.

Exact engineering implementation HEAD `dc00645e26019738403b16820319383a25324931` / [CI #46158946982](https://github.com/apathoid/role-orchestrator/actions/runs/46158946982) SUCCESS (Node v24.21.0). Root 750/750: foundation 4, core 31, provider contracts 98, integration 613, acceptance 4; actual Linux PTY 15/15. Specification/checkJs/import boundaries, npm locked installation/package/removal, historical comparisons, C24 actual SDK text-only comparison, Nix flake/build/install/package/import, NixOS evaluation, release archive/checksum and lock immutability PASS. C24 probe against baseline a8888fda: 3 runs each, one provider prompt, initialize/session-new/session-prompt only; serialized native prompt array 14435 → 14579 bytes (+144 bytes, approximately 1%, reflecting new input capability facts), elapsed medians 487 → 513 ms (process fixture, not native model latency). Mixed-wire fixture: 900 KiB decoded image, >1 MiB encoded wire, A/B follow-up, selected Worker, reload, no base64 journal copies; dedicated full-process multimedia memory and direct real native performance comparison UNVERIFIED. Real Zed, actual external provider settings IDs and model behavior UNVERIFIED; no native acceptance inferred. Independent review pending; no merge to master.

Observed rows list automated evidence, not exhaustive proof of every scenario in the plan. Native-specific portions and independent review remain open.

### C24-R2 corrective coverage for existing A132–A142

Use existing acceptance IDs only. T01–T18 are targeted regression scenarios, not additional acceptance IDs. Initial literal duplication, explicit workMap pagination/current skill, Worker accepted approval mapping across recovery, current CLI result, legacy text boundary, delivered native reference attribution, reserved Controller context selection, negotiated capability parity, durable CLI skill redelivery, legacy recovery settings, addressed content refusal, unassociated native replay and typed metadata conflicts are covered by the corrective scope. See `tests/integration/c24-r2-corrective.test.js`, host ACP/CLI/history and runtime fixtures. Candidate test additions are not evidence of PASS until exact-SHA CI completes. Actual Zed/external native agents, direct real-model quality/performance and multimedia peak RSS remain UNVERIFIED.

### C24-R3 corrective coverage for existing A132–A142

T19/T20 literal current text and bounded historical previews; T21 two independently accepted large turns; T22/T23 actual historical selection with partial native text and outgoing payload above the former estimated frame gate; T24 URI round-trip and typed ownership; T25 durable pre-dispatch recovery of a Decision containing reasoning and contextRequest; T26 CLI redelivery after trusted defaults/skill changes; T27 accepted payload redelivery after reduced input ceiling; T28 per-ref native omission causes; T29 approval admission/route snapshot consistency. These are regression scenarios, not new acceptance IDs. See exact-SHA engineering CI; real native agents/client and multimedia peak RSS remain UNVERIFIED.

### C24 final local corrections (existing A132–A142)

T30/T31 real Controller continuation with requested byte range, excerpt, unavailable budget, full record and invalid offset retains complete literal text once and distinct range result/error. T32 actual external ACP subprocess: accepted initial/follow-up redelivery after reducing decoded input limit, identity conflict, new oversized rejection and independent valid new turn. T33/T34 settings inspection, ACP selector and explicit project runtime startup with known unavailable profile; unknown IDs and unauthorized selection still rejected. T35 ordered text with JSON escaping beyond former configured receive estimate. T36 canonical UTF-16 range basis, newline fallback, ContextPort canonical text/byte retrieval. These are regression scenarios, not new acceptance IDs. See STATUS for exact-SHA engineering results; native client/agent and peak RSS remain UNVERIFIED.

T37/T38 actual ACP Worker with two selected same-MIME images in reversed contextRefs order, third unselected image, ordinary and one-byte handoff budgets: exact ref/index mapping and payload hashes, no extra native input. T39 actual provider prompt on explicit Controller retrieval of an attachment accepted at exactly the decoded limit, no metadata. T40 shared accounting for absent/empty/null/explicit metadata, exact and one-byte-smaller limits, mixed text ranges and URI. Existing A132–A142 only; no new acceptance IDs.


### C25-R2 review correction coverage (existing A112, A143–A147)

PT01–10: actual CLI interaction, arbitrary nested fields/arrays/own property names, long Unicode and control-safe explicit pages, wide initial preview without enumeration, legacy strings/unchanged replies. OJ01–10: actual SDK direct/historical/current comparator, deep object/array/mixed, iterative ownership/fingerprint and normal wire containers, mutation isolation/conflict/redelivery/invalid JSON, attached CLI wire and resource probes. CP01–02: actual external ACP outgoing sparse permission after omitted update; CP03 real GUI merge UNVERIFIED (see NATIVE_ACCEPTANCE). P3.2 docs only. Exact implementation SHA `d918e8dfd23c1c94acc23469764f1cd08420b0f7` / [CI #46266997452](https://github.com/apathoid/role-orchestrator/actions/runs/46266997452) SUCCESS (41/41, root 836/836, Linux PTY 15/15), all C25-R and applicable C20-R/C24 regressions passed. See STATUS for measured RED/GREEN and resource scope. No new acceptance IDs. Evidence-only closure has separate CI.

### C25-R review correction coverage (existing A143–A147)

Additional actual SDK tests: omitted/superseded permission metadata and own-field precedence (PR01–08); direct/native/relay structured wire comparison and actual external host (PR09–10); pending/settled identity, conflict, cancellation and legacy details (PR11–13); actual failed group signal, trusted result, pending slot, late detachment and surviving descendant (CL01–05); upper-range frame and permission retention/pending resource probes. Checkpoint [CI #46255719492](https://github.com/apathoid/role-orchestrator/actions/runs/46255719492) SUCCESS; final exact implementation-and-tests SHA `690e2d6ab0521b5c6a6328dea9e9b322d94371c9` / [CI #46256817626](https://github.com/apathoid/role-orchestrator/actions/runs/46256817626) SUCCESS (41/41, root 830/830, actual Linux PTY 15/15). Includes structured bounded CLI preview and all preceding regression checks. See STATUS for measured resource deltas and limits; evidence-only closure has separate CI. No new acceptance IDs or actual native model/client claim.

### C25 engineering evidence / C26 planned acceptance

A143–A147: [C25 detailed plan](../docs/roadmap/C25_NATIVE_TRANSPORT_RELIABILITY.md). Engineering evidence at `a0b5cac96c72648697d40c55e05da8ef856a0b99` / [CI #46248938190](https://github.com/apathoid/role-orchestrator/actions/runs/46248938190) SUCCESS (41/41 steps, root 819/819, actual Linux PTY 15/15). Actual SDK and CLI subprocess fixtures are not real model/native client acceptance; direct-native comparisons and independent review UNVERIFIED. See STATUS for RED/GREEN, resource measurements and limitations. A148–A154: [C26 detailed plan](../docs/roadmap/C26_MODEL_FACING_EVIDENCE_ACCESSIBILITY.md). Exact implementation `25214f4d9dc930904555d68ddcc626c058943588` / [CI #46278634434 attempt 2](https://github.com/apathoid/role-orchestrator/actions/runs/46278634434/attempts/2) SUCCESS (41/41; Node 24.21.0; root 846/846 = foundation 4, core 31, contracts 125, integration 682, acceptance 4; actual Linux PTY 15/15; zero failures/skips in applicable suites; all spec/checkJs/import, probes, historical comparators, locked Nix flake/build/install/package/NixOS/release and lock immutability). See [STATUS](../docs/roadmap/STATUS.md) for RED/GREEN, identity audit, measured resources, wire bounds and native limitations. C26-R review corrections: `ad014c87a5f51f6638b67fd41f29826d48a902bf` / [CI #46285447258](https://github.com/apathoid/role-orchestrator/actions/runs/46285447258) SUCCESS (41/41 steps; Node 24.21.0; root 851/851 = foundation 4, core 31, contracts 125, integration 687, acceptance 4; actual Linux PTY 15/15; zero failures/skips in applicable suites; specifications/checkJs/import, all resource probes and historical comparators, locked Nix build/install/package/NixOS/release and lock immutability). See [STATUS](../docs/roadmap/STATUS.md) for RI/MP RED/GREEN, registered-catalog and test synchronization findings, resource and native limitations. C26-R2 review corrections: `44fca1ba8746310133739ce86f313f8862d30da1` / [CI #46288206941](https://github.com/apathoid/role-orchestrator/actions/runs/46288206941) SUCCESS (41/41 steps; Node 24.21.0; root 857/857 = foundation 4, core 31, contracts 125, integration 693, acceptance 4; actual Linux PTY 15/15; zero failures in applicable suites; specifications/checkJs/import, all resource probes and historical comparators, locked Nix flake/build/install/package/NixOS/release and lock immutability). See [STATUS](../docs/roadmap/STATUS.md) for LB/HM/ER RED/GREEN, ContextPort/registered external tool regressions, measured resources and native limits. C26 final boundary correction: `004e73069545355d60a5c1441dbaaf0cfecc0952` / [CI #46291760118](https://github.com/apathoid/role-orchestrator/actions/runs/46291760118) SUCCESS (41/41 steps; Node 24.21.0; root 867/867 = foundation 4, core 31, contracts 125, integration 703, acceptance 4; actual Linux PTY 15/15; zero failures in applicable suites; specification/checkJs/import, all resource probes and historical comparisons, locked Nix flake/build/install/package/NixOS/release and lock immutability). See [STATUS](../docs/roadmap/STATUS.md) for OC/HV RED/GREEN, first probe failure, deep accepted history and resource comparison. C26-R2 independent review approved; final acceptance and native model evaluation pending. No new requirement IDs or mandatory native model behavior. Existing A01–A142 retained.


### C27 — Model-facing Interface & Context Efficiency (PLANNED; UNVERIFIED)

A155–A164: [reviewed C27 plan](../docs/roadmap/C27_MODEL_FACING_CONTEXT_EFFICIENCY.md). Conditional research A157–A161 may close with documented NO CHANGE after investigation and preservation checks. Existing A01–A154 retained. No new R IDs or runtime requirements on model strategy. Engineering results and native gaps belong in STATUS; no C27 tests executed at planning.


### C28 — Model-owned Knowledge Exchange (implemented; engineering CI PASS; native UNVERIFIED)

A165–A179: [agreed plan](../docs/roadmap/C28_MODEL_OWNED_KNOWLEDGE_EXCHANGE.md). Existing A01–A164 and historical evidence retained. A159 full default WorkMap delivery intentionally superseded by A172 only for C28 standard presentation; all technical relations, explicit workCursor pages and other C27 guarantees retained. A166/A168 and conditional portions of A165/A174 may close with justified NO CHANGE; A169–A173 require actual delivery change. A178 engineering invariants and A179 native comparative quality separately reported. No new R IDs or mandatory model strategy. Actual code checkpoint b93eeadc and CI 46676006215 are recorded in STATUS and C28 §15. Scoped engineering evidence and unverified combined cases are distinguished above. Independent architectural review pending; no blanket native PASS.


C28-R correction: review baseline 5296dc76, code 63b2fe32476ff2d851a69d6c6cc0c5c18efae327, CI 46683317179. Historical C28 evidence §15 remains valid for its own SHA; current evidence and residual combinations in C28 §16 and STATUS. FULL CI PASS. A179 separately UNVERIFIED; repeat independent review pending.


C28-R2: review baseline 2c0fe4fc, code edf54a24091f15bc81eb74aaae1344ef4ec818a5, CI 46690865077. Prior C28/C28-R evidence is historical for its exact SHAs; current findings, measured comparisons and residual cases in C28 §17/STATUS. FULL CI PASS. A179 separately UNVERIFIED; repeat independent review pending.

C28-R3: review baseline f20d102a, code 78ee502bab79052f193f4a39b1dc8b1fe4404e9e, CI 46700827553. R3-P2.1 reproduced and corrected; R3-P3.1 INFORMATIONAL / NO CHANGE to production. Prior R2 architecture approved, final R3 independent review pending. FULL CI PASS. A179 separately UNVERIFIED. See C28 §18 and STATUS.

## C30-R6 — Scoped durable C28 knowledge exchange (engineering verification pending)

Existing acceptance IDs only: A165–A178, A182, A185, A193. Reviewed parent `b8b08c591a050cee41936e3eb6ed3099d27ab058`; new exact-SHA CI UNVERIFIED. See [STATUS](../docs/roadmap/STATUS.md).

| Review assertions | Added or retained evidence |
| --- | --- |
| T01–T08 | C28-R2 LA original and scoped variants: actual late Worker/live Controller, exact report/ref/receivedSequence, budget, canonical/positional/range fetch, reopen, distinct and duplicate reducer receipts, actual addressed ownership and peer reacquisition. |
| T09–T12 | C28-R2 AB original and scoped variants: full 96-receipt workload, exact selected handoff, optional attribution bounds, independent equal-content denial. |
| T13–T17 | C28-R2 SL scoped variants: complete and oversized status, exact explicit retrieval and reopened state, unknown terminal/effect, one continuation dispatch. |
| T18–T20 | LA/AB exact dispatch transcript, retrieval and encoded final state equality across layouts; original LA/AB/SL assertions retained. Existing C30_SCOPE and resource/regression suites unchanged. |
| A182/A185 supporting evidence | Existing C30 Operation ownership, late finding, protected accepted input, retention isolation, scoped/legacy/authorized cross-Operation ranges and external tool receipt tests retained; no redundant artifact mechanism. |

No new acceptance IDs or native PASS: A179/A194 remain separate. Test-only scope; evidence pending actual execution.

## C30-R7 — ACP disconnect lifecycle (verification pending)

Existing IDs A180, A182, A183, A186, A188–A190, A193, A194; no new acceptance IDs.

| Review assertions | Evidence scope |
| --- | --- |
| T01/T02/T03/T04 | New successful-membership held EOF and completed-state preservation, concurrent EOF/SIGTERM, existing idle subprocess exits. Tests-only baseline `055c3a1b557cdd3b5eac33daa6fafdbfc96c9dca`; RED pending. |
| T05–T09 | New background Worker after clarification (completed Worker retained), existing application shutdown, late ownership fences and C28 scoped knowledge regressions; simultaneous foreground Controller plus held Worker not independently isolated. |
| T10–T13 | Existing R5 actual failed membership EOF strengthened to assert association and response event; pending and mutation fault coverage retained; no exhaustive disconnect fault matrix. |
| T14–T17 | New two ACP processes and multiple local sessions with shared Store, peer snapshot/journal/descriptor equality, old ownership released; existing ACP/CLI concurrency and application scoped cancellation checks retained. |
| T18–T22 | New overlapping peer load before EOF, active refusal, exact cancelled redelivery and subsequent prompt; completed history retained, existing native permission fixture checks truthful durable result/cancellation without redispatch. No actual Zed, separate held form not newly isolated. |

Engineering exact-SHA CI pending. A194 N-R7.1–4 UNVERIFIED; actual old Zed connection closure unknown. See STATUS and NATIVE_ACCEPTANCE.

## C30-R8 — Addressed orphan settlement and shutdown evidence

Existing A180, A182–A184, A186, A188–A194. Tests-only RED `5c29c1d7bf7ff9c9f13754aa5716421b474fd8be` [integration](https://github.com/apathoid/role-orchestrator/actions/runs/47654770111/job/146098544887); initial implementation `6603b7a6ac310419c2bb722b3a4d94fb0aa2a8d3` [Regression](https://github.com/apathoid/role-orchestrator/actions/runs/47654973531) passed including actual repeated ACP crash/reload. Engineering checkpoint `5c2cdd63e62de426900576d0d76f845baa312e93`: all five workflows/14 jobs SUCCESS, 1003 root, 820 integration, 15 PTY (links in STATUS). Documentation follow-up exact-SHA CI separate.

| Assertions | Evidence and limits |
| --- | --- |
| T01–T04, T17, T20 | Actual two sequential SIGKILL/reload cycles and independent active ACP peer; same-runtime active and foreign owner guards in scoped Store test. |
| T05–T08, T16 | Authoritative status/generation checks, actual reducer generation increment, same-generation added revision, competing scoped writers. Finished/waiting acquisition interleavings not separately isolated. |
| T09–T14, T31 | Actual crash boundary reserved/dispatched/terminal, preserved known usage and unknown outcomes, interrupted publication before/after cancellation; cancellation last prevents new partial-cancelled Attempt records. Earlier partial cancellation remains represented by existing unresolved/unknown-effect and retention rules. |
| T15, T18–T21, T28, T37, T40 | Existing corrupt/legacy, background finding, late callback and control-token fences; new maintenance-only hook exclusion and same-runtime background guard. |
| T22–T27 | Actual crash fixture load/redelivery/fingerprint checks, prior journal and original events preserved, no new pending before settlement; existing R5 canonical publication/redelivery races. No cross-Store atomic guarantee or exhaustive concurrent identity/settlement crash fault injection. |
| T29–T30 | Original captured orphan artifact, protected retention/reopen, authorized/denied new Operation retrieval; existing accepted embedded payload and C28 scoped knowledge coverage retained. |
| T32–T35 | Existing R7 EOF, membership, background, EOF/SIGTERM regressions; separate SIGINT/SIGTERM and existing diagnostic stream. |
| T36, T38–T41 | Existing admission closure and scoped write drain; no added healthy-path probe, startup scan, provider dispatch or model payload by code inspection and existing comparisons. Disconnect specifically inside orphan mutation not separately isolated. |

A194 N-R8.1–5 UNVERIFIED; actual native cause not established, no active reconnect. See STATUS.

## C30-R8.1 — Orphan durability, authority and admission regressions

Applicable A180, A182–A184, A186, A188–A194. Tests-only RED `5e698d1881fac4d37f67fdd1b76857957e42f189` [integration rerun](https://github.com/apathoid/role-orchestrator/actions/runs/47658152156/job/146110588101) reproduces actual directory sync failure followed by invalid admission and retired execution-profile denial. Initial fix `99bfd6bcb340d54fbf089a1d7cf7922bb57cc1bb` all five workflows SUCCESS (822 integration tests). Expanded engineering checkpoint `00aefcbc41761a23894bf6fa5142b7e67b513a27`: 5/5 workflows, 14/14 jobs, 1022 root, 839 integration, 15 PTY SUCCESS; see STATUS for exact-SHA links. Documentation follow-up CI separate.

| IDs | Regression evidence / boundary |
| --- | --- |
| D01–D09 | Preserve prior before/after ACK fixture; real addressed directory-sync failure after rename, repeat across runtime restart, same-revision no extra rename and no invocation, explicit independent and normal cancelled default bypass. |
| A01–A09 | Retired profile and provider via actual ACP subprocess restart, old redelivery authorization, replacement grant admission, foreign and revoked and custom restrictions, prior maintenance-only control-hook coverage. |
| C01–C04/C07 | Deterministic canonical-before and conflict-after last advisory read; competing runtime/identity and changed default. No cross-Store transaction; canonical identity remains authoritative. |
| C05–C06/T36 | Graceful disconnect during attempt outcome, after settlement and pending publication; actual SIGKILL at settled/pending boundaries; actual partial orphan outcome SIGKILL before cancellation. |
| C08–C09 | Active to finished/waiting under real Coordinator recovery before acquisition; continuation and question ID retained. |
| R8.1.4/R8.1.6–7 | Actual implicit and explicit crash redelivery, unavailable selected settings before settlement, negotiated notice grounded in durable facts with/without unknown effects. |

Native A194 UNVERIFIED; preserve existing scoped knowledge/resource and comparative checks.

## C30-R9 — Native ACP session lifecycle

Applicable A180–A194 (native A194 remains UNVERIFIED). Tests-only RED `c9f4abae1e8c0e3c166ab0d7a1700dcc5edb1140` [integration](https://github.com/apathoid/role-orchestrator/actions/runs/47663727956/job/146126868971) fails -32601 session/close. Initial GREEN `8d5833d9880a82434a4dda20c20e890c13489e32` all five workflows SUCCESS; actual shared-runtime and independent peer test passes. Expanded engineering checkpoint `6b043176c4d47ef7453300721d23da70e8ea45af`: all five workflows SUCCESS (14/14 jobs), 1042/1042 root, 859/859 integration and 15/15 PTY. See STATUS for exact-SHA links; documentation follow-up CI separate.

| Assertions | Evidence / limits |
| --- | --- |
| R9-T01–T07, T09–T15, T18 | Actual ACP subprocess two sessions sharing runtime plus independent peer; foreign-view close, duplicate/unknown, new connection admission and same-connection reload, finished preservation and subsequent prompts. |
| R9-T17–T19, T29 | Actual nested ACP background Worker after clarification; concurrent closes, unchanged historical journal, idle waiting continuation. |
| R9-T23–T27, T32 | Deterministic settings, pending, accepted, dispatch-record and orphan settlement boundaries; same-session load/prompt refused during close. |
| R9-T34–T35 | Before/after cancellation publication acknowledgement fault; explicit retry, no false success. Existing actual directory sync tests cover the underlying Store contract. |
| R9-T41–T45 | SDK cancellationSignal early/active and concurrent close/cancel; independent peer. |
| R9-T08, T16, T20–T22, T28, T31, T33, T36–T40 | Historical close/reload preserves journal; concurrent Controller and multiple Workers, retained artifact bytes, real native held permissions and forms, terminal publication race, close plus SDK EOF/shutdown, late reply after reattachment, actual subprocess SIGKILL before cancellation commit and ordinary recovery. Accepted membership and historical response boundary assertions. |
| R9-T27/T34–T35 combined | Close during durable acceptance retains a dispatch-fenced running obligation; failed cancellation is an error and explicit retry confirms it with zero invocations. |
| Remaining scenario boundaries | Direct stale wire abort after a later Turn starts, close during already-running settings mutation/load, and membership publication fault during close are not separately isolated. Existing request correlation, mutation and C30-R2–R8.1 durability/late-writer coverage retained. Close-specific after-publication fault models lost acknowledgement after actual commit; R8.1 separately injects actual directory sync failure. |

Native N-R9.1–4 OPEN; see STATUS and NATIVE_ACCEPTANCE.

## C30-R9.1 — Session close reliability and cancellation boundary hardening

Applicable A180–A194. Tests-only RED `c16fc2d142af0b6c1a64ab608bc599bbe26dd45a` [integration](https://github.com/apathoid/role-orchestrator/actions/runs/47667934380/job/146140091898) confirms five failures; initial GREEN `e22b4fd2c8a00419e3c16e568b03178c069a897c` all five workflows SUCCESS. Load-normalization RED `b4de631e4b532794e46379306ff3103c6fe8c712` [integration](https://github.com/apathoid/role-orchestrator/actions/runs/47668780461/job/146142778244); fix `1db7c6844e13a82557d69d4c0aa01cba13537ffe` all workflows SUCCESS. Engineering checkpoint `e80c9673eef198000e19d023eb96fbf69881a987` 5/5 workflows, 14/14 jobs, 1074 root, 891 integration, 15 PTY SUCCESS; see STATUS for exact-SHA links. Documentation follow-up CI separate.

| IDs | Regression evidence / boundary |
| --- | --- |
| M01–M10 | Real shared-session accepted B vs A actual Store failure, held provider cleanup, two failures, duplicate close, explicit retry, active independent peer and partial close + EOF. Terminal-state race covered by retained R9 T28; no duplicate cancellation events or dispatch of B. |
| D01–D09 | R9 before-publication, lost-ACK and held-writer retry retained. Actual directory handle sync failure after rename, independent provider completion, newer acknowledged revision, subsequent failed outcome publication and writer release, foreign owner before explicit detach retry, historical no-probe. NO CHANGE to Store/Coordinator; explicit retry after release is detach-only, not retrospective acknowledgement. |
| S01–S12 | SDK Stop at settings, skill discovery, orphan mutation, pending, acceptance, dispatch publication; ordinary cancelled response for unaccepted input, no provider call, next prompt without load, retained active Stop and combined RPC abort/Stop/close, stale completed Turn and independent peer. |
| C01–C10 | Pending and committed question continuation, Stop/RPC abort, actual negotiated read-only status lookup, actual SIGKILL with reserved Worker then close during recovered dispatch. Exact question, original response boundary, subsequent load/redelivery retained. |
| L01–L10 | Close during settings and recovered membership discovery, started load/settings publication, replay + EOF, independent setting change, stale skills advertisement and subsequent load. Load discovery RED; existing accepted mutation contract retained. |
| J01–J08 | Real membership pre-rename and post-rename sync faults, repeated boundary failure, EOF, exact peer recovery/redelivery, contradictory canonical identity refusal with unchanged journal. Recoverable history warning distinct from close cleanup acknowledgement. |
| Adjacent contracts | Delayed actual `$/cancel_request` frame addressed to completed RPC cannot cancel later active Turn. Existing bounded delivery and presentation-transport checks pass; no separate blocked-renderer close-specific fixture. |

Native A194 and N-R9.1–5 remain UNVERIFIED. See NATIVE_ACCEPTANCE.

## C30-R9.2 — Stale cancellation and final response integrity

Applicable A180–A194. RED `eae48b90aaff16a8ddb399b3b9f07f0af154d8b3` [integration](https://github.com/apathoid/role-orchestrator/actions/runs/47673777636/job/146158735418) reproduces all four defects. Initial fix passes the four new cases but fails retained R5 raced-redelivery result; correction `b0a25cccb539f997f1e517ee397ccc3a628debf7` passes 5/5 workflows, 14/14 jobs, 1078 root, 895 integration, 15 PTY. See STATUS for exact checkpoint links; documentation follow-up CI separate.

| IDs | Evidence |
| --- | --- |
| R01–R02, R06–R08 | Real stale correlated cancellation after durable finish and foreground completion before response; repeated Stop, unchanged finished snapshot and assessment, end_turn with actual final text, released writer, active independent peer unchanged, later prompt accepted. |
| R03–R04 | Real foreground clarification with pending Worker provider open. Stale Stop does not suppress authorized dispatch, completed Worker outcome and actual retained artifact bytes; no cancellation event; clarification delivered. Existing Worker findings regression coverage retained. |
| R05 | Direct exact historical lookup held during Stop; cancelled delivery without text, unchanged journal/request/response boundary and Operation, no invocation or writer acquisition. Existing R5 raced submission preserves end_turn and no foreground authority. |
| R09 | Actual cancellation commit failure before publication during held execution; unconfirmed warning, unchanged active snapshot, later actual final answer and finished state, no cancellation event. |
| Related guarantees | Retained R9/R9.1 ordinary Stop at acceptance and durable dispatch, continuation/recovery, multi-Operation close, background cancellation, exact RPC abort, terminal race, transport EOF, separate session independence, unknown effects and C28 evidence regressions all pass. |

A194 remains native UNVERIFIED. No new blocked-renderer fixture or broader C30 changes.



## C35-R1 review corrections

Review baseline cc1dff931cbbb65065816a39d5f0ed86b2c809ad. A255–A284 and earlier obligations remain in force. Intermediate PASS refers only to covered cases from the targeted 13/13 suite on 7a49624f; it is not final acceptance. See [scope and recorded evidence](../docs/roadmap/C35_CONTEXT_EFFICIENCY_CONTINUITY.md#c35-r1--review-correction-scope-active). Native scenarios remain UNVERIFIED.

| ID | Required observation | Current disposition |
| --- | --- | --- |
| C35R1-E01 | Review baseline, RED/GREEN and exact final evidence | PASS — review baseline and matched RED/GREEN; implementation checkpoint ff3593ba |
| C35R1-E02 | Fresh explicit input proceeds without historical cancelled status sweep | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E03 | Multiple historical unknown Attempts do not require a full recovery sweep | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E04 | Unknown effects remain unknown, no invented terminal or status receipt | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E05 | Closed generations never resume their withdrawn execution obligations | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E06 | Explicit no_effect retry may check only its named predecessor and retain authorization | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E07 | Question and technical continuations preserve authorized independent Workers | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E08 | Late reports and orphan settlement preserve exact provenance and ownership | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E09 | Pending continuation bound to target generation and cancellation event | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E10 | Exact accepted request redelivery does not launch a new invocation | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E11 | Session ownership, concurrent contenders and correlation retained | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E12 | Repeated Stop/continue and same-generation cancellation do not admit stale input | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E13 | Legacy pending identity and unavailable target fail closed without new operation | PARTIAL |
| C35R1-E14 | Unrelated journal events do not invalidate a valid pending request | PARTIAL |
| C35R1-E15 | WorkMap preserves first cancellation source | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E16 | Prior explicit rejection/cancellation dispositions are not overwritten | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E17 | Cancellation provenance survives snapshot reopen | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E18 | Withdrawn unstarted prerequisite is unavailable, not a terminal result | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E19 | Historical actual terminal predecessor remains eligible under normal dependency rules | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E20 | Dependent rejection does not block independent admission | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E21 | Trace actual provider/client/model-visible ref and identity capabilities | PARTIAL |
| C35R1-E22 | Investigate direct native model-visible delivery, no invented hook | PARTIAL |
| C35R1-E23 | Retain scoped positive discovery and canonical fetch | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E24 | Reproduce actual bridge retrieval and ambiguous native echo | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E25 | Reduce only proven retrieval mirrors; otherwise report unsupported correlation | OPEN / native UNVERIFIED |
| C35R1-E26 | Preserve original bodies, canonical and positional access and journal facts | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E27 | External/native name collisions remain normal observations | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E28 | Preserve errors, permissions, publication and Decision receipts | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E29 | relatedTo supports canonical and positional live/historical anchors | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E30 | Anchor obeys visibility, invocation/Attempt scope and prefix | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E31 | Non-MCP history request supports granular query and previews | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E32 | Bound query cursor and partial-page scan progress are exact | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E33 | Measure and reduce repeated retrieval preparation overhead | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E34 | Legacy fetch/list, native metadata and normal execution remain compatible | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E35 | Expand matched comparative workloads and report actual cost/coverage | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E36 | Preserve projection savings, measure fixed instruction and retrieval overhead | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E37 | Audit old regressions and execute complete suite | PASS — engineering fixtures/comparison at ff3593ba; native separate |
| C35R1-E38 | Preserve native independence, legacy scope and ownership | PARTIAL |
| C35R1-E39 | All five workflows SUCCESS at exact final HEAD | PASS — implementation checkpoint ff3593ba; documentation follow-up CI separate |
| C35R1-E40 | Update contract/roadmap/status/matrix, native scenarios and limitations | PASS — engineering fixtures/comparison at ff3593ba; native separate |

Exact intermediate `e6f51a2e95ff548330481513f6bcce6551aa52be`: Static, Resource, Distribution and [Comparative](https://github.com/apathoid/role-orchestrator/actions/runs/49603772240) SUCCESS. Regression [49603772278](https://github.com/apathoid/role-orchestrator/actions/runs/49603772278) targeted C35 14/14 and focused ACP 83/83 PASS, full integration completed with four failures (Codex exact native thread metadata, stale recovered Controller response, earlier pending question conflict diagnostic, old blanket cancelled-resume prohibition). Fixtures corrected to retain original metadata/trace/identity/no-maintenance assertions and enforce new cancellation semantics. Full exact final regression still required.

On `64ee9bc4e5f52dd706061d322425bde44133b6e2`, [Comparative](https://github.com/apathoid/role-orchestrator/actions/runs/49604927441) reproduced review-baseline acceptance of the withdrawn prerequisite and stale pending technical turn; candidate rejects both (unavailable_dependency / STORE_CONFLICT, no second invocation). Static/Distribution/Resource SUCCESS; [Regression](https://github.com/apathoid/role-orchestrator/actions/runs/49604927326) focused 14/14 and 83/83, full 1075/1076 PASS. The remaining failure was the second earlier-question diagnostic in the same fault/reload fixture; updated its exact expected generation conflict without changing no-write or no-invocation assertions. Further matched WorkMap, short Worker, dense single-turn, mixed/reopen and repeated Stop/reopen workloads added; require exact candidate results.

Implementation checkpoint `ff3593bae7106692134bc0b00632e7e52e234e2d`: [Static](https://github.com/apathoid/role-orchestrator/actions/runs/49605658203), [Regression](https://github.com/apathoid/role-orchestrator/actions/runs/49605658253), [Comparative](https://github.com/apathoid/role-orchestrator/actions/runs/49605658280), [Resource](https://github.com/apathoid/role-orchestrator/actions/runs/49605658332) and [Distribution](https://github.com/apathoid/role-orchestrator/actions/runs/49605658311) all SUCCESS (push). Regression 1268/1268 root (14 Foundation, 31 Core, 143 provider contracts, 1076 integration, 4 acceptance) and 16/16 Linux PTY. Additional focused C35 14/14 and ACP 83/83 pass, not counted twice. This is exact implementation-checkpoint evidence; the documentation-only follow-up requires its own exact-HEAD CI. Independent review and native verification remain separate.

See [R1 detailed verified comparison](../docs/roadmap/C35_CONTEXT_EFFICIENCY_CONTINUITY.md#verified-r1-implementation-checkpoint). E13/E14 remain PARTIAL where exact independent cases are not individually established; E21/E22 remain PARTIAL (real native capability); E25 OPEN. A283/A284 OPEN. No native scenario is closed by these results.

## C35-R2 — Historical retrieval integrity and contract consolidation

Review baseline `f2bdeb1e044d9ab1c471eb5eef8c9afdfd5b535b`. Existing A255–A284 and C35R1-E01–E40 retain their historical evidence and unresolved native requirements. Current R2 engineering evidence is provisional until exact final verification.

| ID | Criterion | Evidence / disposition |
| --- | --- | --- |
| C35R2-E01 | Record exact review baseline and reproducible RED/GREEN | Comparative PASS at b399a004; final pending |
| C35R2-E02 | Unambiguous traversal representation | Implemented; legacy unmarked partial cursor limitation documented |
| C35R2-E03 | Independent publication cannot change existing traversal | Focused PASS at b399a004 |
| C35R2-E04 | Portable cursor preserves membership across Invocations | Focused PASS at b399a004; full legacy recovery rerun |
| C35R2-E05 | Both sort directions preserve traversal integrity | Focused PASS at b399a004 |
| C35R2-E06 | Own publication visibility and durable ACK | Focused PASS at b399a004 |
| C35R2-E07 | Worker selection and existing authorization | Focused PASS at b399a004 |
| C35R2-E08 | Unavailable or ambiguous view is not silently reinterpreted | Focused PASS at b399a004; legacy caveat |
| C35R2-E09 | Concurrent scoped lookup receipt correlation | Focused PASS at b399a004 |
| C35R2-E10 | Late confirmed effect fences older no-effect result | Focused PASS at b399a004; prior late-receipt regression retained |
| C35R2-E11 | Cancellation and deadline forbid stale dispatch | Focused PASS at b399a004 |
| C35R2-E12 | Store refusal does not establish retry authority | Focused PASS at b399a004 |
| C35R2-E13 | No new mandatory historical sweep | Comparative PASS at b399a004 |
| C35R2-E14 | Positional anchor agrees with historical identity | Comparative RED/GREEN at b399a004 |
| C35R2-E15 | Later metadata cannot alter older filtered prefix | Focused prefix tests; final pending |
| C35R2-E16 | Ambiguous/unauthorized anchors conceal protected records | Focused PASS at b399a004 |
| C35R2-E17 | Correlation requires no artifact reads | Existing retrieval comparison/fixtures PASS at b399a004 |
| C35R2-E18 | 1024-byte row including scanIndex and preview | Comparative RED/GREEN at b399a004 |
| C35R2-E19 | Actual multi-Invocation filtered traversal | Focused PASS at b399a004 |
| C35R2-E20 | Partial and sparse empty pages retain exact progress | Focused PASS at b399a004 |
| C35R2-E21 | Query, explicit refs, workMap and correction contracts compose | PARTIAL — existing regressions, combined path verification pending |
| C35R2-E22 | Legacy pending and missing target do not start implicit new work | Focused ACP PASS at b399a004 |
| C35R2-E23 | Unrelated journal events do not invalidate lifecycle identity | Focused ACP PASS at b399a004; additional exact late-receipt case open |
| C35R2-E24 | Actual model-facing cursor descriptions agree | Implemented; full regression rerun pending |
| C35R2-E25 | Expanded comparison preserves efficiency | Comparative PASS at b399a004; final pending |
| C35R2-E26 | Applicable regression and legacy compatibility | Pending full exact candidate regression |
| C35R2-E27 | All five mandatory workflows SUCCESS at exact final SHA | Pending |
| C35R2-E28 | Consolidate docs, dispositions and native gaps | Implemented; review/native separate |

Focused C35/ACP tests at `b399a004` passed 26/26 and 88/88, comparison SUCCESS (49618449442); full suite caught legacy cursor shape and optional wording differences corrected in `1a69ab51`. R1-E13: legacy pending/missing target deterministic coverage added; R1-E14: actual independent publication and terminal observation during pending question verified; exact late historical receipt case remains separate. R1-E21/E22 PARTIAL, E25 OPEN, E38 native PARTIAL; A283/A284 OPEN. All N35/N35R1 UNVERIFIED.


## C35-R2.1 — Final contract corrections (historical candidate record)

The rows below are the pre-verification engineering record, not the current status. R2.1 later passed its exact-HEAD five push workflows (Static 49645689340, Regression 49645689395, Comparative 49645689430, Resource 49645689465, Distribution 49645689358), 1291/1291 root and 16/16 Linux PTY, as recorded in the C35-R3 section of STATUS. Native N35/N35R1 obligations remain separately UNVERIFIED.

| Criterion | Engineering disposition before exact-HEAD CI |
| --- | --- |
| C35R21-E01 | Baseline verified; reproducible patch regression fixtures added; RED baseline run not yet evidenced |
| C35R21-E02 | Implemented: undelivered nonterminal sparse page not reported available; exact regression pending |
| C35R21-E03 | Implemented: terminal and partial page semantics preserved; verification pending |
| C35R21-E04 | Implemented: presented/omitted coverage checked against final bounded context; verification pending |
| C35R21-E05 | Same-Decision unstarted cancellation/dependency integration test added; exact regression pending |
| C35R21-E06 | Implemented: existing unavailable_dependency diagnostic reused; verification pending |
| C35R21-E07 | Independent admission, terminal receipt and dispatch-authority regression pending |
| C35R21-E08 | MCP guidance corrected for numeric vs structured cursors; actual transport test pending |
| C35R21-E09 | Comparative efficiency and resource checks pending final SHA |
| C35R21-E10 | Full regression, compatibility and Linux PTY pending final SHA |
| C35R21-E11 | All five exact-final-SHA workflows pending |
| C35R21-E12 | Candidate documentation consolidated, native gaps retained; final evidence pending |

Pre-patch R2 baseline: 1288/1288 root, 16/16 Linux PTY, C35 28/28 and ACP 89/89 focused (not double counted), all five push workflows SUCCESS at `ad7cfe40`. Historical engineering success is not native verification. C35R1-E13/E14 legacy pending and publication checks are represented by previous regression, E21/E22 stay PARTIAL and E25 OPEN; E38 separates engineering/native verification. R2-E20/E21/R2-E23–E28 require new exact-HEAD proof where applicable. All N35/N35R1 remain UNVERIFIED.


## C35-R3 — Retrieval Contract Consolidation (verified implementation checkpoint)

All rows below are the **candidate requirements** recorded before verification; the "final candidate CI pending" phrase in each row is historical. The implementation checkpoint `e6cde6b0c08472c31f540a5506a6f6aa67948cbf` later passed all five push workflows and the full regression (see the verified evidence below). N35R3-01–06 and earlier native obligations remain UNVERIFIED. Historical R1/R2/R2.1 records and pinned comparison expectations are unchanged.

| Criterion | Acceptance condition | Candidate evidence / remaining verification |
|---|---|---|
| C35R3-E01 | Exact R3 clean baseline and distinct pre-removal checkpoint | GitHub branch/ref and pinned comparison; final candidate CI pending |
| C35R3-E02 | User-local ACP/provider debug changes untouched | Diff audit; local worktree cannot be certified remotely; final candidate CI pending |
| C35R3-E03 | Previous R2.1 findings classified and same-Decision wait verified | C35 cancellation fixture; final candidate CI pending |
| C35R3-E04 | Accessible accepted identities/refs/positions equivalent | W3-01–W3-12 plus source/transport fixtures; final candidate CI pending |
| C35R3-E05 | 1024 UTF-16 code-unit boundary including surrogate pairs | C35 consolidation boundary test; final candidate CI pending |
| C35R3-E06 | Sparse cost regression measured on pre-removal code | Comparative 49785515451; final candidate CI pending |
| C35R3-E07 | Bounded cost trade-off justified by repeated comparisons | R3 comparator / no unbounded scan; final candidate CI pending |
| C35R3-E08 | Legacy top-level field absent from actual schema | MCP tools/list fixture; final candidate CI pending |
| C35R3-E09 | Legacy request rejected before retrieval | MCP counter fixture; final candidate CI pending |
| C35R3-E10 | Legacy filter matching and pagination removed | Production diff review; final candidate CI pending |
| C35R3-E11 | No hidden translation/dead fallback | Production diff and invalid input; final candidate CI pending |
| C35R3-E12 | Trusted native identity authority preserved | MCP scoped fixture; final candidate CI pending |
| C35R3-E13 | Actual ACP structured native identity retrieval | ACP contract fixture; final candidate CI pending |
| C35R3-E14 | Ordinary {}, numeric, tail preserved | C18N/C35 tests; final candidate CI pending |
| C35R3-E15 | Query-bound cursors and metadata filtering preserved | C35 directory query tests; final candidate CI pending |
| C35R3-E16 | Sparse progress and resumeCursor preserved | C18N/C35 sparse/growth tests; final candidate CI pending |
| C35R3-E17 | relatedTo, previews and original fetch preserved | C35 directory test / ACP fixture; final candidate CI pending |
| C35R3-E18 | No legacy filter guidance | Actual tools/list description assertions; final candidate CI pending |
| C35R3-E19 | Provenance, completeness, scope and omissions disclosed | MCP description checks; final candidate CI pending |
| C35R3-E20 | Actual schema/description/tools-list bytes measured | C35R3_SCHEMA comparator; final candidate CI pending |
| C35R3-E21 | context_list unchanged | Pinned actual schema comparison; final candidate CI pending |
| C35R3-E22 | Historical snapshots and Decisions readable | Root core/integration regression; final candidate CI pending |
| C35R3-E23 | Canonical refs, positions and metadata intact | Matched refs/positions and snapshot tests; final candidate CI pending |
| C35R3-E24 | Native tools, skills/provider capabilities unchanged | Adapter untouched and ACP contracts; final candidate CI pending |
| C35R3-E25 | No mandatory Store/provider/artifact operations | Source diff and matched scripts; final candidate CI pending |
| C35R3-E26 | Comparative/resource verification and compromises documented | ABBA comparison and Resource workflow; final candidate CI pending |
| C35R3-E27 | Root regression and actual transport successful | Regression workflow + Linux PTY; final candidate CI pending |
| C35R3-E28 | All five workflows success on exact final SHA | GitHub Actions final SHA; final candidate CI pending |
| C35R3-E29 | Normative docs and acceptance matrix updated | C35 R3 docs; final candidate CI pending |
| C35R3-E30 | Native gaps not claimed proven | Native protocol UNVERIFIED / C35-F05 OPEN; final candidate CI pending |


### C35-R3 verified implementation checkpoint evidence

Verified implementation checkpoint `e6cde6b0c08472c31f540a5506a6f6aa67948cbf`: all five push workflows SUCCESS: Static 49789943150, Regression 49789943385, Comparative 49789943363, Resource 49789943337, Distribution 49789943299. Root regression 1297/1297 (1105 integration, 14 foundation, 31 core, 143 provider, 4 acceptance); Linux PTY 16/16; focused C35 36/36 and ACP 89/89 included in root. Repeated W3-08/09: 24→3 structured calls, 12000 positions unchanged, legacy 1 call. W3-08 request/response bytes 4328/10875→440/1482; W3-09 4328/10605→440/1212. Actual MCP schema 1646→1595 B, description 1651→1698 B, tools/list 14615→14611 B, tool count 7 unchanged; Controller/Worker guidance 418/467 B unchanged. All C33 withdrawal recovery tests pass after retaining final Decision withdrawal semantics; nonfinal impossible waits remain rejected. No provider adapter, local debug file or collect_codex_usage.py in branch diff. Local worktree state cannot be certified remotely. Native N35/N35R1/N35R3 remain UNVERIFIED; C35-F05 OPEN. These results apply to the implementation checkpoint, not automatically to subsequent documentation commits.

E02 local preservation is limited to remote diff evidence; E04/E07/E25/E26 are bounded to the executed synthetic and transport workloads, not exhaustive native behavior. E28 is PASS at the implementation checkpoint only. Independent review and any unexecuted native scenarios remain open; do not convert the candidate matrix into blanket PASS.


## C35-R4 — Retrieval Resource Bounds & Final Contract Reliability (engineering checkpoint)

**Corrected source-of-truth alignment:** the E01–E36 numbering below follows the original C35-R4 review plan, not an earlier provisional mapping. Engineering PASS refers only to the named fixtures and exact implementation checkpoint; `PARTIAL` is not silently closed by a general CI success. Final documentation SHA workflows are checked separately.

| Criterion | Actual C35-R4 acceptance requirement | Disposition and evidence |
|---|---|---|
| C35R4-E01 | Exact baseline and working-tree condition | PARTIAL: remote review SHA and clean CI checkout verified; user-local uncommitted state is not remotely observable. |
| C35R4-E02 | All C35R3-F01–F07 classified by reproduction | PASS: R4 finding dispositions in roadmap; targeted/baseline workloads and regression logs. |
| C35R4-E03 | User modifications preserved and excluded | PARTIAL: GitHub R4 diff excludes ACP debug/provider and collect_codex_usage.py; cannot inspect user-local tree. |
| C35R4-E04 | Combined native-ID AND/ANY semantics | PASS: c35-r4-contract test plus R4 combined ABBA workload. |
| C35R4-E05 | 512/513 and 4096/4097 scan boundaries | PASS: c35-r4-contract and R4 50k stress test. |
| C35R4-E06 | Sparse traversal has no skipped/duplicated results | PASS: 50k stress with 13 pages, exact original late match; existing R3 cursor regression. |
| C35R4-E07 | Frozen windows, nextCursor and resumeCursor | PASS: 50k append/resume, changed-query rejection, R3/R2 prefix fixtures. |
| C35R4-E08 | Trusted scope combined with filters | PASS: MCP scoped native queries, cross-invocation cursor refusal. |
| C35R4-E09 | Complete per-request cost measured | PASS for direct port + actual MCP loopback: reads, latency, request/response, heap/RSS, event-loop samples, including anchor pre-scan. |
| C35R4-E10 | Max accepted metadata resource cost | PASS: 300-record maximal metadata and 1024-byte preview fixture; row/page budgets and original fetch preserved. |
| C35R4-E11 | Event loop and concurrent Invocation effect | PARTIAL: two independently bound live scopes and queued event-loop probe; no full native simultaneous Invocation-resource benchmark. |
| C35R4-E12 | Retrieval effect on cancellation responsiveness | PARTIAL: queued cancellation delayed until synchronous scan ends and post-abort rejection measured; no actual native concurrent cancellation latency distribution. |
| C35R4-E13 | Chosen scan budgets justified by measured costs | PASS engineering trade-off: 512 ordinary / 4096 trusted native, 50k sparse 13 calls; first canonical pre-scan O(N) disclosed. |
| C35R4-E14 | Existing lookup structures examined | PASS source audit: no existing safe ref→position index; D35-R4 alternatives. |
| C35R4-E15 | Canonical and positional anchor lookup costs | PASS: ABBA canonical repeated/alternating, 50k direct positional reads <=513 (including 512-position traversal). |
| C35R4-E16 | Repeated, alternating and missing anchors | PASS: 12 alternating 120036→20026; 5 misses 60000→12000; append 12003→3. |
| C35R4-E17 | Minimal retrieval optimization chosen and justified | PASS: lazy bounded 32-entry positive/negative-prefix cache, O(N) first lookup acknowledged. |
| C35R4-E18 | Frozen-window and authorized historical views | PASS: c35-r4-anchor + R2 historical prefix, selected scope and cross-scope cursor fixtures. |
| C35R4-E19 | No false unknown_correlation due to technical cap | PASS: 50k full canonical lookup, missing-prefix caching and append; no partial-search negative. |
| C35R4-E20 | No mandatory indexing in ordinary Invocation | PASS: 0 observation reads at bind, numeric/tail 12 reads/page, exact ID unchanged. |
| C35R4-E21 | No persistent index, Store ops or payload clones | PASS production diff: only invocation-local Map and original references; no changed Store/adapter artifact paths. Global runtime I/O not measured here. |
| C35R4-E22 | Unattempted withdrawn Action cannot create impossible wait | PASS: CW4-01/02 actual orchestrator tests. |
| C35R4-E23 | Running Action retains actual settlement obligations | PASS: CW4-04/05 running Worker test plus C33 durable partial settlement, subject to exact SHA regression. |
| C35R4-E24 | Terminal result accessible after cancellation | PASS: CW4-06/07 test and C33 final wait/terminal receipts, subject to exact SHA regression. |
| C35R4-E25 | Same-Decision withdrawal respected for dependency admission | PASS: C35-R2.1 after_terminal and after_model_acceptance with independent Action. |
| C35R4-E26 | C33 final Decision withdrawal semantics retained | PASS: CW4-03 final assessment plus C33 durable final and lost ACK tests. |
| C35R4-E27 | Late receipts, unknown effects and cancellation fences | PASS: C34R2 late/confirmed, C34R21 unknown terminal and C35 scoped abort tests. |
| C35R4-E28 | Recovery, continuation and exact redelivery | PASS inherited C33 recovery, duplicate reselect, stopped-operation resume and snapshot validation regression; see CW4 coverage. |
| C35R4-E29 | Unicode runtime validation matches published contract | PASS: ASCII/BMP/supplementary 1024 UTF-16 boundary and actual MCP schema. |
| C35R4-E30 | Previously accepted native IDs remain accessible | PASS: supplementary ID and original metadata retrieval fixture. |
| C35R4-E31 | Fragile tools/list size gate removed without weakening assertions | PASS: pinned R3 comparator still asserts exact schema invariants, count 7, scope/fetch; only justified Unicode delta allowed. |
| C35R4-E32 | No unjustified comparative/resource regression | PASS: matched ABBA deterministic identities and per-request 50k observation budget tests; latency/RSS are samples, not universal bounds. |
| C35R4-E33 | Normative docs and acceptance dispositions updated | CANDIDATE until documentation final SHA CI; CONTRACTS, CONTEXT, EXTENSIONS, PROVIDERS, DECISIONS, roadmap, STATUS, matrix, NATIVE and CHANGELOG. |
| C35R4-E34 | Full regression and actual transport checks successful | PASS on verified implementation checkpoint 899095ec; candidate stress/lifecycle exact SHA requires final run. |
| C35R4-E35 | All five workflows SUCCESS on exact final SHA | PARTIAL: implementation SHA 770387d had 5/5 SUCCESS (Static 49813268915, Regression 49813268909, Comparative 49813268913, Resource 49813268937, Distribution 49813268847). The documentation-follow-up SHA must separately pass all five before sign-off. |
| C35R4-E36 | Remaining native gaps/architecture limits explicit | PASS: C35-F05 OPEN, N35/N35R1/N35R3/N35R4 UNVERIFIED, first unknown anchor O(N). |

**Resource evidence:** exact implementation checkpoint `899095ecfc5b2d9ddf813357f7cd201ca0693b83` passed five GitHub Actions workflows; 1119/1119 integration, 50/50 targeted C35, 89/89 focused ACP (focus included in integration), 16/16 Linux PTY. In repeated ABBA runs with 12,000 records, alternating anchor reads 120036→20026; repeated absent anchors 60000→12000; append-after-miss 12003→3; ordinary and exact/combined work unchanged. The 50k and lifecycle additions passed targeted 56/56 and full integration 1125/1125 at 770387d; the final documentation-follow-up SHA must still pass its own CI. Actual loopback MCP and per-request event-loop/heap/RSS samples were collected; no real native-model timing/token proof. User-local changes outside GitHub are not observable.

**Native and independent review remain separate:** C35-F05 and direct native ref delivery OPEN; N35/N35R1/N35R3/N35R4 UNVERIFIED. Remote diff excludes unrelated provider adapters and collect_codex_usage.py. No PR or merge.

## C35-R5 — Recovery Integrity & Final Verification (implementation checkpoint verified)

Actual R5 baseline `936f94b88cc380d133daec4e87547a7f88903c32`; implementation checkpoint `3ac7f019a518b106021e94b10fe3801bb38b55ca` passed all five workflows (Static 50023622305, Regression 50023622473, Comparative 50023622201, Resource 50023622431, Distribution 50023622509) and the full local regression (1325 root, 16 Linux PTY, focused C35 57). Native rows stay UNVERIFIED except N35R5-01, which the user confirmed in real Zed at HEAD.

| Criterion | Actual C35-R5 acceptance requirement | Disposition and evidence |
|---|---|---|
| C35R5-E01 | Actual implementation baseline established, later changes accounted for | PASS: actual R5 baseline `936f94b8`; implementation checkpoint `3ac7f01` contains the R5 changes; earlier checkpoints are historical. |
| C35R5-E02 | Previous review findings combined and classified | PASS: F-01–F-10, H7, cache/eviction, nonfinal wait, ABBA, ACP Stop and scan-limit each have a recorded disposition; no finding is silently carried. |
| C35R5-E03 | Confirmed defects reproduced or sufficient alternative evidence | PASS: F-01/F-02 snapshot RED→GREEN, F-03 actual adapter-boundary matrix, F-04 agreement test; H7 and nonfinal wait were investigated with REFUTED/NO CHANGE dispositions instead of manufactured REDs. |
| C35R5-E04 | Decoder rejects invalid reservation of withdrawn Action | PASS: new snapshot test S01/S03 plus withdrawn-Action continuation generation. |
| C35R5-E05 | Decoder rejects invalid dispatch of withdrawn Action | PASS with boundary: dispatch is rejected after `action.cancelled`, `attempt.cancel_requested` or Operation cancellation (S02/S04). A dispatch of an Attempt reserved before a Decision withdrawal is accepted as an explicit historical-B compatibility exception, not reducer parity. |
| C35R5-E06 | Decision-level and Operation-level withdrawal consistent | PASS with documented difference: both levels are asserted. Operation cancellation and technical cancellation close dispatch; Decision withdrawal alone still permits an already-reserved legacy dispatch. Reservation after any withdrawal is rejected (S01/S03). |
| C35R5-E07 | Correctly started Attempts keep settlement semantics | PASS: dispatched Attempt remains accepted; late unknown settlement preserved (S05/S06). |
| C35R5-E08 | Snapshot status consistent with durable lifecycle invariants | PARTIAL: active-after-cancel and cancelled-after-continuation are rejected and waiting/cancellation identity is checked (S09/S10). Event-order legality beyond the final lifecycle fields (for example waiting after finished) is pre-existing and remains unvalidated to preserve legacy compatibility. |
| C35R5-E09 | Repeated cancellation/continuation restored correctly | PASS: two generations accepted (S07/S08). |
| C35R5-E10 | Legacy valid snapshots remain compatible | PARTIAL: the existing legacy observation-label fixture and the historical-B dispatch-after-Decision-withdrawal prefix are accepted; S11/S13 are same-format round trips, not stored legacy fixtures, and an exhaustive legacy corpus is not available. A crafted historical-B reservation after a Decision withdrawal would now be rejected by the required S01 rule, a deliberate compatibility limit recorded here. |
| C35R5-E11 | Store reopen/recovery creates no unjustified phantom Attempts/effects | PARTIAL: integration recovery suite covers reopen; no new R5-specific reopen fixture. |
| C35R5-E12 | Ordinary ACP prompt after completed Stop continues the same Operation | PASS engineering: new ACP-wire `session/cancel` test; user also confirmed real Zed at HEAD on 2026-12-17. |
| C35R5-E13 | Operation ID, generation and durable continuation event checked | PASS: same test asserts unchanged ID, generation+1, `operation.continued` after `operation.cancelled`, target generation/cancellation ID. |
| C35R5-E14 | Early prompt during cancellation creates no unexpected Operation | PARTIAL: existing refusal behavior; the R5 audit checked it synthetically, no new repo test. |
| C35R5-E15 | Explicit newOperation, supersede and independent sessions keep semantics | PASS: inherited existing ACP tests unchanged. |
| C35R5-E16 | Continuation preserves history and Findings | PASS: continuation is a durable same-Operation event and existing C35 lifecycle tests cover retained history; no new native test. |
| C35R5-E17 | Withdrawn execution authority is not restored | PASS: inherited C35 authority-fence and cancelled-continuation tests. |
| C35R5-E18 | Reconnect/reload verified within the current contract | PARTIAL: existing tests plus the R5 audit's synthetic A/B; native reconnect not verified. |
| C35R5-E19 | User symptom cause investigated; native result or objective blocker recorded | PASS: the symptom is consistent with the installed pre-C35 build, while HEAD already continues cancelled targets; the user re-checked real Zed at HEAD on 2026-12-17 and confirmed the same Operation continues after Stop. Other native scenarios remain UNVERIFIED. |
| C35R5-E20 | Optional contentKinds extraction does not throw on investigated malformed descriptors | PASS: bounded structural extractor; adapter-boundary cases. |
| C35R5-E21 | Optional metadata does not lose an admissible original update | PASS: original value and completeness preserved; ACP contract suite 127/127. |
| C35R5-E22 | Actual ACP adapter boundary checked | PASS: ACP subprocess fixture with pinned SDK 2.12.1. |
| C35R5-E23 | Justified capturedValueBytes decision without extra serialization | PASS: NO CHANGE, optional field retained, no producer, no extra pass. |
| C35R5-E24 | liveTotal semantics established and consistent with representation | PASS: contract is current map size; default and explicit page agree. |
| C35R5-E25 | Withdrawn Actions not misrepresented as current work | PASS: rows retain cancelled/rejected/deferred status and cancellation source; `currentAction` stays the execution view. |
| C35R5-E26 | Historical access, pagination and real pending Attempts preserved | PASS: new R5.4 test plus existing R4 pagination/reopen tests. |
| C35R5-E27 | Cached resolution respects revision/view boundaries | PASS by source audit: revision change rebuilds the directory and clears anchors; scoped cursors bind view identity. |
| C35R5-E28 | Positive, negative and ambiguous entries not reused outside their area | PARTIAL: R4 tests cover positive/negative prefix caches; ambiguous/unavailable are not cached; no new R5 test. |
| C35R5-E29 | Eviction does not change retrieval semantics | PASS with scope: the improved post-eviction live-anchor test asserts the retained resolution is bounded and both queries return the exact refs, while an evicted anchor is re-resolved from the append-only source. Historical 32-entry cache eviction remains covered by source audit, not a dedicated test. |
| C35R5-E30 | Frozen prefix, publication visibility and Worker scope preserved | PASS: existing R4 anchor/selected-scope tests. |
| C35R5-E31 | Legacy cursor and scan-limit contracts not changed unjustifiably | PASS: legacy cursor untouched; limits unchanged; documentation now distinguishes historical 512 from live exact-ID 4096. |
| C35R5-E32 | Nonfinal terminal wait investigated and fixed if necessary | PASS (NO CHANGE): admission rejects fully terminal waits without unseen results and unattempted withdrawn targets, while started Attempts settle through existing tasks; CW4-01–07 and same-Decision tests pass; no R5-specific defect reproduced. |
| C35R5-E33 | Cancellation and settlement create no fake terminal outcomes | PASS: inherited C33/C35 lifecycle and settlement tests. |
| C35R5-E34 | Actual delivery and sparse pagination contracts preserved | PASS: sparse empty pages, omitted pages and terminal coverage are covered by the R4 stress/contract tests and the full integration regression (1130/1130). |
| C35R5-E35 | Retrieval, WorkMap, explicit references and correction combinations verified | PARTIAL: existing R4 combinations remain; no new R5 combination executed. |
| C35R5-E36 | Baseline discrimination checked; missing RED evidence marked | PARTIAL: `publicationTraversal(localBinding=false)` is actually the C35-R2 baseline (premise refuted); existing R2 RED evidence; other missing REDs are marked in STATUS. |
| C35R5-E37 | All intended ABBA runs participate in assertions | PASS: `c35r4-resource-comparison.mjs` compares every baseline with every candidate; the corrected script executed all four A/B/B/A phases locally and passed the deterministic identity and outcome assertions. |
| C35R5-E38 | H7 investigated; optimization only if proven necessary | PASS (NO CHANGE): ordinary continuation does not repeat a lookup because the recovery sweep and the pre-retry check use complementary generation boundaries; the explicit-recovery pre-retry lookup is retained because provider state may change across the Controller turn. Cost is one optional lookup; no cache added. |
| C35R5-E39 | No unjustified regression of context efficiency, Store I/O, provider calls or resources | PASS: C35 context comparison retains 0/88389/596319/2217429/5656529 context-byte savings at 1/10/25/50/100 turns; C35-R1 lookups 1→0 and live reads 6186→2067; C35-R3/R4 and other matched comparisons retain deterministic identities; no extra artifact reads. The +1454 prompt bytes at 1 turn come from the preserved Findings-guidance follow-up, not R5. |
| C35R5-E40 | Documentation contradictions and acceptance matrix fixed | PASS: continuation statement, scan-limit distinction, matrix header/duplicate row, R2.1/R3 status headers and R5 dispositions reconciled. |
| C35R5-E41 | Independent critical Worker review or documented objective blocker | PASS: two independent review Workers covered lifecycle/snapshot and contracts/docs at `3ac7f01`. Material findings were corrected (false reducer-parity claims, under-asserted eviction and liveTotal tests, stale R2.1/R3/SDK statements); residual limits (legacy reservation asymmetry, event-order legality, `currentAction` crash gap) are recorded in E08/E10 and the roadmap. |
| C35R5-E42 | Full regression, comparative and resource verification complete | PASS local: `npm test` 1325/1325 root (14 foundation, 32 core, 145 contracts, 1130 integration, 4 acceptance), Linux PTY 16/16, C35 integration 57/57; the C35/C34/C33/C28/C17/C21 comparative scripts and the resource probes PASS. Exact-SHA CI is E43. |
| C35R5-E43 | All five CI workflows SUCCESS on the exact final SHA | PENDING at this documentation SHA: the exact final SHA and the five workflow results are reported in the R5 final Assessment, following the repository checkpoint convention; no documentation-only loop records the SHA in this file. |
| C35R5-E44 | Final engineering report with dispositions, evidence and native gaps | PASS: the R5 final engineering report (state, dispositions, architecture, Workers, verification, ACP, acceptance, assessment) is delivered as the R5 Assessment and summarized in STATUS and the C35 roadmap. |

**R5 evidence boundary:** at implementation checkpoint `3ac7f01` the focused suites are snapshot 7/7, ACP provider contracts 127/127 (contracts suite 145/145) and C18n 32/32, plus the ACP-wire Stop/continuation and WorkMap agreement tests; the full local regression is 1325 root (14 foundation, 32 core, 145 contracts, 1130 integration, 4 acceptance) and 16 Linux PTY. All five push workflows succeeded on that SHA. The user confirmed N35R5-01 in real Zed at HEAD; N35R5-02–10 remain UNVERIFIED; C35-F05 and A283/A284 stay open. The final documentation SHA still requires its own five workflows.

## C35-R6 — Native acceptance corrections (2026-12-18; engineering verified locally)

Baseline `b919b5f7fba90626e7d0378de5d5d888d40957a9`. R6 refines the C35 evidence for A255–A284 without retiring any earlier requirement. F01–F04 local acceptance numbering maps to C35R6-F01–F04; R6.4 / C35R6-F03 maps to historical C35-F05. Recovery is R6.3 / C35R6-F04. Native evidence from 18 December is user-reported for earlier builds and is recorded separately in NATIVE_ACCEPTANCE; it does not verify this SHA.

| Criterion | Actual C35-R6 acceptance requirement | Disposition and evidence |
|---|---|---|
| C35R6-E01 | Branch, baseline SHA, initial failures and preservation of local work confirmed | PASS: branch `feature/context-efficiency-continuity`, HEAD `b919b5f`; no unrelated local changes at start; `collect_codex_usage.py` untouched. The new joint-projection fixture failed 5/7 when executed from an archived `b919b5f` checkout. |
| C35R6-E02 | Independent RO research performed with actual Attempts and checked results | PASS for W1–W3: Attempts `8c06162d-d5b5-43dc-8661-e54ded8ba1ea` (gemini-argon), `3b4518de-30a2-4549-b025-227804a777df` (muse-ember), `bef21745-3f46-41ba-b438-b047be3e1634` (qwen-max), all completed. Material conclusions were re-derived by the Controller (baseline RED executed, recovery pinned by tests, correlation checked against protocol fields). W4 is E25. |
| C35R6-E03 | Cause of the double Assessment with seven Findings reproduced | PASS: `projectDeliveredFindings` allocated a new Decision value, so `projectDeliveredAssessments` failed `target.value !== source.decision` at `src/application/controller-context.js`. |
| C35R6-E04 | One complete copy in the final automatic delivery and a correct addressed link | PASS: `sharedAssessmentBody` points to the delivered `decision:<sourceDecisionId>.finalAssessment`; the body is the exact accepted value. |
| C35R6-E05 | Full Findings, identity, authorship, positions and original access preserved | PASS: seven complete Finding records with matching author, envelope metadata and receivedSequence; canonical, positional and range fetch return the originals. |
| C35R6-E06 | Reopen, several generations, identical independent values and legacy | PASS: encode/decode reopen; two generations with identical Assessment bodies keep distinct Decisions and no cross-link; legacy events without `sourceDecisionId` stay literal while Findings still project. |
| C35R6-E07 | No wrong link for incomplete, foreign, substituted or absent source | PASS: missing/truncated Decision, tampered `sourceDecisionId` (snapshot corrupt), budget sweep and partial Finding presentation are rejected; a projected Assessment always resolves to a complete unexcerpted Decision with the same body. |
| C35R6-E08 | Explicit requests, work page, correction, ranges and original Store content preserved | PASS: no projection in those modes; range fetch is a chunk of the original record; `encodeSnapshot(state)` equals the pre-projection snapshot. |
| C35R6-E09 | Measured positive saving while small records, order and budget are preserved | PASS: each projection applies only on strictly positive UTF-8 JSON saving (equal size stays literal, one byte projects); order, coverage and budget unchanged; R6-only matched saving 0/88,389/596,319/1,906,073/4,535,973 B at 1/10/25/50/100 turns. |
| C35R6-E10 | Exact ACP limit, over-limit, omitted counter and result preservation | PASS: actual ACP contract tests for exact-at-limit, multibyte, over-limit with `historyOmittedEvents`, exact and over-limit result, and no partially assembled answer. |
| C35R6-E11 | Capture visibility, Host packing and result completeness checked separately after reopen | PASS for the R6 same-runtime retrieval of completed capture counters. Actual disk reopen and rendered input are R7 E14–E15. |
| C35R6-E12 | Scope, bounded memory and the ordinary path without truncation preserved | PASS: no production change; existing below-limit tests remain; discarded bodies are still not retained. A typed automatic capture summary is left as a separate contract decision. |
| C35R6-E13 | Boundaries before and after writing the Decision and the answer reproduced for assessment and clarification | PASS: 32 checkpoint cases plus two multi-turn controls in `tests/integration/c35-r6-recovery.test.js`, using real Store refusals or published-without-ACK, no sleep or fabricated state. |
| C35R6-E14 | Load, new prompt, redelivery and technical resume compared with exact attribution | PASS: 32 checkpoint cases and two multi-turn attribution controls; requestId, responseEventId, questionId and generation are asserted. |
| C35R6-E15 | No repeated effects, foreign ownership capture or false question matching | PASS: no new dispatch in load/redelivery, resume performs management-only local completion, generations and question identity are bound, and the journal is unchanged on passive load. R7 E05–E11 extend cross-connection, exact-recovery and journal-publication coverage. |
| C35R6-E16 | A decision on answer-loss risk with a contract reference and an executable check | PASS with open product questions: the reproduced behavior matches the ACP/recovery contract and is pinned; boundary healing (A1), ordinary-prompt restoration (A2), reserved Workers during a restored question wait (A3), durability terminology (A4) and redelivery racing live completion (A5) are recorded as unresolved, not closed. |
| C35R6-E17 | Real requests, native events, primary data and repeated pages counted separately | PASS: the mixed-`execute` fixture reports port calls (`evidence_list` 4, `evidence_fetch` 2, `submit_decision` 1), two provider events, two unique source refs, directory totals and one independent action separately. |
| C35R6-E18 | Mixed execute, collisions, errors and independent observations preserved | PASS with scope: both wrapper events are retained with distinct refs and provider provenance, direct port calls add no records, the R6 fixture reported one action and wrote one file. R7 E16 adds the negative control for duplicate effects. Same-name collisions, error and permission cases remain covered by existing suites. |
| C35R6-E19 | Actual presence or absence of a provable correlation recorded for A283/A284 | PASS as a truthful report: no trusted protocol correlation exists; A283/A284 remain OPEN in the unproven part. No heuristic suppression was added. |
| C35R6-E20 | Filters, live/history, preview, cursors, sparse pages and original fetch not broken | PASS: full regression plus the existing retrieval matrix (single structured filter, legacy rejection, combined filters, two relatedTo groups, previews, original fetch, cursor transfer, empty intermediate page, late match, historical prefix). |
| C35R6-E21 | Native evidence reflected per scenario with limits and provenance | PASS for recording: the five 18 December observations are in NATIVE_ACCEPTANCE with their confirmed facts and open parts. They describe earlier builds; post-R6 native checks are UNVERIFIED. |
| C35R6-E22 | Matrix, roadmap, STATUS and affected specifications consistent | PASS: C35-R6 roadmap, STATUS, NATIVE_ACCEPTANCE, `docs/CONTEXT_AND_RECOVERY.md` and this matrix record the same dispositions and open items. |
| C35R6-E23 | Static checks, package, regression and Linux PTY pass | PASS locally: `npm run check`, `npm test` 1372/1372 root (14/32/152/1170/4), Linux PTY 16/16, `npm run check:package`, targeted C35 63/63, `git diff --check`. |
| C35R6-E24 | Reproducible resource and quality comparison before/after, differences explained | PASS: all pinned comparison scripts and resource probes exit 0; the new R6-only matched comparison isolates F01 with identical invocation/Store/event/coverage counts. No token, cache or latency claim is made from the sampled memory and CPU data. |
| C35R6-E25 | Independent RO Worker reviewed the final changes and material findings were addressed | PENDING in this document: the W4 review is delegated after the final diff; its result and dispositions are reported in the final Assessment. |
| C35R6-E26 | All five workflows SUCCESS on one exact final SHA | PASS at R6 HEAD `62be24593450bb02e007fd93383fff8fb476c0ad`: [Static](https://github.com/apathoid/role-orchestrator/actions/runs/50315798005), [Regression](https://github.com/apathoid/role-orchestrator/actions/runs/50315797965), [Comparative](https://github.com/apathoid/role-orchestrator/actions/runs/50315798004), [Resource](https://github.com/apathoid/role-orchestrator/actions/runs/50315797972), [Distribution](https://github.com/apathoid/role-orchestrator/actions/runs/50315797960). |
| C35R6-E27 | Closed defects, limitations, open risks and missing native checks listed separately | PASS: F01 is the only fixed defect; F02/F03/F04 are NO CHANGE with limitations; A1–A5, C35-F05/A283/A284 and all post-R6 native checks are listed as open or UNVERIFIED. |

**R6 evidence boundary:** local engineering verification at the candidate tree is PASS (1372 root tests, 16 Linux PTY, package and static checks, targeted C35 63/63, all pinned comparisons and resource probes, plus the new R6-only comparison). Exact-SHA CI, the independent W4 review and post-change native acceptance are separate obligations. Native evidence supplied on 18 December is retained as user-reported evidence for earlier builds and is not inherited by this SHA.

## C35-R7 — ACP exact response recovery and acceptance

Baseline `62be24593450bb02e007fd93383fff8fb476c0ad`. See [C35 roadmap](../docs/roadmap/C35_CONTEXT_EFFICIENCY_CONTINUITY.md#c35-r7--acp-exact-response-recovery-and-acceptance) and [STATUS](../docs/roadmap/STATUS.md) for run provenance. SDK and synthetic provider results do not imply native acceptance.

| Criterion | Engineering evidence and limits |
|---|---|
| C35R7-E01 | Clean start on the requested branch and baseline. R6 CI and comparison baseline verified separately. |
| C35R7-E02 | Pinned SDK, scoped disk Store, real Coordinator and session journal, independent connections and reopen in `c35-r6-recovery.test.js`. |
| C35R7-E03 | 32 checkpoint cases plus two multi-turn controls. R7 sequences use separate names. |
| C35R7-E04 | Baseline RED for F01 at b/c after cancellation and F02 in the owner-first order for both outcomes. Normal completion and reverse order are controls. |
| C35R7-E05 | b/c/d exact replay, administrative cancellation and reopen preserve the original question with zero new invocations. |
| C35R7-E06 | Journal compared in full for passive load, first confirmation and repeated delivery, with unchanged Operation snapshots. |
| C35R7-E07 | Assessment after a later answer, plus replay of the continuation. |
| C35R7-E08 | Earlier administrative cancellation, foreign-turn event, non-response event, missing ID and changed fingerprint. See existing ACP session-ownership and technical-wait scenarios for related cases. |
| C35R7-E09 | Before/after-rename faults and EOF on the real journal. Writer guard excludes active producers. |
| C35R7-E10 | Owner-first delivery uses exactly two readings of the addressed request. A later turn cannot substitute its response. |
| C35R7-E11 | Direct and raced submission paths, reverse ordering, Stop and EOF during refresh, failed read and closed connection at publication. Concurrent pinning is checked with a held writer and a second client. |
| C35R7-E12 | Same connection with or without prior question delivery, and reopened load. Stored question ID correlates the literal next input without asserting receipt or intent. |
| C35R7-E13 | Explicit independent new input and addressed continuation. Existing C30-R9/R9.1 tests cover Stop, supersession, orphan settlement, reserved Workers and unknown effects. |
| C35R7-E14 | Disk reopen, scoped directory traversal, exact fetch, rendered ACP prompt and denied/available/closed access in the provider contracts. |
| C35R7-E15 | Independent history/result limits, normal stop, provider failure and cancellation in the provider contracts. |
| C35R7-E16 | Append-only fixture effect count with zero, one and a deliberate duplicate. |
| C35R7-E17 | Real ACP wrapper notifications and actual MCP requests, repeated first page and cursor continuation. Existing C18N/C35 cases cover filter, collision and sparse-history controls. A283/A284 stay OPEN for unavailable correlation. |
| C35R7-E18 | Recovery file covered by targeted C35 glob and R6 comparison wired to CI. Execution requires the corresponding workflow job evidence. |
| C35R7-E19 | R6 crosswalk and 32 + 2 count corrected; ACP, recovery, roadmap and native limitations linked above. |
| C35R7-E20 | Static, full regression, Linux PTY, package and diff results in STATUS. |
| C35R7-E21 | Request/Store operation measurements and separate R6 projection and resource comparisons in STATUS. |
| C35R7-E22 | Exact candidate SHA requires all five push workflows on the same revision. |
| C35R7-E23 | SDK engineering results, real-client acceptance and PR readiness assessed independently. |


## C35-R8 — ACP recovery and artifact read stability

| ID | Status | Evidence |
| --- | --- | --- |
| C35R8-E01 | PASS | Branch and remote baseline confirmed. Pinned Node 24.21.0 and ACP SDK 2.12.1. Lock files preserved. |
| C35R8-E02 | PASS | `scripts/c35r8-recovery-comparison.mjs` compares both disk-backed RED races on R7 and GREEN on the candidate. |
| C35R8-E03 | PASS | `c35-r6-recovery.test.js`, R8 late response ID on initial, continuation and busy paths. |
| C35R8-E04 | PASS | R8 continuation plus R7 fixed response after a newer generation and R6 attribution controls. |
| C35R8-E05 | PASS | R8 matched comparison and R7 recovery cost inventory, including stale snapshots and the fixed-ID path. |
| C35R8-E06 | PASS | R7 ambiguity, corrupt ID, competing recovery and request identity controls. |
| C35R8-E07 | PASS | R8 Stop at recheck and R7 existing journal publication faults, disconnect and cancellation controls. |
| C35R8-E08 | PASS | R8 matched read/commit/Invocation counts, unchanged journal and cancelled Operation after reopening. |
| C35R8-E09 | PASS | `operation-store.test.js`, R8 held writer handle close with original snapshot and typed artifact receipt. |
| C35R8-E10 | PASS | R8 full and offset fetch with provenance and bytes. `context-chunks.test.js` covers multi-chunk paging. |
| C35R8-E11 | PASS | R8 restricted/closed/budget controls, C30 scoped legacy and retention cases and context range integrity regression. |
| C35R8-E12 | PASS | Held close, concurrent release, blocked peer acquisition and reacquisition in the R8 Store fixture. |
| C35R8-E13 | PASS | `host-acp.test.js`, accepted embedded image and real SDK session/load during release, exact bytes and ordered blocks. |
| C35R8-E14 | PASS | Held read across close, version change verification, matched writer cache I/O and existing cache integrity controls. |
| C35R8-E15 | PASS | Matched R7/R8 comparison with logical ACP counts and artifact I/O, handle, elapsed and process-memory samples. |
| C35R8-E16 | PASS | Full regression and pinned ACP capture, R6 projection and R4 retrieval comparisons. A283/A284 remain open. |
| C35R8-E17 | PASS | SDK Stop after final send starts permits the already initiated response. Exact replay and Operation remain unchanged. |
| C35R8-E18 | PASS | ACP and Store contract updates, changelog, roadmap, STATUS and this matrix. |
| C35R8-E19 | UNVERIFIED | Final regression, static, PTY, package and comparison results tracked in STATUS. |
| C35R8-E20 | UNVERIFIED | Requires all five successful workflows for the final pushed SHA. |
| C35R8-E21 | OPEN | Native SDK evidence and its limits are tracked independently. Zed and broader N35 acceptance remain unverified. |

## C36-R2 verification

R2 starts at `ea1c7c7ff572d92db77d5a55e15fdbda9c9c463a`. The unchanged supplied diagnostic produced 9 PASS / 8 FAIL / 0 SKIP on Node 24.21.0. The first 14 stock Application cases produced 6 PASS / 8 FAIL at baseline. The expanded candidate suite produced 19 PASS / 0 FAIL / 0 SKIP. The unpinned SDK protected-window case reproduced the missing previously available payload on the same baseline and passed on the candidate. Earlier R1, A285–A356, E01–E32, N36-01–21, A283/A284 and C35-F05 dispositions remain separately tracked.

| Criteria | Observed coverage | Outstanding |
|---|---|---|
| C36R2-T01–T05 | F01 in [Application tests](integration/c36r2-observation-dispatch.test.js): snapshot and LocalStateStore reopen, shared descriptor, independent payload eviction, rejected summary, successful publication through a summary. | Compound stop, conflicting generations and uncertain commits under summary rotation UNVERIFIED. |
| C36R2-T06–T10 | F02 in Application tests: 999/1000/1001 monotonic boundary, no callback, exact certainty/effect and Controller refusal with both preparation modes. | Adapter delay and deadline combined with native interruption or independent sibling work UNVERIFIED. |
| C36R2-T11–T14 | F03 in Application tests: old and new identities when live length is unchanged, live fetch and final canonical assessment reference. | Joint MCP replacement and repeated large-history rotation workload UNVERIFIED. |
| C36R2-T15–T20 | F04 and prior capture controls in the [ACP provider contract](contracts/acp-provider.test.js): real SDK traffic, live MCP publication and 740-update pressure, previous bodies and independent final retained. | Mixed protection with uncertain ACK and precise ±1 boundaries across simultaneous budgets UNVERIFIED. |
| C36R2-T21–T24 | F05 in Application tests: strict bound and intact totals at 300/400/500 bytes. T22 exercises actual Worker dispatch at the exact 104-byte marker, the exact 132-byte omission receipt, a one-byte shortfall and the next 20 budgets with an escaped Unicode ref. | Full mixed-input cutoff sweep and scale with retrieval grants, selected records and independent allocation measurements UNVERIFIED. |
| C36R2-T25–T28 | F06 in Application tests: colliding and distinct strings, position only and combined addresses. The [standalone attachment SDK contract](contracts/c36r1-attachments.test.js) verifies the original plus native image and resource at turns 1 and 3 for a string collision, with neither on turn 2. | Native collision with later follow-up and mixed resolver failures UNVERIFIED. |
| C36R2-T29–T31 | The T29 Application regression combines protected publication, rotation, corrected preflight, final evidence selection and LocalStateStore reopen. The individual admission and selection boundaries are covered above. | MCP proposal replacement in the T29 sequence and the combined T30–T31 lifecycle sequences remain UNVERIFIED. |
| C36R2-T32–T33 | Matched restored ACP wire comparison wired into Comparative checks. [Protected-window comparison](../scripts/c36r2-capture-comparison.mjs) reproduces baseline loss and samples Host RSS and CPU. | Full resource and quality workload matrix UNVERIFIED. |
| C36R2-T34–T36 | Focused Application and actual SDK tests, recorded in [engineering status](../docs/roadmap/STATUS.md#c36-r2-engineering-verification). | Independent review reproduced both T22 failures and the follow-up passes their stock regressions. Final SHA CI and complete native acceptance remain UNVERIFIED. |

## C36-R3 v2 verification

The R3 v2 baseline is `f193e1f708917f7dd70c731b3d283201789c5b16`. The supplied diagnostic covers F01–F06. Its 22 cases are auxiliary evidence to the SDK and Application tests.

| Criteria | Recorded boundary | Remaining verification |
|---|---|---|
| C36R3-T01–T04 | Baseline diagnostic 8 PASS / 14 FAIL, initial integrated candidate 22 PASS / 0 FAIL. Actual CLI and SDK controls check the final callback and zero prompt delivery on deadline and revoke. R2 pins the monotonic deadline boundary. | Full cross-transport clock matrix UNVERIFIED. |
| C36R3-T05–T07 | Pre-send admission and existing restore cancellation controls. Native cancellation during active Controller and Worker prompts is exercised with an SDK peer. | Compound adjacent Worker, late reply and cause-precedence cases UNVERIFIED. |
| C36R3-T08–T13 | Stock loopback MCP covers positive Worker selection, rotation refusal with a precise reason, and replacement by canonical ref. The Worker receives the exact selected body and zero colliding attachments. R2 stock tests exercise original text and attachment transport. | Broader scoped read surfaces and reopened-store collision cases UNVERIFIED. |
| C36R3-T14–T17 | Stock ACP SDK rejection preserves a previously accepted body. The valid-update control evicts it and records FIFO coverage. The protected-window case retains its earlier SDK coverage. | Simultaneous exact bounds and uncertain publication combinations UNVERIFIED. |
| C36R3-T18–T19 | Attachment resolver tests record the affected ref and cover cancellation with a late rejection. | Complete provider-wire and mixed blocking causes UNVERIFIED. |
| C36R3-T20–T25 | Existing SDK continuation and independent scope controls plus the R3 outer ACP Stop tests. | Full compound cases and installed-provider R3 acceptance UNVERIFIED. |
| C36R3-T26–T30 | See [R3 engineering status](../docs/roadmap/STATUS.md#c36-r3-v2-engineering-verification) for exact diagnostic, remote regression, comparison and release evidence. | Complete capture and handoff resource coverage UNVERIFIED. |
| C36R3-T31, T33, T37, T41 | [Outer ACP SDK tests](integration/host-acp.test.js) exercise active Controller Stop, active Worker Stop, Stop with acknowledged close after end-turn, and reopen after both acknowledged and refused close. | Pending proposal combined with Stop and all restart/recovery permutations UNVERIFIED. |
| C36R3-T34 | Outer ACP SDK test stops two consecutive Controller attempts during initialization. Both attempts send zero prompts and the third turn resumes the original session. Exact R2 starts a fresh session in the same test. | Remaining local dispatch and provider-contact interleavings UNVERIFIED. |
| C36R3-T32 | Outer ACP SDK Stop during a restored prompt retains the same binding using negotiated resume and load-only routes. The load-only case restarts the Host before the follow-up. | Installed-provider load-only behavior UNVERIFIED. |
| C36R3-T35–T36, T39, T42, T44–T45 | Existing cancellation, replay and recovery controls apply to their tested boundaries. | Dedicated R3 phase, race, Store failure, stale-stop and context-cost combinations UNVERIFIED. |
| C36R3-T43 | [ProviderPort Store-reopen tests](integration/c36r3-stop-release.test.js) verify reuse within the same authority and exclusion after an authority change. | Full cancellation-reason and stale-request matrix UNVERIFIED. |
| C36R3-T38, T40 | Controlled ProviderPort release after local grace, unrelated progress, cancellable waiting and one correlated receipt with unchanged old outcome. | Native late close, stale route permutations and Store faults UNVERIFIED. |
| C36R3-T46 | [OpenCode with headless ACP](../docs/roadmap/NATIVE_ACCEPTANCE.md#c36-r3-v2-stop-and-restart) observed confirmed Controller cancellation and release, same-session reuse and exact persisted recall both immediately and after RO restart. | Installed-provider Worker Stop, Zed and Codex ACP remain UNVERIFIED. |


## C36-R4 verification

Baseline `a730201da6977c61a09a02f2fe3b2371522c4719`. The unchanged R2 diagnostic passed 22/22 and the unchanged R3 diagnostic reproduced 11 failures with 7 passing controls and no skips.

| Cases | Current evidence |
| --- | --- |
| T01–T02 | Exact baseline diagnostics executed unchanged. |
| T03–T09 | Deterministic ProviderPort cases exercise late release after active and completed prompts, cancellable follow-up and neighboring progress. [T08](integration/c36r3-stop-release.test.js) verifies the detached cleanup callback through pre-rename and lost-ACK faults, followed by separate-process reopen and reuse. Compound installed-provider cases remain UNVERIFIED. |
| T10–T13 | [Core](core/c36r4-core.test.js) checks both confirmation orders, duplicate identities, rejection and UTF-8 bounds. [Disk-backed fault tests](integration/c36r4-core-store.test.js) check a late receipt with failures before and after rename. |
| T14–T20 | The unchanged six-case capture diagnostic passes. The [SDK contract](contracts/acp-provider.test.js) advances the clock after FIFO planning. The [Application transaction tests](integration/c36r4-observation-rotation.test.js) reject the entire plan if either position contains a protected body. Sparse plans are rejected without mutation and an incomplete hybrid hook set retains bounded prefix capture. Simultaneous exact boundaries and uncertain publication combined with rotation remain UNVERIFIED. |
| T21–T25 | Core and disk-backed tests reopen across same-grant Stop, changed-grant finished continuation and late release. Legacy snapshots with and without a route witness are covered. |
| T26–T30 | [Loopback proposal tests](integration/c36r3-references.test.js) cover alias and canonical collision, access-only selection, independent attachment and correction across rotation. Compound restart remains UNVERIFIED. |
| T31–T33 | The unchanged diagnostic and [ACP wire tests](integration/c36r4-attachment-admission.test.js) cover resolver failure, deadline at 999/1000/1001 ms and revocation. Installed-provider Stop during resolution remains UNVERIFIED. |
| T34–T40 | Independent integrated review completed and its findings have dedicated regressions. See [engineering verification](../docs/roadmap/STATUS.md#c36-r4-engineering-verification) and [native acceptance](../docs/roadmap/NATIVE_ACCEPTANCE.md#c36-r4-controller-stop-rerun). Composite Stop/capture resource and installed-provider coverage remain partial. |

## C36-R5 verification

Implementation baseline `9fdefb473a1d01b2717f36d480a47f1844cd256b`. Earlier C36 and C35 obligations retain their own evidence.

| Criterion | Status | Evidence and remaining check |
|---|---|---|
| C36R5-T01 | PASS | Unchanged external suites reached the intended barriers on R4. R2 22/22, R3 18/18, R4 17/24 with the expected seven failures. |
| C36R5-T02 | PASS | Stock RED/GREEN covers all five defects with separate controls. The terminal tool case uses an actual SDK subprocess. |
| C36R5-T03 | PASS | Controlled grace, close, then successful Stop commit. Separate-process reopen finds one binding, a sent completed outcome and no accepted old Decision. |
| C36R5-T04 | PASS | Real two-second grace reproduces the same loss on R4 and resumes the binding on R5 after reopen. |
| C36R5-T05 | PARTIAL | Late and prompt-ended close controls pass. Exercise the other Store, grace and close permutations with explicit barriers to rule out omission or duplicate receipt. |
| C36R5-T06 | PARTIAL | Stop failure before publication and lost ACK preserve distinct outcomes. Release faults pass separately. Combine writer conflict and repeated Stop to verify the acknowledged revision and reuse decision. |
| C36R5-T07 | PARTIAL | Cancelled wait and neighboring work pass. Test waiting deadline and both slot limits to verify zero late dispatch and bounded resource retention. |
| C36R5-T08 | PARTIAL | Rejected close and reopen take the fresh route. Exercise late acknowledgement after route change, shutdown and revoke to check old-owner fencing. |
| C36R5-T09 | PARTIAL | Same- and changed-grant reopen controls pass. Run the full A/B/A sequence with Stops and legacy routes to verify all ownership boundaries. |
| C36R5-T10 | PARTIAL | Outer ACP SDK exercises active Controller, Worker, close and early Stop. Add barriers for permission and pending proposal to verify those phases. |
| C36R5-T11 | PASS | SDK completed-before/after-cancel controls preserve exactly one in-progress and terminal observation after reopen, with the Operation cancelled. |
| C36R5-T12 | PARTIAL | Actual SDK Controller reports completed and failed before the prompt response. Add mixed concurrent tool reports and a Worker to verify their correlation and ordering. |
| C36R5-T13 | PARTIAL | After Stop the tested tool bridge denies calls and the next native owner is separate. Exercise stale packets after detach and each independent deadline or revoke boundary. |
| C36R5-T14 | PARTIAL | Protected and sparse rotation plans and missing callbacks have regression coverage. Test all nonempty, conflicting and full-window late plans under Stop to confirm unchanged retained records. |
| C36R5-T15 | PARTIAL | All six unchanged R3 deadline capture controls pass. Exercise independently counted Unicode, metadata and record-count edges to verify exact loss accounting at the joint limits. |
| C36R5-T16 | PARTIAL | The 740-update protected-window control passes. Hold the publication ACK through rotation and Stop, then reopen to verify the protected body and summary under an uncertain commit. |
| C36R5-T17 | PARTIAL | Actual SDK late terminal evidence survives outcome and reopen. Fault the late flush on both sides of publication and compare canonical refs through retry. |
| C36R5-T18 | PASS | Four archived receipt cases pass. Fresh-ID retry stays at revision 4 with one body. A new fact commits at revision 5. |
| C36R5-T19 | PASS | Stock Core tests compare normal and stopped outcomes, envelope retries, registered observations and snapshot round-trip. |
| C36R5-T20 | PASS | Both receipt orders accept one binding and reject conflicts. Changed content under an existing observation or event identity is rejected. |
| C36R5-T21 | PASS | Stock Core test adds a confirmed late fact to an unknown outcome and preserves the earlier observation and knowledge references. The late-body collision regression rejects request and Finding refs before snapshot encoding. |
| C36R5-T22 | PASS | Stock Core tests exercise addressed generation, wrong operation and role, missing dispatch, invalid Stop, and UTF-8 binding boundaries. |
| C36R5-T23 | PASS | LocalStateStore tests inject faults before rename and after visibility, then retry and reopen. Application test confirms a visible receipt with one dispatch and one retained body. |
| C36R5-T24 | PASS | Loopback coverage verifies retained canonical selection and rejects a canonical source switch after rotation. Prior alias scope controls also pass. |
| C36R5-T25 | PARTIAL | Handoff tests select request, follow-up and Finding records over colliding standalone attachments. Exercise the full matrix with actual resolver calls and Worker provider input. |
| C36R5-T26 | PARTIAL | Descriptor rotation and late same-address appearance are tested. Isolate payload-only loss and multiple rotations across submission, finalization and admission to confirm source stability. |
| C36R5-T27 | PASS | Two registered replacements from the selected lineage choose the latest aliased source. Cloned final intent dispatches the new body once without the same-address attachment. A by-value ProviderPort declaration without a proposal ref preserves the source check under rotation. |
| C36R5-T28 | PARTIAL | Direct handoff and existing text and Decision controls run without preflight. Repeat both collision classes through every declaration transport to confirm parity. |
| C36R5-T29 | PARTIAL | Handoff refuses a post-admission source switch. Stop a separate process at the accepted-Decision barrier and recover to verify the same request identity and source. |
| C36R5-T30 | PARTIAL | Scope and access-only regressions pass. Repeat list, batched fetch, filters, ranges and related records with colliding sources to rule out cross-scope metadata. |
| C36R5-T31 | PARTIAL | ProviderPort attachments and existing ordered ACP controls pass. Verify the actual Worker resolver count, native blocks and refusal boundaries in one harness. |
| C36R5-T32 | PASS | Unchanged R2 and R3 suites pass, with original reread, attachment collision, handoff bounds and one-time delivery controls. |
| C36R5-T33 | PARTIAL | SDK end-to-end Stop, terminal update, close, Store reopen and one resumed prompt pass. Combine release ACK retry with delayed Stop, and Worker replacement with active Stop and concurrent cleanup. |
| C36R5-T34 | PASS | Unchanged suites pass 64/64. The standard regression workflow covers foundation, Core, contracts, integration, acceptance and Linux PTY. Distribution covers the package and Nix. |
| C36R5-T35 | PARTIAL | Matched wire and capture samples complete equal work. Handoff outputs match for 5,604 small and 60 large cases. Isolate phase costs, mixed reference resolution, peer peak memory and physical I/O for attribution. |
| C36R5-T36 | PARTIAL | Actual SDK records cancel, terminal update, prompt response, close and resume with LocalStateStore reopen. Observe Worker replacement blocks at the native receiver and exercise unavailable route and bridge controls together. |
| C36R5-T37 | PARTIAL | OpenCode Controller Stop and restart verified with HTTP MCP enabled and disabled, and active Worker Stop with HTTP MCP. Zed UI, a second authorized ACP provider and installed-provider terminal-update ordering need distinct probes. |
| C36R5-T38 | PASS | Independent review at `d9a2748` reproduced two defects. Both were reproduced in stock tests, fixed, and rerun with the integrated R5 suite. See engineering verification. |
| C36R5-T39 | PASS | All five push workflows succeeded on the production checkpoint. Exact runs are recorded under engineering verification. |
| C36R5-T40 | PARTIAL | Engineering handoff separates implementation, integration and native evidence and records outstanding subcases. |

See [engineering verification](../docs/roadmap/STATUS.md#c36-r5-engineering-verification) for revisions, commands, counts and resource samples.

## C36-R7 verification

Implementation baseline `9d462ef644d887d2f957f379bfc87effb85760bb`. The [engineering checkpoint](../docs/roadmap/STATUS.md#c36-r7-engineering-verification) records command scope and the distinction between fixture and installed-provider evidence.

| Criterion | Status | Evidence and remaining coverage |
| --- | --- | --- |
| C36R7-T01 | PASS | Local and remote started at the pinned SHA. Catalog Workers split sessions, addresses and Worker handoff. The Controller integrated CI and shared files. |
| C36R7-T02 | PASS | Separate unchanged archive suites reproduced 147 passes and the ten named failures, with no skips. |
| C36R7-T03 | PASS | Stock Controller ownership, explicit history and Core address tests reproduce F01–F03 on the baseline. F04–F06 have separate metadata, handoff and comparison checks. |
| C36R7-T04 | PASS | Stock Stop schedules cross dispatch commit at 999/1001 ms with one and two slots and only one invoke. |
| C36R7-T05 | PASS | Timer and no-timer schedules check reserve, open, dispatch, invoke, close and binding after reopen. SDK receiver tests count native prompts separately. |
| C36R7-T06 | PASS | Unchanged real-timer R6 cases check expiry during delayed acknowledgement and the normal control. |
| C36R7-T07 | PASS | Stock ordinary continuation verifies two local omissions, Store reopen and a newly released B superseding A. |
| C36R7-T08 | PASS | Adapter-returned deadline, thrown exception and unknown effect preserve the ownership barrier. |
| C36R7-T09 | PASS | Core route and authority controls, separate Operation and Worker controls, no release, revocation, shutdown and cancelled Decision checks. |
| C36R7-T10 | PARTIAL | Store faults cover visible outcomes, failed acknowledgements, CAS and dispatch without outcome. An abrupt OS-level crash at the exact commit boundary remains unverified. |
| C36R7-T11 | PASS (historical scope) | Core and decoder rejected forged proof, wrong provenance, incompatible receipt and prior in-flight publication in the recorded R7 controls. R8 review reproduced gaps for additional execution evidence and contradictions later in the journal. See C36R8-T19–T25. |
| C36R7-T12 | PARTIAL | Stock R6 and R7 cases cover reserve, open, deadlines, slot pressure and timer cleanup. The full parallel-chat timing and writer combinations remain unverified. |
| C36R7-T13 | PASS | SDK peer sees two prompts, the due literals once each and resume/load/fallback before the second prompt. Stock clarification checks preserve the due inputs. |
| C36R7-T14 | PASS | 16 KiB pressure, prior fetch and exact Finding selection with independent standalone attachment. |
| C36R7-T15 | PARTIAL | Exact initial skill body and ref verified under pressure. Continued-skill delivery under the same pressure remains unverified. |
| C36R7-T16 | PARTIAL | Existing original-plus-attachment and journal position controls pass. Per-entity and budget combinations remain unverified. |
| C36R7-T17 | PARTIAL | Separate range, position and ordered content controls pass in the unchanged suites. The complete mixed request remains unverified. |
| C36R7-T18 | PASS | Budget errors and legacy ambiguity retain coverage. A late receipt during open uses the acknowledged revision. Ambiguous ordered links are excluded by string and position. |
| C36R7-T19 | PARTIAL | SDK Worker and ordered receiver controls pass. Matched Controller pressure and restart with and without MCP remain unverified. |
| C36R7-T20 | PARTIAL | Existing SDK Worker receiver and source checks cover mixed, replacement, colliding Findings and exact ordered payload. Full access-only and resolver cross-product remains unverified. |
| C36R7-T21 | PASS | Core refuses both late pointers at revision 4 and allows a safe revision 5. Unchanged Core cases pass. |
| C36R7-T22 | PARTIAL | Reverse ownership and intra-event controls pass. All later-user modalities and publication/outcome combinations remain unverified. |
| C36R7-T23 | PASS | Mixed fresh and conflicting refs are rejected atomically by the reducer. |
| C36R7-T24 | PASS | Existing R6 pointer/body, late receipt and release duplicate controls pass. |
| C36R7-T25 | PASS | Baseline-created ambiguous snapshots reopen, preserve ambiguity and permit a safe write. Existing corruption controls pass. |
| C36R7-T26 | PARTIAL | Unchanged normalization and standalone-collision tests and SDK Worker controls pass. The complete Controller/Worker cross-product remains unverified. |
| C36R7-T27 | PASS | Invocation reports the remaining finite budget after cleanup. Ordinary configured metadata, null and owner-signal cancellation remain supported. |
| C36R7-T28 | PASS | Port tests cover fractional positive remainder, 1 ms, exact expiry, early callback, open and reservation cost, null and longer than cleanup grace. |
| C36R7-T29 | PASS | Unchanged comparator and supplementary handoff shapes run on matched Node 24.21.0 roots. See the engineering checkpoint for label mapping. |
| C36R7-T30 | PASS | Tail admission avoids one redundant projection. Deferred, late replacement, ambiguity and access-only controls preserve source identity. |
| C36R7-T31 | PASS | Comparative workflow includes `--r6`. Historical R5/R6 and candidate R5/R7 are separately identified. |
| C36R7-T32 | PASS | `--r7` pins the R6 starting SHA and compares against the checkout under matching locks. |
| C36R7-T33 | PARTIAL | Matched ACP comparisons cover restored 1- and 10-turn workloads. Exact final branch and workflow evidence is tracked with the handoff. |
| C36R7-T34 | PARTIAL | SDK Stop and reopen, late status capture, selection and Worker delivery have controlled evidence. The full combined sequences across those boundaries remain unverified. |
| C36R7-T35 | PARTIAL | All 157 unchanged checks and full local regression passed on the integrated tree. Exact final CI is tracked separately. |
| C36R7-T36 | PARTIAL | SDK peer and installed OpenCode results are tracked separately in [native acceptance](../docs/roadmap/NATIVE_ACCEPTANCE.md#c36-r7-controller-continuity). Zed UI and installed-provider deadline and history-pressure cases remain unverified. |
| C36R7-T37 | PASS | Independent review reproduced four integration issues. Focused regressions cover the fixes. |
| C36R7-T38 | PASS | Subject contracts, changelog, decisions, plan, status, native evidence and the single matrix are updated. |
| C36R7-T39 | PASS | All five R7 push workflows completed successfully at `261aa0f9f7915cc33783d00b3b01c34a9154c346`. See the R7 engineering status for job and run provenance. |
| C36R7-T40 | PARTIAL | Engineering handoff includes exact verification and documented gaps. |

R7 extends C36R6-T03–T09 with the acknowledged-dispatch refusal, conservative replay and remaining-budget controls. It extends T16–T21 with new user-address admission and legacy replay, and T22–T28 with explicit selection under pressure. T32 installed-provider verification, T33 comparative resource scope and T34–T36 exact-SHA handoff remain separately tracked. Historical R6 statuses below describe the evidence at that checkpoint.

## C36-R6 verification

Implementation baseline `8acb2df67f1ad53c1496689400edf9ec8d9b69f5`. C36-R6 covers the four R5 review findings without changing the existing Stop contract. Commands and checked revisions are recorded under [engineering verification](../docs/roadmap/STATUS.md#c36-r6-engineering-verification).

| Criterion | Status | Evidence and remaining check |
|---|---|---|
| C36R6-T01 | PASS | Clean baseline and remote branch matched before development. Node 24.21.0 used for the diagnostics. |
| C36R6-T02 | PASS | Untouched R2/R3/R4 passed 22/18/24. Untouched R5 yielded 18 PASS and the expected 11 FAIL on the baseline, then 29 PASS after integration. |
| C36R6-T03 | PASS | [Stock Stop matrix](integration/c36r6-stop-wait.test.js) releases at 999 ms with one or two slots, resumes the binding and receives a 1 ms execution budget. |
| C36R6-T04 | PASS | Release-first at 1000 and 1001 ms produces technical waiting with no new attempt, open, dispatch or call. |
| C36R6-T05 | PASS | Timer-first with one and two slots confirms the distinct resource and deadline outcomes. An early timer wake preserves the actual remaining time. |
| C36R6-T06 | PASS | Each expired case retains the second input and reuses the confirmed binding after LocalStateStore reopen. |
| C36R6-T07 | PASS | Real 160 ms wait confirms zero additional opens before release. Controlled null and 2500 ms cases preserve the appropriate remaining budget. |
| C36R6-T08 | PARTIAL | Reservation commit crossing the deadline produces a not-sent outcome without open or dispatch, and reopen preserves the earlier binding. Existing stopped waiter, delayed acknowledgement and independent Operation controls plus the new expiry matrix. Verify shutdown, generation change and invocation-budget exhaustion in a combined schedule. |
| C36R6-T09 | PARTIAL | Prior Stock Stop, authority and lifecycle regressions exercise refusal and reuse. Native route switches during an expired wait remain to be exercised. |
| C36R6-T10 | PASS | [SDK saturation test](integration/c36r5-acp-terminal.test.js) verifies the exact native tool through cancel and LocalStateStore reopen. Untouched full-before and full-after controls pass. |
| C36R6-T11 | PASS | The unchanged diagnostic and the stock ACP SDK Worker regression preserve the failed second tool and completed first tool after cancel, in order. LocalStateStore reopens the cancelled operation with 136 tool records. The exact R5 archive retained 135. |
| C36R6-T12 | PARTIAL | Exact long identifiers, retained descriptors and an accepted identity surviving descriptor rotation are covered. Exercise multibyte saturation, metadata-only start and payload eviction together. |
| C36R6-T13 | PARTIAL | Unrelated terminal IDs and post-Stop tool execution are rejected on tested paths. Exercise deadline, wrong session and post-window notifications together. |
| C36R6-T14 | PARTIAL | Metadata-only and omission controls pass. Exercise protected records at simultaneous exact limits with independent byte counts. |
| C36R6-T15 | PARTIAL | SDK and LocalStateStore cover the saturated Controller. Repeat with prefix capture and consecutive calls reusing native IDs. |
| C36R6-T16 | PASS | [Core and Store regressions](integration/c36r6-core-store.test.js) reject both reserved context pointers before revision advancement. |
| C36R6-T17 | PASS | The same-address own observation and a fresh pointer both commit through revision five and reopen. |
| C36R6-T18 | PASS | [Core regressions](core/c36r6-core.test.js) cover owned bodies, pointers, publications and durable standalone identities. The Store fixture checks normal ProviderPort namespacing. |
| C36R6-T19 | PASS | Both registration orders and mixed receipts reject collisions atomically. |
| C36R6-T20 | PASS | Exact and reissued reports remain idempotent, and compatible release and new facts still commit. |
| C36R6-T21 | PASS | LocalStateStore tests check each accepted prefix, CAS, reopen and continued writes after rejection. |
| C36R6-T22 | PARTIAL | [Worker receiver tests](integration/c36r6-worker-receiver.test.js) verify the selected skill body and zero standalone resolver calls. Confirm all no-MCP variants. |
| C36R6-T23 | PARTIAL | The SDK receiver sees the selected ordered link once and the unrelated standalone descriptor and resolver zero times. The assertion does not establish position relative to adjacent text or native blocks. |
| C36R6-T24 | PARTIAL | Unchanged MCP and SDK control cases cover independent standalone attachments, ordered links and historical selections. Exercise mixed real SDK selections in one Worker. |
| C36R6-T25 | PARTIAL | Access-only and inline controls run. Repeat filtered/batched context reads with a colliding native address. |
| C36R6-T26 | PARTIAL | [Source regressions](integration/c36r6-worker-source.test.js) reject protected-source substitution and ambiguous history. Repeat over a process restart and delayed dispatch. |
| C36R6-T27 | PARTIAL | Actual MCP replacement and live rotation suites exercise exact selected addresses. Separate receiver controls verify a same-proposal Finding and a Finding published during the turn. Combine a late ordered collision with correction. |
| C36R6-T28 | PARTIAL | Actual SDK and HTTP MCP receiver checks assert delivered blocks and resolver suppression. Add unavailable format and Controller reread in the same run. |
| C36R6-T29 | PARTIAL | Controlled Stop, late status, store reopen and Worker source cases establish individual boundaries. Combined schedules remain unverified. |
| C36R6-T30 | PARTIAL | The four untouched suites pass. See engineering verification for final standard and distribution checks. |
| C36R6-T31 | PARTIAL | Matched wire comparison runs independently of physical I/O, isolated peer peak and joint Stop phase attribution. |
| C36R6-T32 | PARTIAL | Installed OpenCode text and HTTP MCP Controller Stop and restart checks passed on the recorded checkpoint. See native acceptance for scope. |
| C36R6-T33 | PASS | Independent review of d839cb1 found reservation-write expiry and descriptor-rotation loss. The new controlled Store and SDK regressions reproduced both on dec9d87 and pass with the fixes. T23 remains partial. |
| C36R6-T34 | PARTIAL | Normative contracts and active plan updated. Verification records follow the checked revisions. |
| C36R6-T35 | UNVERIFIED | Requires five successful push workflows on the final SHA. |
| C36R6-T36 | UNVERIFIED | Final engineering handoff follows verification of the final SHA. |

R6 adds evidence to the expiry portion of C36R5-T07, saturation and exact correlation portions of C36R5-T11–T15, pointer ownership portion of C36R5-T21/T23, and skill/link receiver portions of C36R5-T25–T32. The other subcases retain their earlier status.


## C36-R8 verification

Baseline `261aa0f9f7915cc33783d00b3b01c34a9154c346`. R7-T07–T13 feed ownership and recovery (R8-T18–T27). R7-T14–T26 feed alias selection and ordered bytes (R8-T04–T17). R7-T27–T36 feed the integration and measurements (R8-T28–T36). R8-T39 separately checks the new revision.

| Criterion | Status | Evidence or remaining coverage |
| --- | --- | --- |
| C36R8-T01 | PASS | Local and remote matched the baseline. Catalog Workers split history, bytes and ownership/replay. The Controller resumed integration after provider limits interrupted the Workers. |
| C36R8-T02 | PASS | Archive checksums and names were verified. Exact R7 reproduced 193 passes and all 33 expected failures, with zero skips. |
| C36R8-T03 | PASS | Stock R7 history, attachment and ownership reproductions distinguish the functional failures from controls. R8 regression tests cover selection, payload bytes and contradiction. |
| C36R8-T04 | PASS | `c36r8-history.test.js` covers both alias orders, both sizes and both attachment modes at 16 KiB, with single-address controls. |
| C36R8-T05 | PASS | Stock history checks cover string and positional selectors, offset zero, byte ranges, out-of-range reason, UTF-8 and directory/work-map cursors. |
| C36R8-T06 | PARTIAL | Decision and published Findings, user and skill records, observations, independent equal bodies and long refs covered. Full selector-by-source combinations remain unverified. |
| C36R8-T07 | PARTIAL | Stock C29 and R8 history checks cover sufficient, exact and exhausted budgets, final excerpts and omissions, and a simultaneous directory and work map. The complete combination matrix is unverified. |
| C36R8-T08 | PARTIAL | R7 history regression covers receipt during open and legacy ambiguity. R8 uses the acknowledged dispatch prefix. The replaced-pointer regression resolved 32 positions with zero additional prefix copies after review, compared with 32 before. The complete late pointer/body and wire combination is unverified. |
| C36R8-T09 | PASS | R8 checks initial and continued skill bodies and exact positions with 16 additional Findings. |
| C36R8-T10 | PASS | The 26 external history checks and SDK text and HTTP MCP prompts passed. The SDK tests verify exact Finding counts and independent standalone selection by string versus position. |
| C36R8-T11 | PASS | `c36r8-user-bytes.test.js` covers Store bytes and ACP block rendering for image, audio and resource with standalone collisions, and link control. |
| C36R8-T12 | PARTIAL | Stock collision and noncollision controls cover all four types in ACP rendering and multibyte resource bytes. The new SDK peer exercises embedded resource delivery. Other modalities were not rerun through the new SDK peer. |
| C36R8-T13 | PARTIAL | External ref and position controls pass after primary delivery. Historical byte selection after a separate reopen for each modality is unverified. |
| C36R8-T14 | PARTIAL | Stock history checks combine ranges and history. SDK delivery checks combine Findings, a positional ordered block and a standalone name. Full mixed-input projection and renumbering coverage remains unverified. |
| C36R8-T15 | PARTIAL | Existing ACP controls cover unavailable modalities and payloads. A deliberately unavailable artifact combined with cancellation during its read and pressure remains unverified. |
| C36R8-T16 | PARTIAL | Invocation owner tests preserve the admitted artifact and membership when adapter-visible descriptors change. Existing Worker receiver, source and scope regressions cover authorization. The full replacement and deferred cross-product with byte-owner collisions is unverified. |
| C36R8-T17 | PASS | Unchanged external ACP block and ProviderPort controls, R7 address tests, legacy ambiguity and reopen regression. |
| C36R8-T18 | PARTIAL | R7 Controller ownership fixtures and R8 Core validate clean chains and release across Stop and reopen. The complete ordinary/Stop pattern across two local refusals on a native peer is unverified. |
| C36R8-T19 | PASS | R8 ownership checks exercise invalid primary receipt fields atomically in the reducer and decoder, and distinguish neutral Host transport evidence. |
| C36R8-T20 | PARTIAL | Core tests exercise late observations, usage, pointers and outcome conflict, preserve the authoritative outcome and recheck decoding. Disk reopen and next SDK dispatch are covered for the controlled sent/confirmed case. The other variants were not all driven through disk. |
| C36R8-T21 | PASS | R8 ownership tests cover interruption before, during and after C, conflict of C itself, subsequent neutral evidence and independent D. |
| C36R8-T22 | PARTIAL | R8 ownership checks neutral, repeated and unrelated reports. Stock isolation controls cover other operations independently. Simultaneous two-chat execution with a conflicting receipt was not exercised as one case. |
| C36R8-T23 | PARTIAL | R7 ownership and R6 external controls cover the real invocation boundary, cleanup and no revival from an adapter's not-sent outcome. Full provider failure cross-product is unverified. |
| C36R8-T24 | PARTIAL | Existing authority/configuration/route and stop/recovery regressions plus R8 unrelated Worker controls cover route barriers. All combination cases are unverified. |
| C36R8-T25 | PARTIAL | Actual R7 clean, contradictory, and pre-C fixtures decode. Invalid source fails. Safe new writes survive serialization and the controlled contradiction survives LocalStateStore reopen. A captured independent R6 snapshot is unverified. |
| C36R8-T26 | PARTIAL | Existing Store acknowledgment, CAS and orphan fixtures cover failure schedules. A full R8 process-crash schedule with a conflicting chain remains unverified. |
| C36R8-T27 | PASS | External ownership cases and stock SDK tests cover clean resume/load/fallback and new session after controlled contradiction and Store reopen. |
| C36R8-T28 | UNVERIFIED | Matched archived replay runs and samples belong in the final handoff. |
| C36R8-T29 | PASS | The decoder consumes its already validated forward prefix and reuses per-dispatch facts. Late contradictions affect a shared release without walking earlier dispatches. |
| C36R8-T30 | PASS | Instrumented test counts indexed visits with and without markers on clean and broken chains, and checks live and replay decisions at successive prefixes. |
| C36R8-T31 | PARTIAL | Fixture replay covers clean and broken chains and multiple sources. Peak-memory and matched handoff results belong in the final handoff. |
| C36R8-T32 | PARTIAL | SDK, Store, history and Worker regression cover components of the integration flows. Full simultaneous Stop/Worker and installed-provider compaction flows remain unverified. |
| C36R8-T33 | PARTIAL | All 226 unchanged external checks passed on the integrated worktree. Exact candidate regression and archive records belong in the final handoff. |
| C36R8-T34 | PARTIAL | SDK ownership and byte probes complement the archive. Matched clean-SHA wire evidence belongs in the final handoff. |
| C36R8-T35 | PARTIAL | OpenCode disposable probes available. Zed UI, independent second authenticated provider, and final native scenario coverage are tracked separately. |
| C36R8-T36 | PASS | The independent catalog reviewer reproduced mutable payload descriptors and repeated projection for replaced pointers. Both have stock RED/GREEN regressions. Final verification provenance is recorded in the engineering handoff. |
| C36R8-T37 | PARTIAL | Normative contracts, decision, changelog, plan and matrix updated. Final status and native probe provenance follow verification. |
| C36R8-T38 | PASS | This matrix maps every R8 criterion to evidence or a gap and links the preceding R7 boundaries. |
| C36R8-T39 | UNVERIFIED | Five push runs and required jobs must succeed on the final SHA. |
| C36R8-T40 | UNVERIFIED | Final Russian engineering handoff after verification. |

## C36-R9 verification

C36.5–C36.11 and A306–A324, A327–A339, A344–A356 carry forward. R9 selected history, ordered replay, ownership and resource checks extend C36R8-T13, T19, T25 and T28. Evidence here identifies the test boundary. Candidate measurements only cover the checkout used for the recorded run.

| Criterion | Status | Evidence or remaining scenario |
|---|---|---|
| C36R9-T01 | PASS | Clean local and remote baseline agreed. The kit verified its hashes. Node, Nix, pinned ACP SDK and four Catalog assignments are recorded in STATUS. |
| C36R9-T02 | PASS | Untouched archive baseline matched 264/295 and the exact failure manifest. Revised routing matched 262/295 and its own 33-name RED manifest. Baseline context reproduced the missing-session wait. |
| C36R9-T03 | PASS | The archive TAP and five-series diagnostic are separate from managed SDK and native provider evidence. |
| C36R9-T04 | PARTIAL | Stock tests exercise core, context, replay ownership and ACP setup. Complete stock RED for presentation and every boundary remains open. |
| C36R9-T05 | PARTIAL | Archive default-budget Worker Finding tests pass in all selector forms. Permanent application and peer coverage exercise the same behavior. |
| C36R9-T06 | PARTIAL | Published and long-ID Finding controls pass in the archive. Full selector cross-product with equal values and separate owners remains open. |
| C36R9-T07 | PARTIAL | Permanent tests exercise the exact budget and ±1 byte with UTF-8, quotes, backslashes and a distinct selected body. Multi-category pressure and additional encoding combinations remain open. |
| C36R9-T08 | PARTIAL | Existing range, pagination and user-byte collision regression plus ordinary selection coverage. Full mixed-request matrix remains open. |
| C36R9-T09 | PARTIAL | Revised archive passes ACP text and MCP cases. Full CLI wrapper parity remains open. |
| C36R9-T10 | PARTIAL | Five-series context diagnostic includes resumed, fresh and fallback. Combined correction and all pressure controls remain open. |
| C36R9-T11 | PARTIAL | Eight archive historical attachment checks and outer typed replay in both display modes pass. A colliding standalone attachment in the same reopened outer chat remains open. |
| C36R9-T12 | PARTIAL | Archive covers typed blocks with conflicting standalone refs. Full mixed ordering and ownership constraints remain open. |
| C36R9-T13 | PARTIAL | Replay-owner regressions cover malformed or non-owner selections. An outer SDK probe reports an unavailable image for both missing and digest-mismatched artifacts, with the scoped Operation unchanged. The full mixed-modality corruption matrix remains open. |
| C36R9-T14 | PARTIAL | The outer SDK regression cancels a blocked load by RPC ID, observes no further replay updates, completes an unrelated chat and reloads unchanged history. A separate probe holds the artifact read itself. The combined cancellation, quota and modality-refusal case remains open. |
| C36R9-T15 | PASS | The outer SDK inline and notices regressions reopen the Store, replay ordered typed content, compare populated scoped snapshots before and after session/load and observe no provider traffic or readiness event until the next prompt. |
| C36R9-T16 | PASS | The revised archive validates all seven R7 cases and the expected eligible/poisoned release state. |
| C36R9-T17 | PARTIAL | The archive loads all seven R7 files through LocalStateStore. The full OperationStore write-and-reopen sequence across both older encodings remains open. |
| C36R9-T18 | PARTIAL | Existing and amended R8 reducer and decoder controls preserve primary non-transfer rejection and historical reuse fencing. Full malformed marker combinations remain open. |
| C36R9-T19 | PARTIAL | Core covers late evidence and ownership interruption. The full ordered two-chat Store schedule remains open. |
| C36R9-T20 | PARTIAL | Matched replay at 2,000 markers retains single-pass indexed ownership. All malformed-history controls and peak memory remain open. |
| C36R9-T21 | PARTIAL | Revised archive covers compatible profile changes, with and without Stop. Full profile/model selection through native UI remains separate. |
| C36R9-T22 | PARTIAL | Managed peers and prior-run Store regressions exercise Stop and recovery. Stop during Worker with the new profile and outer replay remains open as one scenario. |
| C36R9-T23 | PARTIAL | Existing route barriers and cwd checks. Two parallel chats reusing equal opaque native IDs remain open. |
| C36R9-T24 | PARTIAL | Current attempt bindings and managed peer stale MCP isolation. The composed managed probe selects open/allow on the first profile, then confirms safe/deny and a fresh permission request on the same native binding after Stop. Native-provider standing grants remain open. |
| C36R9-T25 | PARTIAL | The managed peer exercises selection refusal, stale readback and model changes caused by later effort configuration. Real provider-specific settings remain separate. |
| C36R9-T26 | PARTIAL | Core and Application Stop/deadline/late release controls. Combined cross-profile non-transfer and late contradiction across Store reopen remain open. |
| C36R9-T27 | PARTIAL | Managed ACP tests cover resume, load and method unavailable. Full provider variation remains open. |
| C36R9-T28 | PARTIAL | Managed ACP missing-session control and diagnostic confirm one fallback and reuse of its binding. Full pressure and modality combination remains open. |
| C36R9-T29 | PARTIAL | Managed peer exercises scoped setup failure and close-confirmed fallback. The correlated close cases distinguish a matching inactive session from missing files, unrelated sessions and unscoped resource errors under the same ACP error code. Other native refusal forms remain open. |
| C36R9-T30 | PARTIAL | Managed peer rejects wrong identity, resource, global, busy and authorization responses without blind replacement. Live provider refusal mapping remains open. |
| C36R9-T31 | PARTIAL | Managed peers cover Stop during setup and close and a break after send. The real SDK half-open write-failure regression covers initial negotiation and observes no prompt. Full deadline/revocation combinations remain open. |
| C36R9-T32 | PARTIAL | Managed peer covers confirmed current config and failure before prompt. Native mode portability remains open. |
| C36R9-T33 | PARTIAL | Managed MCP peer and bridge checks exercise retired scope isolation. Complete replay and late-message combinations remain open. |
| C36R9-T34 | PARTIAL | Five-series diagnostic and managed peer show resulting native method and prompt counts. Full independent concurrency and process cleanup cross-product remains open. |
| C36R9-T35 | PARTIAL | Managed peer confirms final preparation and readiness agree for new, resumed, load and fallback. Full presentation cross-transport scenario remains open. |
| C36R9-T36 | PARTIAL | Coordinator prepares once from acknowledged dispatch. Complete late Worker result interleaving across native configuration remains open. |
| C36R9-T37 | PARTIAL | Managed SDK and peer cover preparation exceptions, Stop across setup stages, refusal at the legacy callback and revocation, deadline and cancellation during readiness validation. The readiness cases assert the exact reason, no publication, no prompt and native close. Full multi-boundary cancellation combinations remain open. |
| C36R9-T38 | PARTIAL | Stock wrappers exercise discovery-only preparation. Full extension and CLI combination remains open. |
| C36R9-T39 | PARTIAL | Outer ACP inline and notices exercise correlated startup for fresh, fallback and resumed prompts. Native load startup through the same presentation path remains open. |
| C36R9-T40 | PARTIAL | The subprocess CLI backed by ACP shows compact new and detailed resumed lines on stderr and JSON on stdout, including a Unicode profile alias and distinct model. The same ACP backend under a color TTY remains open. |
| C36R9-T41 | PARTIAL | Outer Stop, final refusal and managed setup tests cover send and readiness order. Slow restore combined with pending permission UI remains open. |
| C36R9-T42 | PARTIAL | Outer Store reopen emits no fresh start for replay, then correlates the next start with the original Operation and new profile. Late progress with overlapping Workers and chats in one transcript remains open. |
| C36R9-T43 | PARTIAL | Renderer and subprocess CLI cases exercise unknown status, preserved attribution and disabled display. Full sensitive-data and cross-mode combinations remain open. |
| C36R9-T44 | PARTIAL | Controller context tests count accepted turns and retain their positions. All Stop and uncertain transmission variants remain open. |
| C36R9-T45 | PARTIAL | Five diagnostic series finish with expected primary context delivery. Complete load, Store reopen and cross-profile sequence remains open. |
| C36R9-T46 | PARTIAL | Revised archive and stock cover ordered modalities, long originals and explicit reread. Full scope, skill and question combination remains open. |
| C36R9-T47 | PARTIAL | Existing Worker result, late receipt and correction coverage. The complete reverse-order delayed receipt and history selection sequence remains open. |
| C36R9-T48 | PARTIAL | Fresh and fallback text diagnostics retrieve selected history. A live model answer using all three categories from lost native context remains open. |
| C36R9-T49 | UNVERIFIED | Native compaction variants and independent Worker compaction. |
| C36R9-T50 | PARTIAL | ACP text byte measurements and managed MCP/SDK tests. Unified wire, tool and CLI input comparison under pressure remains open. |
| C36R9-T51 | PARTIAL | Pinned R8 comparison at 1, 10 and 25 messages, with two matched samples. Final clean SHA and CI result remain open. |
| C36R9-T52 | PARTIAL | The instruction/knowledge experiment records UTF-8 payload size across full, deduplicated, resumed-short and minimal instructions. Comparative model quality remains unverified. |
| C36R9-T53 | PARTIAL | The same experiment accounts for simulated reads, bytes and deterministic information availability across four knowledge policies. Real tool latency and model quality remain unverified. |
| C36R9-T54 | UNVERIFIED | Empty and compacted native history, smaller model context and changed capabilities under controlled comparisons. |
| C36R9-T55 | PARTIAL | Production retains full instructions and existing history bodies. Verified quality and cost trade-offs are still required for adoption. |
| C36R9-T56 | PARTIAL | After the review fixes the unchanged archive passed 295/295 and the five candidate context series completed. Stock and exact-head evidence are tracked in STATUS. |
| C36R9-T57 | PARTIAL | Disposable managed probes compose two staggered Workers, explicit history selection, Stop, cross-profile continuation, single fallback and reuse through outer ACP and CLI. A concurrent ACP branch exercised an incompatible provider, possible-send disconnect without retry and neighboring progress. A separate composed ACP probe covered fresh permission selection and an outstanding permission cancelled by Stop. Combining that authority case with fallback, and full native acceptance, remains open. |
| C36R9-T58 | PARTIAL | Matched replay, handoff and restored-wire probes executed. Remaining system checks and exact-revision comparisons are tracked in STATUS. |
| C36R9-T59 | PARTIAL | Managed peer evidence is distinct from real provider and Zed coverage. See native acceptance for outstanding cases. |
| C36R9-T60 | PARTIAL | Independent reviews reproduced half-open write loss, premature send diagnostics, readiness reentrancy and a throwing readiness publisher. Each has a managed regression. Independent review of the publisher fix is tracked in the engineering handoff. |
| C36R9-T61 | PASS | GitHub reported five successful push workflows and 14 successful jobs on `f7c22e3e04d0e219e0f7e98e255f06b8aa62c832`. Runs 52137114150, 52137114156, 52137114131, 52137114133 and 52137114120. |
| C36R9-T62 | UNVERIFIED | Final Russian handoff after integration verification. |

## C36-R10 verification

### R10 criteria

BASE is exact `f7c22e3e04d0e219e0f7e98e255f06b8aa62c832`. Candidate observations below use Node.js 24.21.0, Nix 2.35.6 and ACP SDK 2.12.1 on Linux unless specified. Fixture and installed-provider results cover the named paths. Exact commit and workflow links belong in the delivery report.

| Criterion | Status | Evidence and remaining scope |
|---|---|---|
| C36R10-T01 | PASS | BASE matched the clean checkout and remote branch. The catalog dispatched separate ACP, CLI and audit assignments before integrated independent review. |
| C36R10-T02 | PASS | Unchanged archive checksum verification and baseline raw exit 1: busy, busyLoad, stopSet, effort and six CLI rendering checks failed as specified. controlSet, auth, missing, freshEffort, resumedEffort and CLI stdin passed. |
| C36R10-T03 | PASS | Baseline verifier exit 0: 295/295 and all five context series. The R9 routing expectations permit compatible cross-profile resume and fence incompatible routes. |
| C36R10-T04 | PASS | Real SDK baseline had four expected R10 failures and one passing resume control; direct CLI subprocess baseline had two expected failures and one spawn-failure control. Candidate suites exercise the corrected boundaries. |
| C36R10-T05 | PASS | `R10 ACP resume refusal cannot close a session held by another client`: held peer finishes without second-client close, cancel, new or prompt. |
| C36R10-T06 | PARTIAL | Paired SDK load refusal and historical load fencing are exercised. Combined busy-load replay and stale permission coverage is narrower. |
| C36R10-T07 | PARTIAL | SDK structured and bare refusals, auth and resource correlations; full provider variation remains open. |
| C36R10-T08 | PARTIAL | SDK and Store exercise later input after contention, stderr, lost transport during initialization or restoration, malformed reply, loss of method, Stop or deadline. The grant revocation combination remains open. |
| C36R10-T09 | PARTIAL | Missing A and fallback followed by reuse of B are exercised; load and negotiated method disappearance are covered separately. |
| C36R10-T10 | PARTIAL | SDK owned-session close and uncertain/unrelated close controls. See the preparation suite for per-path traces. |
| C36R10-T11 | PARTIAL | Independent outer SDK chat makes progress during a protected path. Full concurrent Worker, permission and cleanup combination remains open. |
| C36R10-T12 | PASS | SDK `R10 SDK Controller resumes after Stop during settings and Store reopen on a compatible profile` verifies two prompts in three Controller attempts, one cancelled and a successful reuse. |
| C36R10-T13 | PARTIAL | SDK barrier during model setting and installed effort change; full load and mode timing grid remains open. |
| C36R10-T14 | PASS | The SDK integration reopens the LocalStateStore, resumes the same Operation and uses the compatible selected model. |
| C36R10-T15 | PARTIAL | Existing addressed cancellation, held restore and transport controls pass separately. Combined late acquisition, close cancellation and deadline races remain open. |
| C36R10-T16 | PARTIAL | Uncertain close, possible send, incompatible routes and authority fences have individual tests. Full combinations with Stop remain open. |
| C36R10-T17 | PARTIAL | SDK fallback then Stop/reopen verifies B reuse. Four separate B-stage races remain open. |
| C36R10-T18 | PARTIAL | Existing repeated Stop and Worker controls complement the SDK Store case. Combined late receipt and immediate new user input remain open. |
| C36R10-T19 | PARTIAL | SDK restored A lacks effort; exactly one fresh B prompts with high. Follow-up retention is also exercised in the fallback suite. |
| C36R10-T20 | PARTIAL | External resumedEffort and freshEffort controls and native-mode paths pass. Existing and newly set high have narrower fixture coverage. |
| C36R10-T21 | PARTIAL | SDK no-effort and incompatible configuration controls. Value absence, missing readback and global refusal have separate checks. |
| C36R10-T22 | PARTIAL | SDK model/readback checks; late updates and full cross-option interactions remain open. |
| C36R10-T23 | PARTIAL | Explicit config and legacy mode approval/collaboration controls. Native permission carryover remains open. |
| C36R10-T24 | PARTIAL | Ownership, auth, deadline and cancellation controls. Combined route revocation and transport races remain open. |
| C36R10-T25 | PARTIAL | Method loss and one-new behavior in SDK; full transport and process replacement matrix remains open. |
| C36R10-T26 | PARTIAL | Six external CLI presentation combinations pass. Negotiated notices and off have separate presenter coverage. |
| C36R10-T27 | PARTIAL | Real child JSONL start precedes activity. Outer CLI/ACP composition runs through fixtures; installed direct CLI remains separate. |
| C36R10-T28 | PARTIAL | Real child missing executable, readiness cancellation and early exit pass. Remaining transport combinations include post-start EPIPE. |
| C36R10-T29 | PARTIAL | Linux PTY tests and structured stdout checks; full ANSI/profile alias/format cross-product remains open. |
| C36R10-T30 | PARTIAL | SDK inline/notices and installed terminal CLI observe one new/resumed line. Full load/fallback rendering grid remains open. |
| C36R10-T31 | PARTIAL | CLI publisher exceptions and readiness cancellation plus existing ACP reentry controls. Full legacy deferred-port combinations remain open. |
| C36R10-T32 | PARTIAL | Outer ACP isolation and passive replay controls. Native two-chat and reconnect timing are open. |
| C36R10-T33 | PARTIAL | Composed outer SDK/CLI probes cover two staggered Workers, Stop, compatible profile, fallback, explicit reread and Store reopening. A separate variant checks a late permission decision across Stop and profile change. |
| C36R10-T34 | PARTIAL | Separate archive busy/auth/missing and outer-SDK incompatible route, possible-send disconnect and independent chat. Permission carryover remains open. |
| C36R10-T35 | PARTIAL | Receiver traces record prompt/new/restore/close and terminal states. Per-branch reservation and charge ledger remains incomplete. |
| C36R10-T36 | PARTIAL | R9-contract archive and stock delivery tests cover 70,000 bytes, scoped selection, small-budget continuation and distinct chronological inputs. Combined interruption and exact reread remains open. |
| C36R10-T37 | PARTIAL | Five context series and Stock incremental delivery controls cover distinct user and Worker occurrences; full partial/lost/late combinations remain open. |
| C36R10-T38 | PARTIAL | SDK replay and old-endpoint fencing are exercised. Pending permission reuse and replayed IDs have narrower evidence. |
| C36R10-T39 | PARTIAL | Existing wait/context/decision behavior and direct answer regressions remain in the stock suite. Combined once-only effort/options verification remains open. |
| C36R10-T40 | PASS | Audit below covers C36.0–13 and the 187 archive rows, including historical R9 T61 and open T62, A283/A284 and C35-F05. |
| C36R10-T41 | PARTIAL | Pinned R9 comparator measures 1, 10 and 25 messages with separate warmups and ABBA. Integrated samples preserve exact answers, calls and prompt bytes. Final clean measurements are recorded in the external report. |
| C36R10-T42 | PARTIAL | Replay/handoff, synthetic continuation and SDK resource probes. Matched native A–E, cache usage, true peaks and remaining workload combinations are open. |
| C36R10-T43 | PARTIAL | 32 synthetic instruction/knowledge rows. Existing full instructions and history policy retained; matched model quality and tool cost are open. |
| C36R10-T44 | PARTIAL | Disposable installed Codex ACP and OpenCode model probes plus terminal CLI with Codex ACP. Zed, native compaction, inter-provider switching and usage remain open. |
| C36R10-T45 | PASS | Remaining user acceptance scenarios are enumerated in the native acceptance audit and delivery report. |
| C36R10-T46 | PARTIAL | Independent SDK review reproduced loss of the restore guard across stderr, malformed response, disconnect, method disappearance and Stop. Stock cases add those boundaries and deadline. Final readback uses the latest configuration that has reached the adapter at send time. A provider-side change announced after that boundary remains undetectable before send. |
| C36R10-T47 | PARTIAL | Pre-review candidate: complete stock, PTY, package and removal, Nix installation and NixOS evaluation. The unchanged archive passed 16/16, 295/295 and five context series. Post-review verification applies to the final delivery separately. |
| C36R10-T48 | PARTIAL | Normative lifecycle/readiness, active plan, status, changelog and matrix updated. Diagnostic verification is part of review. |
| C36R10-T49 | UNVERIFIED | Exact-head delivery evidence will be reported externally after the push and workflow checks. |
| C36R10-T50 | UNVERIFIED | The Russian report is delivered outside the checked-out tree. |

### T40 original plan and archive audit

Audit snapshot: checkout HEAD `f7c22e3e04d0e219e0f7e98e255f06b8aa62c832`; `comparative.yml` and `scripts/c36-continuity-comparison.mjs` were concurrently modified. No new tests or native runs were performed for this audit. The archive inventories are review records, not fresh observations. A compound PASS requires every applicable element on the relevant revision; fixture evidence is not native evidence. The following 187 rows enumerate 72 A, 32 E, 62 R9 and 21 N criteria. Historical matrix dispositions remain historical; source record and limitation are given per row. R10 candidate/final verification is UNVERIFIED until separately evidenced.

Evidence keys: **M** = `tests/ACCEPTANCE_MATRIX.md` at the above HEAD; **V** = `C36-R9-review/{A285-A356,E01-E32,R9-T01-T62,N36-01-21}.csv` supplied with R10; **S** = `docs/roadmap/STATUS.md` at that HEAD; **P** = `docs/roadmap/C36_NATIVE_CONTROLLER_CONTINUITY.md`; **K** = supplied `C36-R10-plan.md`. S records 295/295 and five series at `e8b733d6a7432480f684e6c2a62413d8e170d2a8` and five workflows at that revision; K/V report five workflows at R9 final `f7c22e3`. These are historical claims, not R10 results. GitHub Actions confirmed all five push runs and all 14 jobs on the exact R9 final SHA. The final R9 handoff remains UNVERIFIED. A283/A284 and C35-F05 remain open (S).

### Original plan groups

| Group | Scope and audit disposition |
|---|---|
| C36.0 | Baseline F36-01–12: same-input C35/candidate reproduction and invalid-intent cost remain incomplete. |
| C36.1 | Capture saturation, eviction and coverage: SDK examples exist; equal-budget retention, content accuracy and native N36-13 remain open. |
| C36.2 | Eligibility: current grants and isolated siblings; restart/changed-authority/native combinations remain partial. |
| C36.3 | Catalog discovery: pagination, ID collisions, large catalogs and native discovery cost remain incomplete. |
| C36.4 | Scoped handoff: full serialized budget, denial, authority and peak allocation combinations remain incomplete. |
| C36.5 | Incremental outcomes: late receipt plus reopen, compaction and constrained context remains open. |
| C36.6 | Original inputs, reread and next-turn options: modality, skill, lost session and changed authority together remain open. |
| C36.7 | Shared help/instructions: consistency and efficacy across models remain unmeasured. |
| C36.8 | Capabilities: distinguish negotiated SDK support, installed provider versions and actual native behavior; full model/bridge combinations open. |
| C36.9 | Native continuation: R9 lifecycle evidence has F01–F04 counterexamples; remediation and integrated final checks required. |
| C36.10 | Compaction and replay: SDK event coverage exists, native Controller/Worker compaction and model recall remain open. |
| C36.11 | Instruction efficiency: synthetic size/availability is not native quality; retain full instructions absent convincing evidence. |
| C36.12 | Adversarial E01–32: each below retains its own boundary and composite gap. |
| C36.13 | Measurements and delivery: full A–E, resources, native quality/cost, final SHA and all N36 remain open. |

### A285–A356: requirement and archive review gap

| ID / group | Requirement and historical matrix evidence | Review gap / present disposition |
|---|---|---|
| A285 / C36.0 | C36 — Baseline and candidate use identical inputs and receiving boundaries. F36-01–12 have provenance, actual results and explicit reproduction gaps. **M:** I/E UNVERIFIED | Baseline F36-01–12: same-input C35/candidate reproduction and invalid-intent cost remain incomplete. **Current R10: UNVERIFIED.** |
| A286 / C36.1 | C36 — The next Controller sees known history loss after capture saturation. No completeness claim for unobserved data. **M:** C: ACP SDK FIFO receiver fixture. I/E UNVERIFIED | Capture saturation, eviction and coverage: SDK examples exist; equal-budget retention, content accuracy and native N36-13 remain open. **Current R10: UNVERIFIED.** |
| A287 / C36.1 | C36 — Distinguish missing capture, eviction, partial capture, excerpt, omitted delivery and unavailable original in list and fetch. **M:** C: ACP SDK fixture for eviction and uncaptured payloads. Other cases UNVERIFIED | Capture saturation, eviction and coverage: SDK examples exist; equal-budget retention, content accuracy and native N36-13 remain open. **Current R10: UNVERIFIED.** |
| A288 / C36.1 | C36 — Historical and live coverage remain scoped and bounded across eviction, page continuation, stable refs and in-flight publication. **M:** C/I UNVERIFIED | Capture saturation, eviction and coverage: SDK examples exist; equal-budget retention, content accuracy and native N36-13 remain open. **Current R10: UNVERIFIED.** |
| A289 / C36.1 | C36 — History pressure preserves the independent final result, permissions, cancellation, progress and repeated-call correlation. **M:** C/I UNVERIFIED | Capture saturation, eviction and coverage: SDK examples exist; equal-budget retention, content accuracy and native N36-13 remain open. **Current R10: UNVERIFIED.** |
| A290 / C36.1 | C36 — Compare equal-budget retention variants and artifact trade-offs. FIFO retains recent eligible payloads without flushing for an impossible item, mutating committed refs or hiding retained buffers. **M:** I/E UNVERIFIED | Capture saturation, eviction and coverage: SDK examples exist; equal-budget retention, content accuracy and native N36-13 remain open. **Current R10: UNVERIFIED.** |
| A291 / C36.2 | C36 — Only registered profiles allowed by the explicit Worker role can be selected. Empty grants yield no eligible profile. **M:** U/C UNVERIFIED | Eligibility: current grants and isolated siblings; restart/changed-authority/native combinations remain partial. **Current R10: UNVERIFIED.** |
| A292 / C36.2 | C36 — A missing role or profile and a disallowed pair cause zero provider calls for that action with precise reasons. **M:** C/I UNVERIFIED | Eligibility: current grants and isolated siblings; restart/changed-authority/native combinations remain partial. **Current R10: UNVERIFIED.** |
| A293 / C36.2 | C36 — Recovery, retry and queued dispatch recheck current eligibility after configuration change. **M:** I/E UNVERIFIED | Eligibility: current grants and isolated siblings; restart/changed-authority/native combinations remain partial. **Current R10: UNVERIFIED.** |
| A294 / C36.2 | C36 — Controller chooses any eligible combination and effort or answers directly. No substitution or restriction of native roles. **M:** U/E UNVERIFIED | Eligibility: current grants and isolated siblings; restart/changed-authority/native combinations remain partial. **Current R10: UNVERIFIED.** |
| A295 / C36.3 | C36 — When discovery works, show purpose and accurate authorized counts without recurring full catalog or availability claims. **M:** C/E UNVERIFIED | Catalog discovery: pagination, ID collisions, large catalogs and native discovery cost remain incomplete. **Current R10: UNVERIFIED.** |
| A296 / C36.3 | C36 — One catalog_list request resolves multiple categories and typed entries with summary/full, deterministic paging and explicit overflow. **M:** C/I UNVERIFIED | Catalog discovery: pagination, ID collisions, large catalogs and native discovery cost remain incomplete. **Current R10: UNVERIFIED.** |
| A297 / C36.3 | C36 — Catalog pages, counts and errors reveal no secrets, hidden commands, unauthorized resources or unrequested skill bodies. **M:** C/I UNVERIFIED | Catalog discovery: pagination, ID collisions, large catalogs and native discovery cost remain incomplete. **Current R10: UNVERIFIED.** |
| A298 / C36.3 | C36 — A no-MCP Controller can delegate from compact valid pairs on its first turn and request omitted entries on overflow. **M:** E/N UNVERIFIED | Catalog discovery: pagination, ID collisions, large catalogs and native discovery cost remain incomplete. **Current R10: UNVERIFIED.** |
| A299 / C36.4 | C36 — contextRefs controls inline selection and retrieval. accessibleRefs adds scoped retrieval only. Acknowledged own publications remain usable. **M:** U/C UNVERIFIED | Scoped handoff: full serialized budget, denial, authority and peak allocation combinations remain incomplete. **Current R10: UNVERIFIED.** |
| A300 / C36.4 | C36 — No access escalation via alias, cursor, related record, support, nested ref, artifact or stale grant. **M:** C/I UNVERIFIED | Scoped handoff: full serialized budget, denial, authority and peak allocation combinations remain incomplete. **Current R10: UNVERIFIED.** |
| A301 / C36.4 | C36 — Missing retrieval is visible and never implicitly expands a Worker's authorization or inline content. **M:** C/E UNVERIFIED | Scoped handoff: full serialized budget, denial, authority and peak allocation combinations remain incomplete. **Current R10: UNVERIFIED.** |
| A302 / C36.4 | C36 — Entire serialized Worker context fits handoffMaxBytes including user records, envelopes, technical facts and omission notices. **M:** C/I UNVERIFIED | Scoped handoff: full serialized budget, denial, authority and peak allocation combinations remain incomplete. **Current R10: UNVERIFIED.** |
| A303 / C36.4 | C36 — Bounded technical state retains counts and visibility of unresolved attempts, failures and uncertain effects at scale. **M:** U/I UNVERIFIED | Scoped handoff: full serialized budget, denial, authority and peak allocation combinations remain incomplete. **Current R10: UNVERIFIED.** |
| A304 / C36.4 | C36 — Test exact byte boundaries, escaped Unicode, long IDs and impossible minimum with a scoped pre-dispatch failure. **M:** U/C UNVERIFIED | Scoped handoff: full serialized budget, denial, authority and peak allocation combinations remain incomplete. **Current R10: UNVERIFIED.** |
| A305 / C36.4 | C36 — Retry and duplicate identities distinguish changed assignments, selection and effective scope while respecting canonical aliases. **M:** I/E UNVERIFIED | Scoped handoff: full serialized budget, denial, authority and peak allocation combinations remain incomplete. **Current R10: UNVERIFIED.** |
| A306 / C36.5 | C36 — Next eligible Controller receives new Worker results within budget, with status, provenance and explicit gaps. **M:** I/E UNVERIFIED | Incremental outcomes: late receipt plus reopen, compaction and constrained context remains open. **Current R10: UNVERIFIED.** |
| A307 / C36.5 | C36 — Repeated turns omit previously delivered full report bodies unless explicitly selected or technically due. Compare actual payload bytes. **M:** I/E UNVERIFIED | Incremental outcomes: late receipt plus reopen, compaction and constrained context remains open. **Current R10: UNVERIFIED.** |
| A308 / C36.5 | C36 — Late, partial and skipped reports stay discoverable via WorkMap and history across later receipts, restart and session loss. **M:** I: `tests/integration/c36-incremental-results.test.js` covers an excerpted body across turns and snapshot round-trip. Skipped bodies, process restart and E UNVERIFIED. | Incremental outcomes: late receipt plus reopen, compaction and constrained context remains open. **Current R10: UNVERIFIED.** |
| A309 / C36.6 | C36 — Initial user body appears once across objective, history, ordered blocks and actual wire presentation. **M:** C/E UNVERIFIED | Original inputs, reread and next-turn options: modality, skill, lost session and changed authority together remain open. **Current R10: UNVERIFIED.** |
| A310 / C36.6 | C36 — Each new message reaches the first handling Controller intact. Earlier originals are addressable and identical inputs remain distinct. **M:** C/E UNVERIFIED | Original inputs, reread and next-turn options: modality, skill, lost session and changed authority together remain open. **Current R10: UNVERIFIED.** |
| A311 / C36.6 | C36 — Chronology, request identity, selected skills, ordered attachment provenance and permissions survive repeated selection and recovery. **M:** I/E UNVERIFIED | Original inputs, reread and next-turn options: modality, skill, lost session and changed authority together remain open. **Current R10: UNVERIFIED.** |
| A312 / C36.7 | C36 — ro_help gives current role- and capability-specific guidance. Core completion remains possible without help. **M:** C/E UNVERIFIED | Shared help/instructions: consistency and efficacy across models remain unmeasured. **Current R10: UNVERIFIED.** |
| A313 / C36.7 | C36 — Multi-topic read is bounded and side-effect free. Test unknown topics, collisions, pagination and no implicit publication. **M:** C/I UNVERIFIED | Shared help/instructions: consistency and efficacy across models remain unmeasured. **Current R10: UNVERIFIED.** |
| A314 / C36.7 | C36 — Prompt, tool descriptions and help share contract fragments and stay consistent with schemas and runtime availability. **M:** U/C UNVERIFIED | Shared help/instructions: consistency and efficacy across models remain unmeasured. **Current R10: UNVERIFIED.** |
| A315 / C36.9 | C36 — Supported successive Controller Invocations in one Operation reuse one compatible native session across separate processes. **M:** PARTIAL — ACP SDK subprocess reuse after close passes on the worktree; native RO path UNVERIFIED. | Native continuation: R9 lifecycle evidence has F01–F04 counterexamples; remediation and integrated final checks required. **Current R10: UNVERIFIED.** |
| A316 / C36.9 | C36 — Restart restores the authorized binding when supported. A fresh-only provider still works. **M:** PARTIAL — ACP SDK fixture disk reopen and fresh-only execution pass on the worktree; native restart UNVERIFIED. | Native continuation: R9 lifecycle evidence has F01–F04 counterexamples; remediation and integrated final checks required. **Current R10: UNVERIFIED.** |
| A317 / C36.9 | C36 — Replay cannot cause live evidence, Activity, final output, Decisions, grants, Findings or repeated tool effects. **M:** PARTIAL — SDK fixture fences resume/load message replay, including reuse of a historical message ID, and blocks pre-prompt MCP calls; other replay channels UNVERIFIED. | Native continuation: R9 lifecycle evidence has F01–F04 counterexamples; remediation and integrated final checks required. **Current R10: UNVERIFIED.** |
| A318 / C36.9 | C36 — A fresh MCP endpoint works for the current Invocation only. Old credentials, pending requests and stale tool sets confer no access. **M:** PARTIAL — ACP SDK fixture observes current MCP discovery, rejects old endpoint and permits active current calls; cached descriptors and native RO path UNVERIFIED. | Native continuation: R9 lifecycle evidence has F01–F04 counterexamples; remediation and integrated final checks required. **Current R10: UNVERIFIED.** |
| A319 / C36.9 | C36 — Model, mode and reasoning changes take effect or report specific refusal. No silent execution under old settings. **M:** PARTIAL — ACP SDK subprocess reselects current model after resume; combined mode and reasoning changes after resume UNVERIFIED. | Native continuation: R9 lifecycle evidence has F01–F04 counterexamples; remediation and integrated final checks required. **Current R10: UNVERIFIED.** |
| A320 / C36.9 | C36 — Native session loss preserves scoped knowledge and the ability to continue safely from RO history. **M:** E/N UNVERIFIED | Native continuation: R9 lifecycle evidence has F01–F04 counterexamples; remediation and integrated final checks required. **Current R10: UNVERIFIED.** |
| A321 / C36.9 | C36 — Reused native session IDs remain correlated with their own Operation, attempt and provider scope. **M:** C/I UNVERIFIED | Native continuation: R9 lifecycle evidence has F01–F04 counterexamples; remediation and integrated final checks required. **Current R10: UNVERIFIED.** |
| A322 / C36.9 | C36 — Delivery decisions use confirmed technical facts. Reservation, packing, resume and model cursor cannot independently establish transmission. **M:** U/I UNVERIFIED | Native continuation: R9 lifecycle evidence has F01–F04 counterexamples; remediation and integrated final checks required. **Current R10: UNVERIFIED.** |
| A323 / C36.9 | C36 — Stop, cancellation during negotiation, crash, late outcome and ambiguous send preserve withdrawal, cleanup and no automatic replay. **M:** I/E UNVERIFIED | Native continuation: R9 lifecycle evidence has F01–F04 counterexamples; remediation and integrated final checks required. **Current R10: UNVERIFIED.** |
| A324 / C36.11 | C36 — Compare full, deduplicated and help-based instructions for correct completion, discovery and end-to-end cost. Reject unsupported reductions. **M:** E/N UNVERIFIED | Instruction efficiency: synthetic size/availability is not native quality; retain full instructions absent convincing evidence. **Current R10: UNVERIFIED.** |
| A325 / C36.13 | C36 — Report exact regression, resource, comparative, package, PTY and Nix results with limitations. **M:** I/E UNVERIFIED | Measurements and delivery: full A–E, resources, native quality/cost, final SHA and all N36 remain open. **Current R10: UNVERIFIED.** |
| A326 / C36.13 | C36 — Record N36-01–21 by version and evidence. Verify five successful push workflows on the exact final implementation SHA. **M:** E/N UNVERIFIED | Measurements and delivery: full A–E, resources, native quality/cost, final SHA and all N36 remain open. **Current R10: UNVERIFIED.** |
| A327 / C36.10 | C36 — Handle supported ACP compaction notifications with attributed lifecycle and optional summary. **M:** PARTIAL — SDK fixture verifies ordered chunks, patches, replacement, clears, missing summary, unknown status and unfinished compaction. Full native RO path UNVERIFIED. | Compaction and replay: SDK event coverage exists, native Controller/Worker compaction and model recall remain open. **Current R10: UNVERIFIED.** |
| A328 / C36.10 | C36 — Absence of compaction capability or events leaves ordinary execution and retrieval usable. **M:** C/E UNVERIFIED | Compaction and replay: SDK event coverage exists, native Controller/Worker compaction and model recall remain open. **Current R10: UNVERIFIED.** |
| A329 / C36.10 | C36 — Loaded historical events cannot generate new compaction activity for the current Invocation. **M:** PARTIAL — SDK fixture verifies a historical compaction notification during load produces no live capture. Outer ACP multiplexing and native RO replay UNVERIFIED. | Compaction and replay: SDK event coverage exists, native Controller/Worker compaction and model recall remain open. **Current R10: UNVERIFIED.** |
| A330 / C36.6 | C36 — Automatic user delivery occurs once in normal execution. Proven not_sent remains due and ambiguous sends are never blindly replayed. **M:** I/E UNVERIFIED | Original inputs, reread and next-turn options: modality, skill, lost session and changed authority together remain open. **Current R10: UNVERIFIED.** |
| A331 / C36.6 | C36 — After loss, compaction, restart or provider switch the original remains explicitly retrievable without automatic full repetition. **M:** E/N UNVERIFIED | Original inputs, reread and next-turn options: modality, skill, lost session and changed authority together remain open. **Current R10: UNVERIFIED.** |
| A332 / C36.6 | C36 — Historical recordKind=user selects original messages only, preserving source filters, query binding, current scope and existing live semantics. **M:** C/I UNVERIFIED | Original inputs, reread and next-turn options: modality, skill, lost session and changed authority together remain open. **Current R10: UNVERIFIED.** |
| A333 / C36.10 | C36 — No host inference about model memory or task relevance determines delivery, invalidation, completion or retry. **M:** U/E UNVERIFIED | Compaction and replay: SDK event coverage exists, native Controller/Worker compaction and model recall remain open. **Current R10: UNVERIFIED.** |
| A334 / C36.10 | C36 — Fresh context contains the current completion contract, technical limitations, addresses and a functioning recovery path. **M:** E/N UNVERIFIED | Compaction and replay: SDK event coverage exists, native Controller/Worker compaction and model recall remain open. **Current R10: UNVERIFIED.** |
| A335 / C36.10 | C36 — Self-describing counts, refs and availability require no duplicate field legend. Test interpretation through actual selection. **M:** C/E UNVERIFIED | Compaction and replay: SDK event coverage exists, native Controller/Worker compaction and model recall remain open. **Current R10: UNVERIFIED.** |
| A336 / C36.10 | C36 — Measure added bytes, traversals, serialization and retention across long histories. No unbounded duplicate technical ledger. **M:** I/E UNVERIFIED | Compaction and replay: SDK event coverage exists, native Controller/Worker compaction and model recall remain open. **Current R10: UNVERIFIED.** |
| A337 / C36.6 | C36 — Wait plus context and optional effort binds once to the next eligible turn. No implicit trigger or immediate continue plus wait. **M:** U/I UNVERIFIED | Original inputs, reread and next-turn options: modality, skill, lost session and changed authority together remain open. **Current R10: UNVERIFIED.** |
| A338 / C36.6 | C36 — A fresh no-MCP Controller can explicitly reselect previously delivered input without a refs-only cycle or automatic retry. **M:** E UNVERIFIED | Original inputs, reread and next-turn options: modality, skill, lost session and changed authority together remain open. **Current R10: UNVERIFIED.** |
| A339 / C36.6 | C36 — A selected 70,000-byte original fitting the Controller budget reaches one requested turn despite a 65,536-byte fetch limit. Test smaller budgets and exact byte continuation. **M:** C/E UNVERIFIED | Original inputs, reread and next-turn options: modality, skill, lost session and changed authority together remain open. **Current R10: UNVERIFIED.** |
| A340 / C36.2 | C36 — A disallowed pair, unavailable or failed Worker leaves valid siblings runnable, dependencies respected and replanning with the Controller. **M:** I/E UNVERIFIED | Eligibility: current grants and isolated siblings; restart/changed-authority/native combinations remain partial. **Current R10: UNVERIFIED.** |
| A341 / C36.2 | C36 — Missing role on a recognizable Worker action yields an isolated failure. Malformed envelope and ambiguous graph checks remain. **M:** U/E UNVERIFIED | Eligibility: current grants and isolated siblings; restart/changed-authority/native combinations remain partial. **Current R10: UNVERIFIED.** |
| A342 / C36.4 | C36 — Bound temporary handoff allocation and serialization work through 10,000 attempts, including impossible minimum and large selected records. **M:** I UNVERIFIED | Scoped handoff: full serialized budget, denial, authority and peak allocation combinations remain incomplete. **Current R10: UNVERIFIED.** |
| A343 / C36.4 | C36 — Omitted or forbidden records cannot leak through totals, coverage, previews, cursors, timing of grant changes or related identities. **M:** C/I UNVERIFIED | Scoped handoff: full serialized budget, denial, authority and peak allocation combinations remain incomplete. **Current R10: UNVERIFIED.** |
| A344 / C36.9 | C36 — A Decision preceding actual detachment cannot authorize overlapping use of that session. Waiting is cancellable and unrelated work advances. **M:** I/E UNVERIFIED | Native continuation: R9 lifecycle evidence has F01–F04 counterexamples; remediation and integrated final checks required. **Current R10: UNVERIFIED.** |
| A345 / C36.9 | C36 — Incompatible provider scope, switch back and late previous completion cannot resurrect a stale binding or cross Operations. **M:** I/E UNVERIFIED | Native continuation: R9 lifecycle evidence has F01–F04 counterexamples; remediation and integrated final checks required. **Current R10: UNVERIFIED.** |
| A346 / C36.9 | C36 — Actual discovery and successful current tool execution are verified separately. Configuration alone never proves discoverability. **M:** C/I UNVERIFIED | Native continuation: R9 lifecycle evidence has F01–F04 counterexamples; remediation and integrated final checks required. **Current R10: UNVERIFIED.** |
| A347 / C36.9 | C36 — Reused ACP and MCP request IDs across generations cannot cross-grant permission, duplicate admission or corrupt current results. **M:** C/I UNVERIFIED | Native continuation: R9 lifecycle evidence has F01–F04 counterexamples; remediation and integrated final checks required. **Current R10: UNVERIFIED.** |
| A348 / C36.9 | C36 — Slow preparation does not block the coordinator, cancellation or other Operations. Exercise timeout and failed cleanup. **M:** I/E UNVERIFIED | Native continuation: R9 lifecycle evidence has F01–F04 counterexamples; remediation and integrated final checks required. **Current R10: UNVERIFIED.** |
| A349 / C36.9 | C36 — Exactly one negotiated projection uses the reserved snapshot with a final authority check. Later journal changes remain due. **M:** I/E UNVERIFIED | Native continuation: R9 lifecycle evidence has F01–F04 counterexamples; remediation and integrated final checks required. **Current R10: UNVERIFIED.** |
| A350 / C36.10 | C36 — Compaction updates respect patch, clear, chunk and replacement semantics, absent summaries, interruption and unknown events. **M:** C/I UNVERIFIED | Compaction and replay: SDK event coverage exists, native Controller/Worker compaction and model recall remain open. **Current R10: UNVERIFIED.** |
| A351 / C36.10 | C36 — One outer ACP chat multiplexes independent native sessions without conflating IDs, lifecycle, progress, compaction or usage. **M:** I partial: the outer ACP SDK fixture restores two independent native sessions on one chat, fences replay and scopes reused compaction IDs. Native provider, usage and broader progress coverage UNVERIFIED. | Compaction and replay: SDK event coverage exists, native Controller/Worker compaction and model recall remain open. **Current R10: UNVERIFIED.** |
| A352 / C36.12 | C36 — Native unregistered skills, files, scripts, tools and subagents remain usable with normal provider permissions. **M:** E/N UNVERIFIED | Adversarial E01–32: each below retains its own boundary and composite gap. E10/E17 implicate F02; E13 requires distinction from F01. **Current R10: UNVERIFIED.** |
| A353 / C36.12 | C36 — Mutable workspace, absent Git and no-workspace requests cause no fingerprint checks, forced reset, invalidation or new gate. **M:** E/N UNVERIFIED | Adversarial E01–32: each below retains its own boundary and composite gap. E10/E17 implicate F02; E13 requires distinction from F01. **Current R10: UNVERIFIED.** |
| A354 / C36.12 | C36 — New runtime paths use portable APIs and provider-neutral contracts. Exercise distinct path conventions and non-shell execution. **M:** C/I UNVERIFIED | Adversarial E01–32: each below retains its own boundary and composite gap. E10/E17 implicate F02; E13 requires distinction from F01. **Current R10: UNVERIFIED.** |
| A355 / C36.13 | C36 — Compare direct native execution with matched baseline, optimized fresh and continued variants. Report quality, cost and capability differences. **M:** E partial: matched synthetic A–D wire comparison checks exact answers and reread cost on a no-MCP workload. Matched direct native variant and wider workloads UNVERIFIED. | Measurements and delivery: full A–E, resources, native quality/cost, final SHA and all N36 remain open. **Current R10: UNVERIFIED.** |
| A356 / C36.13 | C36 — Simple direct answer completes in one Controller call with zero compulsory Workers, help, discovery, publication, continuation or extra inference. **M:** E partial: synthetic ACP single-turn case uses one prompt and no Workers or MCP. OpenCode 2.5.1 with `opencode/hy4-flash-free` answered 391 through RO in one Controller invocation without MCP or Workers. Other providers and model settings remain UNVERIFIED. | Measurements and delivery: full A–E, resources, native quality/cost, final SHA and all N36 remain open. **Current R10: UNVERIFIED.** |

### E01–E32: adversarial inventory

| ID | Historical evidence and residual boundary | Review supplement / current disposition |
|---|---|---|
| E01 | SDK verified — resume after completed compaction and disk reopen keeps the original patch once and fences its replay. Real-provider compaction followed by RO resume is UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E02 | PARTIAL — ACP FIFO preserves canonical refs with explicit missing bodies and next-turn coverage. A resumed session with incomplete native memory is UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E03 | PARTIAL — the 16 KiB SDK Controller projection carries explicitly selected original text. A reduced provider window after restore is UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E04 | PARTIAL — SDK resume and negotiated load are exercised with changed advertised support. Capability loss across a real provider restart is UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E05 | PARTIAL — ACP C28-R3 corrects rejected text intent and keeps correction identity. The same case across resumed generations is UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E06 | SDK verified — disconnect after receipt of a restored prompt preserves unknown dispatch certainty and effect, without opening a fresh session. Native interruption is UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E07 | PARTIAL — C36.5 late results remain due after the dispatch snapshot boundary. The combined staged ACP projection and late receipt is UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E08 | PARTIAL — C36.5 preserves a partial report ref across packing and snapshot encode/decode. Complete omission across a process restart is UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E09 | SDK verified — a replacement peer with no earlier prompt sees the complete current Controller instruction contract and current user input after restore. Model behavior after native memory loss is UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E10 | PARTIAL — existing Stop-then-input regressions and A351 Stop during restore pass separately. New input after stopping a restored session is UNVERIFIED. | F02 Stop boundary remains relevant. R10 UNVERIFIED. |
| E11 | PARTIAL — queued and later C36.2 admissions recheck configured grants. Configuration changes while a native restore is pending are UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E12 | PARTIAL — C36.6 distinguishes chronological user turns and preserves original access. A changed goal after session loss has no matched trace. | No review status promotion. R10 UNVERIFIED. |
| E13 | PARTIAL — SDK definitive session rejection causes no second prompt. Actual native session deletion is UNVERIFIED. | Managed missing passes; F01 ownership is separate. R10 UNVERIFIED. |
| E14 | PARTIAL — fixture disk reopen and orderly detach are observed. RO-mediated process kill and subsequent native recovery are UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E15 | SDK verified — transport loss while resume holds historical traffic leaves the prompt unsent and replay fenced. Native provider boundary UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E16 | SDK verified — outer ACP Stop during held restore leaves the prompt unsent with no effect. Native provider boundary UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E17 | PARTIAL — resumed model selection is confirmed in the SDK peer. Model change following Stop is UNVERIFIED. | Earlier native markers do not resolve F02. R10 UNVERIFIED. |
| E18 | PARTIAL — the new bridge is discovered and the old endpoint is revoked in SDK tests. Bridge loss after the current native restore is UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E19 | PARTIAL — C30 external ACP recovery covers repeated request identity and scope. Reused request IDs straddling a restored generation are UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E20 | PARTIAL — C30 fences late provider replies across Operation ownership. Late completion of a previous restored generation is UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E21 | PARTIAL — resume/load replay stays out of live SDK observations. Replay of a prior Decision submission on a new bridge has no dedicated trace. | No review status promotion. R10 UNVERIFIED. |
| E22 | PARTIAL — C12R.9 artifact fetch fixtures cover integrity and retention after reopen. A missing artifact selected after ACP restore is UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E23 | PARTIAL — handoff packing covers 10,000 attempts and exact minimum checks. Intermediate resource use with large selected history remains UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E24 | PARTIAL — A351 restores separate provider sessions from one outer chat. Multiple concurrent outer chats with native providers are UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E25 | PARTIAL — C36.2 rechecks current grants at queued dispatch and on a later turn. Role changes across persistent recovery are UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E26 | PARTIAL — A351 scopes identical compaction IDs to separate Operations. Reused tool-call IDs across ACP generations remain UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E27 | SDK verified — C36.10 captures a compaction event with no summary and preserves the ordinary result. Native provider boundary UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E28 | PARTIAL — baseline and fresh-only ACP fixtures run without compaction events. A negotiated loss of compaction support in a live session is UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E29 | PARTIAL — C36.6 delivers a 70,000-byte original first and retrieves it later. Full budget boundary combinations are UNVERIFIED. | R9 T46 exercised three budgets; full boundary remains open. R10 UNVERIFIED. |
| E30 | Fixture verified — C36.6 explicitly rereads the complete 70,000-byte original on the selected no-MCP Controller turn. Matched synthetic ACP wire comparison covers a shorter original. | CLI stdin independently covered; no integrated native claim. R10 UNVERIFIED. |
| E31 | SDK verified — the impossible ordered user handoff budget yields a scoped refusal and zero Worker sends. Exact-size combinations remain UNVERIFIED. | No review status promotion. R10 UNVERIFIED. |
| E32 | PARTIAL — A→B→A uses three fresh bindings and the fourth compatible turn resumes the third. A late outcome during the switch and real-provider switching are UNVERIFIED. | R9 external route probes add evidence, not native switching. R10 UNVERIFIED. |

### C36R9-T01–T62: prior cycle

| ID | Historical matrix status and evidence | Archive review qualification |
|---|---|---|
| C36R9-T01 | PASS — Clean local and remote baseline agreed. The kit verified its hashes. Node, Nix, pinned ACP SDK and four Catalog assignments are recorded in STATUS. | No promotion from archive review. |
| C36R9-T02 | PASS — Untouched archive baseline matched 264/295 and the exact failure manifest. Revised routing matched 262/295 and its own 33-name RED manifest. Baseline context reproduced the missing-session wait. | No promotion from archive review. |
| C36R9-T03 | PASS — The archive TAP and five-series diagnostic are separate from managed SDK and native provider evidence. | No promotion from archive review. |
| C36R9-T04 | PARTIAL — Stock tests exercise core, context, replay ownership and ACP setup. Complete stock RED for presentation and every boundary remains open. | No promotion from archive review. |
| C36R9-T05 | PARTIAL — Archive default-budget Worker Finding tests pass in all selector forms. Permanent application and peer coverage exercise the same behavior. | No promotion from archive review. |
| C36R9-T06 | PARTIAL — Published and long-ID Finding controls pass in the archive. Full selector cross-product with equal values and separate owners remains open. | No promotion from archive review. |
| C36R9-T07 | PARTIAL — Permanent tests exercise the exact budget and ±1 byte with UTF-8, quotes, backslashes and a distinct selected body. Multi-category pressure and additional encoding combinations remain open. | No promotion from archive review. |
| C36R9-T08 | PARTIAL — Existing range, pagination and user-byte collision regression plus ordinary selection coverage. Full mixed-request matrix remains open. | No promotion from archive review. |
| C36R9-T09 | PARTIAL — Revised archive passes ACP text and MCP cases. Full CLI wrapper parity remains open. | Stock failed-Worker coverage and full CLI parity remain relevant. |
| C36R9-T10 | PARTIAL — Five-series context diagnostic includes resumed, fresh and fallback. Combined correction and all pressure controls remain open. | No promotion from archive review. |
| C36R9-T11 | PARTIAL — Eight archive historical attachment checks and outer typed replay in both display modes pass. A colliding standalone attachment in the same reopened outer chat remains open. | No promotion from archive review. |
| C36R9-T12 | PARTIAL — Archive covers typed blocks with conflicting standalone refs. Full mixed ordering and ownership constraints remain open. | No promotion from archive review. |
| C36R9-T13 | PARTIAL — Replay-owner regressions cover malformed or non-owner selections. An outer SDK probe reports an unavailable image for both missing and digest-mismatched artifacts, with the scoped Operation unchanged. The full mixed-modality corruption matrix remains open. | No promotion from archive review. |
| C36R9-T14 | PARTIAL — The outer SDK regression cancels a blocked load by RPC ID, observes no further replay updates, completes an unrelated chat and reloads unchanged history. A separate probe holds the artifact read itself. The combined cancellation, quota and modality-refusal case remains open. | No promotion from archive review. |
| C36R9-T15 | PASS — The outer SDK inline and notices regressions reopen the Store, replay ordered typed content, compare populated scoped snapshots before and after session/load and observe no provider traffic or readiness event until the next prompt. | No promotion from archive review. |
| C36R9-T16 | PASS — The revised archive validates all seven R7 cases and the expected eligible/poisoned release state. | No promotion from archive review. |
| C36R9-T17 | PARTIAL — The archive loads all seven R7 files through LocalStateStore. The full OperationStore write-and-reopen sequence across both older encodings remains open. | No promotion from archive review. |
| C36R9-T18 | PARTIAL — Existing and amended R8 reducer and decoder controls preserve primary non-transfer rejection and historical reuse fencing. Full malformed marker combinations remain open. | No promotion from archive review. |
| C36R9-T19 | PARTIAL — Core covers late evidence and ownership interruption. The full ordered two-chat Store schedule remains open. | No promotion from archive review. |
| C36R9-T20 | PARTIAL — Matched replay at 2,000 markers retains single-pass indexed ownership. All malformed-history controls and peak memory remain open. | No promotion from archive review. |
| C36R9-T21 | PARTIAL — Revised archive covers compatible profile changes, with and without Stop. Full profile/model selection through native UI remains separate. | Profile semantics verified on peer; F02 Stop remains. |
| C36R9-T22 | PARTIAL — Managed peers and prior-run Store regressions exercise Stop and recovery. Stop during Worker with the new profile and outer replay remains open as one scenario. | F02 remains. |
| C36R9-T23 | PARTIAL — Existing route barriers and cwd checks. Two parallel chats reusing equal opaque native IDs remain open. | No promotion from archive review. |
| C36R9-T24 | PARTIAL — Current attempt bindings and managed peer stale MCP isolation. The composed managed probe selects open/allow on the first profile, then confirms safe/deny and a fresh permission request on the same native binding after Stop. Native-provider standing grants remain open. | No promotion from archive review. |
| C36R9-T25 | PARTIAL — The managed peer exercises selection refusal, stale readback and model changes caused by later effort configuration. Real provider-specific settings remain separate. | F04 remains despite successful-setting control. |
| C36R9-T26 | PARTIAL — Core and Application Stop/deadline/late release controls. Combined cross-profile non-transfer and late contradiction across Store reopen remain open. | No promotion from archive review. |
| C36R9-T27 | PARTIAL — Managed ACP tests cover resume, load and method unavailable. Full provider variation remains open. | F01 refusal and supported paths must be separated. |
| C36R9-T28 | PARTIAL — Managed ACP missing-session control and diagnostic confirm one fallback and reuse of its binding. Full pressure and modality combination remains open. | Missing series A A A B B B observed; full cycle open. |
| C36R9-T29 | PARTIAL — Managed peer exercises scoped setup failure and close-confirmed fallback. The correlated close cases distinguish a matching inactive session from missing files, unrelated sessions and unscoped resource errors under the same ACP error code. Other native refusal forms remain open. | F01 and F04 remain. |
| C36R9-T30 | PARTIAL — Managed peer rejects wrong identity, resource, global, busy and authorization responses without blind replacement. Live provider refusal mapping remains open. | One-off method-unavailable sequence A A A B C C; load separately. |
| C36R9-T31 | PARTIAL — Managed peers cover Stop during setup and close and a break after send. The real SDK half-open write-failure regression covers initial negotiation and observes no prompt. Full deadline/revocation combinations remain open. | No promotion from archive review. |
| C36R9-T32 | PARTIAL — Managed peer covers confirmed current config and failure before prompt. Native mode portability remains open. | F02 across setup stages. |
| C36R9-T33 | PARTIAL — Managed MCP peer and bridge checks exercise retired scope isolation. Complete replay and late-message combinations remain open. | No promotion from archive review. |
| C36R9-T34 | PARTIAL — Five-series diagnostic and managed peer show resulting native method and prompt counts. Full independent concurrency and process cleanup cross-product remains open. | No promotion from archive review. |
| C36R9-T35 | PARTIAL — Managed peer confirms final preparation and readiness agree for new, resumed, load and fallback. Full presentation cross-transport scenario remains open. | F03 presentation. |
| C36R9-T36 | PARTIAL — Coordinator prepares once from acknowledged dispatch. Complete late Worker result interleaving across native configuration remains open. | No promotion from archive review. |
| C36R9-T37 | PARTIAL — Managed SDK and peer cover preparation exceptions, Stop across setup stages, refusal at the legacy callback and revocation, deadline and cancellation during readiness validation. The readiness cases assert the exact reason, no publication, no prompt and native close. Full multi-boundary cancellation combinations remain open. | No promotion from archive review. |
| C36R9-T38 | PARTIAL — Stock wrappers exercise discovery-only preparation. Full extension and CLI combination remains open. | F03, including CLI and legacy port without session fact. |
| C36R9-T39 | PARTIAL — Outer ACP inline and notices exercise correlated startup for fresh, fallback and resumed prompts. Native load startup through the same presentation path remains open. | F03 ACP inline and Codex CLI backend. |
| C36R9-T40 | PARTIAL — The subprocess CLI backed by ACP shows compact new and detailed resumed lines on stderr and JSON on stdout, including a Unicode profile alias and distinct model. The same ACP backend under a color TTY remains open. | F03 terminal presentation. |
| C36R9-T41 | PARTIAL — Outer Stop, final refusal and managed setup tests cover send and readiness order. Slow restore combined with pending permission UI remains open. | No promotion from archive review. |
| C36R9-T42 | PARTIAL — Outer Store reopen emits no fresh start for replay, then correlates the next start with the original Operation and new profile. Late progress with overlapping Workers and chats in one transcript remains open. | No promotion from archive review. |
| C36R9-T43 | PARTIAL — Renderer and subprocess CLI cases exercise unknown status, preserved attribution and disabled display. Full sensitive-data and cross-mode combinations remain open. | F03 unknown/disabled/no-leak. |
| C36R9-T44 | PARTIAL — Controller context tests count accepted turns and retain their positions. All Stop and uncertain transmission variants remain open. | not_sent and unknown plus CLI stdin require combined coverage. |
| C36R9-T45 | PARTIAL — Five diagnostic series finish with expected primary context delivery. Complete load, Store reopen and cross-profile sequence remains open. | Five series do not cover full combinations. |
| C36R9-T46 | PARTIAL — Revised archive and stock cover ordered modalities, long originals and explicit reread. Full scope, skill and question combination remains open. | Three budgets and CLI stdin exercised separately. |
| C36R9-T47 | PARTIAL — Existing Worker result, late receipt and correction coverage. The complete reverse-order delayed receipt and history selection sequence remains open. | Stock order and explicit selection exist. |
| C36R9-T48 | PARTIAL — Fresh and fallback text diagnostics retrieve selected history. A live model answer using all three categories from lost native context remains open. | No promotion from archive review. |
| C36R9-T49 | UNVERIFIED — Native compaction variants and independent Worker compaction. | Native compaction remains open. |
| C36R9-T50 | PARTIAL — ACP text byte measurements and managed MCP/SDK tests. Unified wire, tool and CLI input comparison under pressure remains open. | ACP text and CLI stdin separately measured. |
| C36R9-T51 | PARTIAL — Pinned R8 comparison at 1, 10 and 25 messages, with two matched samples. Final clean SHA and CI result remain open. | Historical CI comparison is not R10 comparison. |
| C36R9-T52 | PARTIAL — The instruction/knowledge experiment records UTF-8 payload size across full, deduplicated, resumed-short and minimal instructions. Comparative model quality remains unverified. | Synthetic markers do not establish model quality. |
| C36R9-T53 | PARTIAL — The same experiment accounts for simulated reads, bytes and deterministic information availability across four knowledge policies. Real tool latency and model quality remain unverified. | 32 rows use programmed reads. |
| C36R9-T54 | UNVERIFIED — Empty and compacted native history, smaller model context and changed capabilities under controlled comparisons. | Open. |
| C36R9-T55 | PARTIAL — Production retains full instructions and existing history bodies. Verified quality and cost trade-offs are still required for adoption. | Full instructions retained. |
| C36R9-T56 | PARTIAL — After the review fixes the unchanged archive passed 295/295 and the five candidate context series completed. Stock and exact-head evidence are tracked in STATUS. | R9 295/295 and CI historical; four R10 defects remain. |
| C36R9-T57 | PARTIAL — Disposable managed probes compose two staggered Workers, explicit history selection, Stop, cross-profile continuation, single fallback and reuse through outer ACP and CLI. A concurrent ACP branch exercised an incompatible provider, possible-send disconnect without retry and neighboring progress. A separate composed ACP probe covered fresh permission selection and an outstanding permission cancelled by Stop. Combining that authority case with fallback, and full native acceptance, remains open. | Managed composed probe is not full native acceptance. |
| C36R9-T58 | PARTIAL — Matched replay, handoff and restored-wire probes executed. Remaining system checks and exact-revision comparisons are tracked in STATUS. | Historical Resource and Comparative CI only. |
| C36R9-T59 | PARTIAL — Managed peer evidence is distinct from real provider and Zed coverage. See native acceptance for outstanding cases. | See N36 separately. |
| C36R9-T60 | PARTIAL — Independent reviews reproduced half-open write loss, premature send diagnostics, readiness reentrancy and a throwing readiness publisher. Each has a managed regression. Independent review of the publisher fix is tracked in the engineering handoff. | F01–F04 and T30/T32 associations require R10 reassessment. |
| C36R9-T61 | PASS — Five successful push workflows and 14 successful jobs on `f7c22e3`. | GitHub Actions R9 runs 52137114150, 52137114156, 52137114131, 52137114133 and 52137114120. R10 is tracked independently. |
| C36R9-T62 | UNVERIFIED — Final Russian handoff after integration verification. | Final Russian R9 report was not independently checked; historical T62 remains UNVERIFIED. |

### N36-01–21: native acceptance

All rows remain UNVERIFIED for R10 final revision. Historical narrower observations do not establish the compound scenario. The scenario and boundary are from V; native details and versions also belong in `docs/roadmap/NATIVE_ACCEPTANCE.md`.

| ID | Scenario and acceptance boundary | Historical observation / remaining gap |
|---|---|---|
| N36-01 | Ask a simple factual question directly and through RO. Compare answer and cost. No mandatory help, discovery, Worker or second Controller. | OpenCode 2.5.1 answered 391; matched direct cost absent. |
| N36-02 | Request multiple Controller turns within one Operation. Correlate distinct Invocations and processes with one compatible native binding. Count repeated payloads. | Multiple Invocations and reuse at earlier revisions; full count remains. |
| N36-03 | Send a follow-up in the same ACP chat. Verify intended Operation continuation, new content once and eligible native reuse. | Codex ACP and OpenCode external SDK-client markers exist; final revision remains. |
| N36-04 | Close and reopen Zed and restart RO, then continue. Distinguish client replay, Operation restore and provider resume. No duplicate progress, tool effects or grants. | SDK-client reopen/restart; Zed remains. |
| N36-05 | Stop active Controller or Worker work and submit an ordinary follow-up. Same Operation where applicable, confirmed release and reuse when supported, old authority withdrawn, no overlapping native owner or resurrected Worker. R3 v2 requires a separate installed-provider trace of reuse and exact recall. | External client Controller Stop exists; F02, Zed and Worker remain. |
| N36-06 | Change to another supported model in OpenCode. Check actual model, effort, mode, permissions and tools. Report compatible reuse or explicit limitation. | Actual OpenCode change and return on de955f4; full settings matrix remains. |
| N36-07 | Change to an incompatible provider and back. Check fresh binding and preserved RO history. No stale branch revival. | Route fixture exists; live incompatible provider A→B→A remains. |
| N36-08 | Remove only a disposable saved session using supported controls. Observe a safe pre-send fallback and retained Operation, without repeated effects. | Managed missing control; supported deletion of disposable native session remains. |
| N36-09 | Request several Workers with distinct short reports and staggered completion. Count first, partial, late and repeated result bytes and verify explicit reread. | R9 managed T47/T57; native scenario remains. |
| N36-10 | Assign inline, access-only and denied records to a Worker. Verify received prompt, authorized retrieval and absence of denied metadata. | Worker scope fixtures; actual model request remains. |
| N36-11 | Request an ineligible pair alongside a valid Worker. If actually submitted, verify isolated refusal, no forbidden dispatch and independent progress. Record model avoidance separately. | Counting-provider fixture; actual model submission remains. |
| N36-12 | Use a large authorized catalog with overlapping IDs across kinds. Inspect counts, multi-category discovery, pages, correct eligibility and cost of obtaining a valid pair. | Early OpenCode catalog use; full large-catalog scenario remains. |
| N36-13 | Generate benign tool observations beyond the capture cap. Query early and recent refs. Check coverage, honest eviction, exact surviving data, final answer, permissions and memory. | SDK saturation; native run remains. |
| N36-14 | Allow native compaction during continued work. Check actual event support, optional summary attribution, current help and original retrieval. | Direct OpenCode compaction seen; end-to-end RO remains. |
| N36-15 | Use a provider without a usable MCP bridge. Test direct delegation, explicit next-turn retrieval of a large original and progress without a lookup loop. | Earlier no-MCP direct answer; complete retrieval/delegation cycle remains. |
| N36-16 | Run concurrent ACP chats with different literals, then concurrent Workers inside one chat. Check distinct permissions, progress, usage, IDs, compaction scope and no cross-chat data. | Two OpenCode 2.5.1 chats and distinct markers; Workers combination remains. |
| N36-17 | Trigger supported native compaction mid-task. Verify exact earlier constraints and Findings remain reachable, without automatic full replay. | SDK events; exact constraint retention in live task remains. |
| N36-18 | Switch to a smaller context window. Verify provider-managed context and correct current completion protocol. Record extra reads and missed requirements. | R9 T54 open; controlled native comparison remains. |
| N36-19 | Lose the disposable session, then ask for exact initial wording. Verify historical user-only selection and returned original including Unicode, order and attachment identity. | Managed missing and explicit request; model exact recall remains. |
| N36-20 | Hand an unfinished investigation to another provider. Verify provenance and actual use or re-evaluation of available knowledge, fresh permissions and correct final output. | Routing fixture; actual second-model use of knowledge remains. |
| N36-21 | Run a long constrained local-model case against a matched baseline. Compare quality, completion, CPU, peak memory, tokens where reported, correction and lookup cost. | Matched native quality, resources and price unavailable. |

## C36-R11 verification

See [engineering status](../docs/roadmap/STATUS.md#c36-r11-engineering-verification) for the revision and observed runs.

| Criterion | Status | Evidence and remaining condition |
|---|---|---|
| C36R11-T01 | PARTIAL | Archive hashes, toolchain, baseline and Catalog assignments recorded. Complete provenance at delivery. |
| C36R11-T02 | PASS | Unchanged baseline R11 review manifest, 20 PASS and 16 expected failures, raw exit 1. |
| C36R11-T03 | PARTIAL | Candidate archive passed 36, 16 and 295 probes and five series. Baseline companion results tracked separately. |
| C36R11-T04 | PARTIAL | Frozen R10 stock transplant RED and candidate GREEN for SDK, ProviderPort, CLI and ACP. The resumed baseline rerun followed integration. |
| C36R11-T05 | PASS | c36r9-acp-fallback.test.js exercises both SDK methods with a second owner and Store reopen. |
| C36R11-T06 | PASS | R11 archive busy after auth, RPC cancellation, init auth, init internal and init version. Stock SDK initialization disconnect preserves the primary error. |
| C36R11-T07 | PARTIAL | Stock and archive cover launch failure, disconnect, bad response and lost methods. Combined SDK receive limit remains open. |
| C36R11-T08 | PARTIAL | Sequential Store reopen tests and mixed archive failure variants. Full multi-failure chain across process restart remains open. |
| C36R11-T09 | PARTIAL | R11 archive recovered delivery cases inspect final wire. Complete repeated and addressed message combinations remain open. |
| C36R11-T10 | PARTIAL | R11 missing case and SDK fallback controls prove replacement. Two SDK and disk-reopen controls reproduce and then prevent a stale restore after correlated absence and replacement transport loss. The full second-owner and successful replacement composition remains open. |
| C36R11-T11 | PASS | ACP preparation contract and archive method-loss controls exercise ordinary fallback, negotiated alternative and restricted restore. |
| C36R11-T12 | PARTIAL | ACP preparation contract covers local selector, confirmed and unconfirmed close, setup of B and authorization. Full combined grant controls remain open. |
| C36R11-T13 | PARTIAL | Core restricted restore and late-contradiction controls. Composed concurrent stop/replay coverage remains open. |
| C36R11-T14 | PARTIAL | Existing route and journal guards checked locally. Full combined route and authority cases tracked in the archive audit. |
| C36R11-T15 | PARTIAL | Core ownership and snapshot checks preserve legal R10 replay. Matched long-chain resource measurement tracked separately. |
| C36R11-T16 | PASS | Executable CLI plus outer ACP inline and notices cover ordinary, legacy, modern and quiet provider ports. |
| C36R11-T17 | PASS | Controller readiness integration tests cover first accepted activity, quiet success and pre-start refusal. |
| C36R11-T18 | PARTIAL | Existing direct Codex CLI subprocess fixtures and archive controls. Installed provider acceptance remains separate. |
| C36R11-T19 | PARTIAL | ACP setup SDK controls establish the session type and executable host fixtures establish ordering. Full presentation cross-product remains open. |
| C36R11-T20 | PARTIAL | Executable CLI JSON and Unicode and ACP inline escaping pass. Complete display-mode/terminal cross-product remains open. |
| C36R11-T21 | PASS | Controller readiness integration checks same-publisher repetition and one line through executable hosts. |
| C36R11-T22 | PASS | Controller readiness integration checks reentry and throw with committed and diagnostic sink paths. |
| C36R11-T23 | PASS | Controller readiness integration calls used and unused first-attempt publishers after the second starts. |
| C36R11-T24 | PARTIAL | Controller publisher after Stop suppressed. Early process exit and failed spawn have neighboring controls. |
| C36R11-T25 | PARTIAL | Outer ACP two-chats test and passive load pass. Full Worker and reconnect cross-product remains open. |
| C36R11-T26 | PASS | Six archive setter Stop cases plus SDK Stop and Store reopen and explicit history controls. |
| C36R11-T27 | PARTIAL | Existing addressed Stop tests and archive recovered delivery. Full composed repetition and attachment case remains open. |
| C36R11-T28 | PASS | Unchanged verifier checks all five six-turn context series and expected body counts on the candidate. |
| C36R11-T29 | PARTIAL | Five context series and Worker-related suites provide component evidence. Exact combined workload remains open. |
| C36R11-T30 | PARTIAL | SDK bridge isolation, preparation and replay controls pass. Complete route and permission combination remains open. |
| C36R11-T31 | PARTIAL | Existing continuation, correction and reasoning checks. Complete changed-window combination remains open. |
| C36R11-T32 | PARTIAL | Real SDK with Store after contention and real CLI/ACP presentation independently. Full outer-path composed workload remains open. |
| C36R11-T33 | PARTIAL | Catalog audit inventories 237 legacy rows and 44 R11 rows. Fresh row-level verification is incomplete. |
| C36R11-T34 | PARTIAL | CP1/CP2 fixture locations and evidence boundaries identified. Complete CP1/CP2 combinations remain open. |
| C36R11-T35 | PARTIAL | CP3 traceability and paired SDK cases available. E01–E32 combination coverage and compaction remain open. |
| C36R11-T36 | UNVERIFIED | Matched R10/R11 ABBA mode is available. Results tracked in the delivery report. |
| C36R11-T37 | UNVERIFIED | Existing resource probes and long-series comparison are measurable. Full failure-chain and workload matrix require recorded results. |
| C36R11-T38 | UNVERIFIED | Synthetic instruction and knowledge experiment planned. Native A–E model-quality results remain open. |
| C36R11-T39 | UNVERIFIED | Installed runtime and GUI acceptance require exact-build observations. SDK verification is separate. |
| C36R11-T40 | PARTIAL | Independent review reproduced stale reuse after correlated absence. Corrected and verified in focused SDK and Core tests. Independent verification of the amended diff is tracked separately. |
| C36R11-T41 | PARTIAL | Static and focused tests passed on the worktree. Final complete regression and distribution evidence tracked separately. |
| C36R11-T42 | PARTIAL | Provider, recovery, CLI and ACP descriptions updated. Exact delivery evidence is external. |
| C36R11-T43 | UNVERIFIED | Requires delivery and five successful push workflows at the final SHA. |
| C36R11-T44 | UNVERIFIED | Final Russian engineering report and criterion-level delivery evidence pending. |

## C36-R13 verification

| External criteria | Executable boundary |
| --- | --- |
| T01–T03 | Frozen R12 source, kit digests, named negative controls and trusted Catalog assignments. |
| T04–T08 | Mixed-writer disk prefixes, retired-session selection, restart and re-encoding, route and grant controls. |
| T09–T15 | ACP SDK correlated restore and close, setup release, recovery-only binding, late receipts and route isolation. T13 adds Store-reopen controls for the first or replacement session just beyond the binding limit, with close acknowledgement and refusal. |
| T16–T19 | Historical receipt equivalence and ambiguity, confirmed retirement, recovery on a compatible route or the precise technical refusal. |
| T20–T23 | Rejected and accepted Stop, activity ordering, reentry, scope isolation and host delivery limits. |
| T24–T27 | Sixteen successor Stop cases, retained original text, repeat input identity and CLI/ACP start presentation. |
| T28–T33 | Composed SDK and native provider probes, context series, matched resources and the external 357-row C36 audit. |
| T34–T36 | Independent integrated review, unchanged kit and stock checks, exact-SHA workflows and delivery. |

The unchanged R13 kit retains four raw failures from superseded Stop assertions in nested archival suites. Its checker validates the expected names and successor cases. Current-revision and native results require separate evidence.

## C36-R12 verification

C36-R12 builds on R11 at `1041742586f416281305211fa5f604241ecfd24b`. The external acceptance CSV records observed commands, revisions and gaps for historical and current criteria. The inherited requirements, acceptance boundaries and manual checks remain in this matrix.

| ID | Verification boundary |
| --- | --- |
| C36R12-T01 | Baseline revision, dependencies, kit digests and trusted Catalog assignments. |
| C36R12-T02 | Named R11 archive RED, 31 expected failures across three suites. |
| C36R12-T03 | Candidate archive GREEN, previous R11 and earlier controls, and five context series. |
| C36R12-T04 | Permanent stock RED/GREEN for the four causes. |
| C36R12-T05 | SDK resume and load ownership chain through setup and close refusal. |
| C36R12-T06 | Setter error variants across restoration methods and method availability. |
| C36R12-T07 | Effort, mode and approval setters with required native settings. |
| C36R12-T08 | Close refusal, timeout, process loss and exact correlated release. |
| C36R12-T09 | Authorized recovery, confirmed release and one eligible replacement. |
| C36R12-T10 | Ordinary inherited binding and previously restricted binding. |
| C36R12-T11 | Stop and deadline before acquisition, during settings and through close. |
| C36R12-T12 | Memory and disk Store agreement, including close and reopen. |
| C36R12-T13 | Concurrent owner, SDK peers and independent chat. |
| C36R12-T14 | R10 F02 and F03 captured journal fixtures with provenance. |
| C36R12-T15 | R10 F02 preserves the existing restriction after pre-prompt refusal. |
| C36R12-T16 | R10 F03 retires the binding using correlated absence before replacement failure. |
| C36R12-T17 | Other R10 upgrade combinations and R11 reopen. |
| C36R12-T18 | Unavailable and contradictory legacy records preserve conservative recovery. |
| C36R12-T19 | Admission and replay agree on correlated sources, lifecycle and authority. |
| C36R12-T20 | Later recovery from F02, then continued use of the new binding after F03. |
| C36R12-T21 | Replay and resource scaling across history lengths. |
| C36R12-T22 | Acquired but unused start publisher and first accepted activity. |
| C36R12-T23 | Start through successful quiet completion and provider failure after activity. |
| C36R12-T24 | Application, CLI and outer ACP live start ordering. |
| C36R12-T25 | Invalid activity, stale callbacks and synchronous subscriber reentry. |
| C36R12-T26 | TTY, pipe, inline and notice presentation with scoped consumers. |
| C36R12-T27 | Addressed Stop at native setup and prompt boundaries, then continuation. |
| C36R12-T28 | Compatible model switch and different provider route with current grants. |
| C36R12-T29 | Five ordered context series and explicit retrieval under a small budget. |
| C36R12-T30 | Staggered Worker delivery, Finding, correction and restart with and without MCP. |
| C36R12-T31 | Composed real-SDK ownership failure, independent chat and recovery. |
| C36R12-T32 | 321-row historical and current acceptance reconciliation. |
| C36R12-T33 | CP1–CP3 and E01–E32 composition boundaries. |
| C36R12-T34 | Exact R10/R11 and R11/R12 matched ABBA comparison. |
| C36R12-T35 | Long success and failure workloads, resources and instruction quality. |
| C36R12-T36 | Installed final build and N36-01–21 client and provider observations. |
| C36R12-T37 | Independent Catalog review and documentation. |
| C36R12-T38 | Full static, regression, PTY, package, removal, Nix, comparative and resource checks. |
| C36R12-T39 | Matching final local and remote revision and five successful push workflows. |
| C36R12-T40 | Russian engineering report, checked CSV, evidence archive and native cards. |
## C36-R14 verification

Baseline `f68cdfb91e0fb6f9f3e14b39ded8828b8881cb3f`. The external R14 kit remains outside the project. The delivery report records its raw counts, exact revisions, the criterion-by-criterion CSV and native evidence.

| Criterion | Repository evidence and verification boundary |
|---|---|
| C36R14-T01–T03 | Pinned R10–R13 inputs and unchanged archive checks. RED distinguishes known product failures from sensitivity to real stderr capture in a mock SDK suite. |
| C36R14-T04–T10 | `c36r9-acp-fallback.test.js` exercises actual SDK Stop on first and replacement acquisitions, Store restart, both restore methods, continuation and conflicting receipts including alias substitution. The external stop, prefix, upgrade and guard suites cover historical journal shapes and related fallback cases. |
| C36R14-T11–T15 | `c36r13-replay.test.js` preserves old bytes and distinguishes a known target from incomplete or disputed diagnostics. `c36r14-acp-lifecycle.test.js` tests initialization and setup with current records, reopening, positive release and the retired prior ID. It distinguishes an authentication refusal from ambiguous internal error and cancellation during first or replacement acquisition. |
| C36R14-T16–T19 | `c36r14-acp-lifecycle.test.js` tests fresh-only, close-only, a returning restore method and an explicitly selected independent route. Safe recovery on a permanently new-only route with unknown release remains an open product question. |
| C36R14-T20–T24 | `c36r14-activity-delivery.test.js` and `c36r14-activity-presentation.test.js` exercise audience isolation, count and byte limits, FIFO, Stop admission, gap ranges and live start on CLI and ACP with Worker activity. |
| C36R14-T25–T28 | The external context experiment measures exact paired records on the final serialized prompt with complete originals. The experimental form is excluded from the product. |
| C36R14-T29–T35 | Original C36 checkpoint coverage and live provider limitations require separate evidence. `c36-continuity-comparison.mjs --r14` pins the R13 wire comparator and includes warmups. |
| C36R14-T36–T40 | Source, local tests, strict external checks, workflow conclusions and native integration are distinct evidence. See the exact-SHA delivery report for their dispositions. |

## C36-R15 verification

The external 433-row delivery matrix records per-case outcomes, source revisions and commands. The unchanged archive preserves historical expectations and raw exit codes.

| Criterion | Repository evidence and verification boundary |
|---|---|
| C36R15-T01–T03 | The pinned baseline audit reproduces the acquisition, stderr and replay cases. Compare named failures, actual capture and RPC observations, and all five context series. |
| C36R15-T04–T09 | `c36r15-acp-lifecycle.test.js` covers captured stderr, addressed Stop, refused close, same-target recovery through Store, prefix checks and explicit reading of the withdrawn original. The unchanged kit exercises saved R13 and R14 receipts. Negative guards include impossible UTF-8 capture lengths and unpaired surrogates. |
| C36R15-T10–T16 | The same SDK fixture records allocation independently of its response, and distinguishes positive pre-acquisition failure in either replacement process path. It checks missing, invalid, cancelled and delayed results through two reopens, positive refusal and oversized-ID release. Historical recovery of an unfinished attempt cannot recover an unrecorded native acquisition phase. |
| C36R15-T17–T21 | `c36r15-legacy-continuity.test.js`, `c36r13-replay.test.js`, `c36r15-recorded-retirement.test.js` and the pinned history and pair fixtures cover structurally correlated legacy evidence, equivalent earlier observations and late recorded ownership without migration. The old receive-limit and post-acquisition setting-refusal receipts do not prove release of the acquired resource; repeated reopens preserve the compatible-route fence. |
| C36R15-T22–T25 | The SDK controls cover new-only, close-only, restored method return and an independently selected provider route. Permanent new-only recovery remains unavailable without a positive native guarantee. `c36r15-route-fence.test.js` covers explicit independent selection and return; `c36r15-recovery-presentation.test.js` checks distinct CLI and ACP wait reasons without a false start. |
| C36R15-T26–T29 | The delivery audit maps the 21 historical differences to current expectations and gives separate original CP1–CP3 evidence. Earlier evidence applies to its recorded scope. `c36r15-compound-context.test.js` combines staggered Worker receipts, partial packing, invalid Decision correction, disk reopen, repeated text under a new request ID, a different profile and exact scoped retrieval; installed-provider and combined MCP/withdrawal coverage remain separate. |
| C36R15-T30 | `c36-continuity-comparison.mjs --r15` pins R14 and runs independent warmups and ABBA for restored-path wire measurements. Native usage, quality and costs require separate measurements. |
| C36R15-T31–T36 | The external package carries individual native cards, review and exact-SHA checks, workflow conclusions and artifact provenance. |

## C36-R16 verification

Baseline `40ecb48c81daa97aeb61699843acb87b7a0af46f`. The expanded review found product gaps beyond the R15 addressed-Stop coverage; keep criterion assertions, execution boundaries, exact-revision results and missing combinations separate. The previous external 433-row matrix is historical; a name match is not evidence that a requirement was asserted.

| Criterion | Repository evidence and verification boundary |
|---|---|
| C36R16-T01 / A320,A323,A344 | `tests/integration/c36r15-acp-lifecycle.test.js` R16 cases use actual ACP SDK held acquisition, independent allocation trace, shutdown/attachment-close/addressed Stop, delayed correlated pre-prompt result, exact Store reopen and repeated inputs. Repeated interruption before restoration preserves a restricted known target. An interrupted restore carries negative evidence only when the RPC may have reached its peer; explicit absence still permits fresh setup. The distinct RPC cancellation-error controls verify canonical, bounded, referenced host diagnostics for original/replacement targets and both restore methods; foreign attempt/ref, wrong alias/code, oversized or malformed message, extra fields and non-transport provenance must not turn a conflicting late body into a valid repeat. No new acquisition when release or target is unknown. A known target is recovery-only; positive reuse is not granted by local cleanup or cancellation. Crash before any durable receipt remains a separate limitation. `c36r16-legacy-cancellation.test.js` validates the authentic R15 shutdown/fresh-success snapshot through disk Store reopen without granting the old unsafe admission rule. |
| C36R16-T02 / A327,A329,A350,A351 | `tests/contracts/c36r16-compaction.test.js` validates 256/257-byte ID boundaries, terminal chunks, identity count and byte saturation, capture omission independent of interruption coverage, and Controller/Worker isolation using actual SDK traffic. Existing replay and outer ACP multiplex controls remain distinct. Installed-native compaction UNVERIFIED. |
| C36R16-T03 / A299–305,A342,A343 | `tests/integration/c36r16-handoff-resources.test.js` checks zero unrelated body reads across 0–10,000 attempts, unselected multi-block originals, identical output bounds, selected output-only positions/late attribution and ambiguity, and 10,000 selected report receipts with exact totals, byte-bounded suffix and impossible report controls. Source grant, related/positional query, artifact and post-await authority tests are separate, not implied by resource counts. Scope-independent journal traversal and relevant pointer-prefix identities remain necessary; no unbounded unrelated bodies or wrappers. Peak memory under native contention remains UNVERIFIED. |
| C36R16-T04 / A295–298 | `tests/integration/c36r16-catalog.test.js` explicitly requests pages of eligible pairs for an oversized role through actual Application no-MCP next-turn selection and MCP discovery, changes authorized grants, rejects stale cursors, and checks category fallback, impossible pairs and unavailable identifiers. No probe dispatch or authority expansion. Native-model discoverability and task quality remain UNVERIFIED. |
| C36R16-T05 / A313,A341,A343 | `mcp-bridge-limits.test.js`, “C36.7 help uses actual tool aliases and pages capability guidance without invoking tools” checks multi-topic, unknown topic, pagination, aliases, no external call and closed invocation. `c36-worker-eligibility.test.js`, “an invalid Worker request stays representable through decoding” and “mixed valid, ineligible and unavailable Workers isolate refusal by action id” check recognizable missing roles and zero dispatch for invalid siblings. `c36r1-controller-selection.test.js`, “Worker sees one retrievable record without its body or an unknown ref”, and `c36r9-context.test.js`, “an unselected Worker port cannot materialize a full Finding or original user turn” check scoped count and unavailable unselected read. These assertions are not a complete graph, artifact, authority-race or no-side-effect acceptance of their whole criteria; retain those gaps. |
| C36R16-T06 / A285,A325,A326,A355 | `c36-continuity-comparison.mjs --r16` matches the R15 synthetic SDK workload with separate warmups and ABBA. Exact candidate static, full regression, resource, comparative, distribution and PTY evidence is recorded externally, including failures and unavailable native checks. N36-01–21 require independent installed-client evidence. |

## C36-R17 verification

Baseline `d286c4b92c59a4fad39ecb473cc0accda76bc899`. The expanded review reproduced four remaining defects on R16 and R15. Scope is specific to those corrections and the normative-document/evidence inconsistencies. Existing C36 and historical revision acceptance requirements remain distinct; neither the synthetic peer nor a passing stock suite verifies N36. The R17 delivery inventory includes the 753 previously indexed original and revision criteria, including R1–R8 and the six R16 groups omitted by the 433-row R16 delivery template, plus these six correction groups. Rows without fresh direct evidence do not acquire a new PASS.

| Criterion | Repository evidence and verification boundary |
|---|---|
| C36R17-T01 / A315,A323,A344 | `tests/integration/c36r15-acp-lifecycle.test.js` R17 peer-cancelled restore cases exercise resume and load after actual SDK request entry; retain native CANCELLED/not_sent and an independent negative receipt. A compatible new-only fallback does not run; an unrelated Operation and confirmed same-target recovery remain possible. Distinguish auth, explicit missing, before-RPC and addressed Stop. Gates hold the outer invoke return after completed adapter setup and trigger Stop/shutdown/attachment-close or deadline. Exact witnessed negative restore or first acquisition retains local versus provider diagnosis, current ownership fence, and previously scoped stderr. Missing, foreign, model-claim and extra provider output pointers are not promoted. `c36r17-legacy-restore.test.js` loads authentic R16 old-writer journals including subsequent completed and ambiguous acquisitions without rewriting history or inferring release. Installed provider release, crash before a receipt and independent route physical resource ownership remain UNVERIFIED. |
| C36R17-T02 / A327,A329,A350,A351 | `tests/contracts/c36r17-compaction-continuity.test.js` uses real SDK across resume/load, Store reopen and the next serialized Controller prompt; chunk payload is preserved, unknown coverage never reports a definite false interrupted ID, explicit patch resolves uncertainty, fresh/replacement and independent sessions remain distinct. The R16 count/byte limits and replay controls stay in force. Installed-native multiplex and model use remain UNVERIFIED. |
| C36R17-T03 / A299,A305 | `tests/integration/retry.test.js` covers equivalent aliases, duplicate inline refs, retrieval set normalization, same actual context and provider key with one external fixture effect and independent sibling; changed order, exchanged grants and move from inline to retrieval refuse. Authentic R16 canonical and noncanonical hashes are checked after a cold Store reopen, never migrated. `worker-request-identity.test.js` retains changed authority, profile, role, content and constraint hash controls. Actual installed-native idempotency remains UNVERIFIED. |
| C36R17-T04 / A295–298,A348 | `tests/integration/c36r17-catalog.test.js` measures deterministic entry/grant read work for sparse and dense typed, pair and no-MCP projection; preserves exact membership, typed invalid/unavailable reasons, same-count changed membership/cursor rejection and actual Application/HTTP MCP result parity at the existing byte bounds. Reuses one eligibility predicate and current scope. Total explicit grants still must be read for counts; no constant-time or actual native model discovery claim. |
| C36R17-T05 / A305,A309–311,A315,A326 | Normative provider and context contracts distinguish fresh processes, resumed Controller sessions and primary delivery/reference selection. Historical status stays separate from current assertions. The external complete criterion index has 759 entries, not 759 successful tests. R16 exact five workflows were successful; do not treat an old pending-CI sentence as current evidence. |
| C36R17-T06 / A285,A325,A326,A355 | `scripts/c36-continuity-comparison.mjs --r17` measures the matched synthetic R16 and R17 restored path; run independent current tests, unchanged external archives, resource checks, regression, package/Nix distribution and PTY, and report hosted exact-SHA evidence separately. N36-01–21 require independently observed installed-client evidence; full native matched A–E remains open. |

## C36-R18 verification

Baseline `1eae6b79d650e501dbcc2c26362238ba2e0ec289`. Four reproduced review findings F18-01–04 remained on both R16 and R17. Revision-level engineering evidence, the original C36 criteria and installed-native acceptance are distinct.

| Criterion | Repository evidence and verification boundary |
|---|---|
| C36R18-T01 / A315,A323,A344,E13–16 | `tests/integration/c36r15-acp-lifecycle.test.js` R18 actual SDK cases cover five ambiguous resume/load outcomes, gated final adapter reply, each local close family, one negative not_sent receipt, separate native and local diagnoses, exact recovery-only route, no replacement of the unresolved S1, precise user input delivery and unrelated Operations. Ordinary response, peer cancellation, conclusive refusal/missing/release and historical-reader controls remain distinct. Delivery-only gated controls exercise acquisition auth and method absence when recovery is required, exact local/native causes, old-history unchanged, and reject missing, wrong-phase, extra reported or conflicting-marker pointers. The adjacent confirmed-close setter-refusal case is not inferred closed. The expanded external 90-case matrix, CLI and old-writer closures are reported with the exact delivery; no old unknown receipt is reconstructed and no physical native-provider release claim is made. |
| C36R18-T02 / A299,A305 | `tests/integration/retry.test.js` R18 cases verify effective optional skill/capability forms through Application submit and actual Store reopen, deduplicated ordered delivered input, preserved key and one effect, independently completed sibling, negative changed order/skill body/capability controls. Authentic noncanonical R17 writer receipt remains byte-identical and does not authorize a newly mismatched proof. |
| C36R18-T03 / A338,A339,E29,E30 | `tests/integration/c36r18-range-address.test.js` verifies byte-complete reconstruction, canonical and positional references, terminal one-byte exact envelope, genuinely impossible metadata, unchanged provenance, shared/ambiguous/shadowed position guards and independently bounded no-MCP packing. Actual SDK HTTP MCP, text ACP and CLI fixture prompt verify first full delivery and explicit history/range progress. Repeated adjacent budgets verify optional native metadata/omission markers cannot displace an otherwise fitting byte, while unrelated omission fields and source provenance remain intact. Installed provider/client remains UNVERIFIED. |
| C36R18-T04 / A299,A342,A343 | `tests/integration/c36r18-scoped-retrieval.test.js` verifies cold list/fetch/denied position and handoff, 0 to 10,000 attempts, independent real HTTP MCP ports, exact late aliases, frozen membership/preview/range, own publications and trusted shared source recheck, and submitted Operation/Worker grants. Old alias peers are tested at 0–10,000 outputs with zero unrelated metadata access and first surviving-slot/legacy ambiguity controls. Required identity scans remain proportional to the journal and relevant receipt; retained heap samples are not peak allocation, native memory or physical I/O. |
| C36R18-T05 / A305,A326,A338,E15 | `c36r9-acp-preparation.test.js`, “R9 ACP denies unproven preparation after disconnect-resume” specifically checks `[initialize,resume]`, no new or prompt, not_sent, effect none. `c36r9-context-wire.test.js`, “C36R9-T09/T10/T45/T48/T50 actual Controller wire / fallback” checks a different fresh target, one selected original, no ordinary repetition and exact answer. Map these actual current assertions without promoting composite or installed-native tests. The external 759-row prior criterion index is retained and extended by six R18 groups; criterion counts are not test counts. |
| C36R18-T06 / A285,A325,A326,A355 | `scripts/c36-continuity-comparison.mjs --r18` compares the matched R17 and current synthetic restore path with independent warmups and reversed samples. Run exact-source RED/GREEN, unchanged external archives, resource/full regression and PTY, locked package/Nix distribution and five hosted push workflows; paired synthetic Worker volumes and raw discrepancies are retained externally. N36-01–21 and full real-provider matched study remain UNVERIFIED. |

## C36-R19 verification

Baseline `a8eb8ca8f7671991dd8ff3d3275937953bc8fe19`. The review independently reproduced five grouped deficiencies F19-01–05. The correction-specific engineering checks below do not certify every conjunct of the original C36 criteria or installed-native execution. Preserve the previous 765 criterion groups and the raw archived outcomes; report all seven added groups and separately account for the original 72 A, 32 E and 21 N criteria.

| Criterion | Repository evidence and verification boundary |
|---|---|
| C36R19-T01 / A309–310,A322–323,A330,E13–16 | `tests/integration/c36r15-acp-lifecycle.test.js` R19 cases and the independent actual SDK/cold Store matrix exercise technical interruption after final native setup reply and during process cleanup, initial initialize/new/auth, bounded setter refusal with positive close, restore-auth including scoped stderr, known recovery targets and current method absence. Preserve exact non-send on proven receipt, distinct local and peer causes, one due original after a technical cancellation, no automatic resend on an addressed Stop or sent/unknown execution. Validate current capability/phase, exact pointers and provenance; do not infer missing facts from historical records. Read authentic pre-R19 journals without migration. |
| C36R19-T02 / A315–316,A320,A323,A344–345,A348,E13–16,E20 | R19 actual SDK and independent positive-close/disposition probes distinguish refusal, missing predecessor, exact released successor, early native completion, separately delayed outer result/close receipt and technical cancellation from permission to reuse either session. Verify both receipt orders, known-target probe only on ambiguous acquisition, late corroboration versus contradictory execution, independent Operations, genuine negative close and hostile address/evidence/generation/authority controls; no unsafe fresh session is admitted from unknown ownership. A confirmed adapter close/disposition is not proof of physical remote process release; missing historical facts are not reconstructed. |
| C36R19-T03 / A298,A308,A331–332,A334,E18,E30 | `tests/integration/c36r19-directory-budget.test.js` checks primary authorized directory prefix before optional preview/native enrichment, actual CLI no-MCP and resumed ACP wire, exact serialized budget ±1, sparse filtered cursor continuation, terminal cursor shape, omission attribution and full-budget parity; actual MCP query remains unchanged. Prior sparse traversal tests use a budget that really forces primary shortening rather than treating optional fields as required. |
| C36R19-T04 / A304,A336,A339,A342,E23,E29–31 | `tests/integration/c36r19-inline-range.test.js` checks actual HTTP MCP ranges for complete raw and structured originals, arbitrary UTF-8/JSON byte boundaries and interleaving, short and positional addresses, EOF/invalid_offset/true budget, no whole-source encoding on each page, bounded key enumeration and sparse scalar checkpoints, distinct sources/eviction and lifetime cleanup, changed shared snapshot and authority including a post-await recheck. R18 actual MCP/text/CLI range boundaries remain independently tested. A transient object enumeration, backward JSON rescan or new shared Store load can still require work proportional to the source; retained estimates and cumulative encodings are not a process-tree peak, latency or provider usage claim. |
| C36R19-T05 / A286–287,A327,A329,A350,E01–02,E27 | `tests/contracts/c36r19-compaction-capture.test.js` actual SDK and cold Store tests distinguish successful capture, rejected/throwing receiver or unrepresentable payload, and truly oversized updates, while authoritative compaction status and normal final answer remain independent. Later valid patch retains capacity; exact next Controller coverage is visible and no replay is promoted to current capture. Existing R16/R17 identity and compaction lifecycle limits remain authoritative. |
| C36R19-T06 / A321,A328,A347,E04,E18–19,E24,E26,E28 | The independent engineering evidence verifies actual changing negotiated bridge availability (six three-turn SDK series), discovery separately from use, no-MCP continuation and explicit reread, and equal opaque session/tool/request IDs of two concurrent independent Operations. Recheck the 125 original criterion overlay against exact assertions, retaining separate gaps and no native promotion. Prior evidence remains attached to its original SHA and scope. |
| C36R19-T07 / A285,A325–326,A355 | `scripts/c36-continuity-comparison.mjs --r19` compares R18 and the current restored synthetic path with independent warmups and reversed samples. Run locked static, regression, PTY, resource, comparative and distribution checks and unchanged external archive at the exact candidate; report all five hosted workflows and any historical raw discrepancies separately. Full native direct A–E comparison, real usage/cache/quality and N36-01–21 remain UNVERIFIED. |


## C36-R20 verification

Baseline `7c5843d72d4daeb64db74e532f464271feb00b11`. Correct the independently reproduced F20-01–06 and the separate Worker-help guidance gap D20-01. The following eight engineering groups add to the 772-group earlier criterion index; trace each to the actual receiving boundary. An evaluated subcondition is not the whole original criterion or installed-native execution.

| Criterion | Repository evidence and verification boundary |
|---|---|
| C36R20-T01 / A310,A320,A322–323,A330,E06,E15–16 | Actual SDK and cold Store: an independently proven pre-prompt non-send and exact acquired resource release for setup failure must survive technical interruption, including model readback refusal, an internal RPC error and an acquired replacement whose binding exceeds the durable byte limit. The bounded size witness contains no native ID; unknown close remains fenced. Exercise initialization, ordinary/required restore and replacement, ordinary completion, deadline/shutdown/attachment-close and addressed Stop. Keep cause, delivery certainty, scope, authority and physical release limitations distinct, with original/new literal counts and precise wire route. |
| C36R20-T02 / A316,A322–323,A330,A344,A348,E15,E20 | Actual before/after cleanup-grace callbacks and handle acknowledgement, real deadlines, matching host bookkeeping and native evidence; terminal receipt and late originating-attempt settlement under unchanged authorized generation only. Cold Store, older writer compatibility, exact recovery target, stale/foreign/revoked/contradictory/absent evidence controls, no new grants or unknown-source prompt replay. |
| C36R20-T03 / A320,A322–323,A345,E13,E16 | Exact sessionNotFound for a completed current replacement on close permits the authorized next fresh session, not reuse of an absent replacement and not replay of sent input. Compare normally acknowledged close, wrong session, extra-field, unknown and interrupted close across resume/load, ordinary and technical receipts. Separate independent Operation progress. |
| C36R20-T04 / A286–289,A347,E02,E26 | Actual ACP receive and outer permission relay; unrepresentable or rejected optional tool capture never leaves stale superseded metadata, false complete history or loses current anonymous result boundaries. Explicit deny alone; current or unknown metadata, exact scoped identity, truthful loss, lawful sparse/clear/unchanged and oversized controls, independent final result, cold Store and later authorized retrieval. |
| C36R20-T05 / A288,A336,A342,E23 | Actual HTTP MCP live evidence range reads preserve UTF-8/JSON bytes and bounded per-page copying in the same live value; verify offset/zero/EOF, canonical and positional addresses, replacement/eviction and closed lifetime; never cache authorization across calls or retain evicted values. Compare cumulative full-source encoding separately from peak RSS and native provider usage. |
| C36R20-T06 / A296,A298,E04,E18 | Actual MCP and no-MCP compact Catalog; an individually unrepresentable authorized entry must not hide a later ordinary entry when a truthful progress descriptor fits. Preserve explicit omission and query/membership-bound cursor, exact typed lookup, unauthorized exclusion, true impossible minimum and exact serialized byte limits. |
| C36R20-T07 / A312,A314 | Worker-specific read-only help for already-authorized context/user/history, no implied permission to broaden a grant or assign next Controller context. Verify actual scoped tool calls and missing/forbidden lookup controls. |
| C36R20-T08 / A285,A325–326,A353–355,E17,E21–22,E32 | Re-run exact candidate static, full regression, PTY, resource and package checks, original scoped archive and historical raw discrepancies, direct registry and matched R19 restored-path samples via `scripts/c36-continuity-comparison.mjs --r20`. Preserve the original 125-row and previous 772-row criterion overlay, exact SHA five hosted workflows and native gaps. Actual configured providers and full matched direct-provider study remain UNVERIFIED. |


## C36-R21 verification

Baseline `8ed7c85be6610eebc75cf8eb0d749a6fbc3f72e3`. The attached formalization defines the expected independent facts and transition rules; its abstract matrices are not end-to-end coverage. Preserve prior criteria and report incomplete conjuncts separately.

| Criterion | Repository evidence and verification boundary |
|---|---|
| C36R21-T01 / F21-01–03,06 / A310,A320,A322–323,A330,E06,E15–16 | `tests/integration/c36r15-acp-lifecycle.test.js` R21 matrix: actual SDK resume/load, ordinary/deadline/Stop, bound and restricted predecessor, setter cancellation, absence and safe abandonment, no-handler and ambiguous control, same-target completed result, exact next wire route and literal counts, cold Store. |
| C36R21-T02 / D21-01 / A316,A344,A348,E20 | R21 optional diagnostic omission, tagged phase/target/ref/retirement corruption controls and actual delayed cleanup with real deadline, plus retained R15–R20 historical and current authority controls. Untested permutations and markerless historic ambiguity remain UNVERIFIED. |
| C36R21-T03 / F21-04,07–08 / A285–289,A335–336,E02 | `tests/contracts/c36r21-boundaries.test.js` actual native message identities (empty/nontext/text), captured repeated and unknown tool identities after saturation, observed and terminal update counts and unknown coverage; cold reopen. |
| C36R21-T04 / F21-05 | `tests/integration/c34-knowledge-publication.test.js` and `c34r1-authority.test.js`: selected, live, own and forbidden support/revision references with unchanged retrieval grant and atomic publication. Existing identity-conflict disclosure remains open. |
| C36R21-T05 / F21-09,12 / A304 | `tests/contracts/c36r21-boundaries.test.js`: reject lossy embedded Unicode, valid supplementary original, split pairs and ordered offsets, exact per-block decoded-byte count. Equal-byte fragmented resource measurements are engineering evidence, not a latency or peak-resource guarantee. |
| C36R21-T06 / F21-10–11 / A291–294,A298,A340–341,E18 | `tests/integration/c36-worker-eligibility.test.js` and `tests/contracts/c36r21-boundaries.test.js`: advisory shared eligibility, valid sibling dispatch, exact final serialized pair, escaped/Unicode identifiers and one-byte refusal. Actual no-MCP ACP prompt checks the exact 8192-byte pair and one-byte excess; broader MCP boundary combinations remain separately assessable. |
| C36R21-T07 / A/E/N | Exact-candidate full regression, comparative/resource/distribution and PTY results, matched R20 restored path via `scripts/c36-continuity-comparison.mjs --r21`; preserve historical criterion index and report results separately. Installed N36-01–21, real-provider matched A–E, untested interleavings and actual physical/peak limits remain UNVERIFIED absent independent execution. |


## C36-R22 verification

Baseline `e68429ee02b70b4862c4be203027e6d60434912b` (R21). Preserve the prior acceptance matrix and original C36 objectives; these added repair groups represent concrete tested subconditions, not complete native acceptance.

| Criterion | Repository evidence and verification boundary |
|---|---|
| C36R22-T01 / F22-01,02 / A310,A316,A320,A322–323,A330,E06,E13–16 | `tests/integration/c36r15-acp-lifecycle.test.js`: actual SDK and cold Store around cancelled initialize and exact new-session method refusal; initial, ordinary and required known predecessor, resume/load, ordinary/deadline/shutdown/attachment close/Stop, exact target/order/literal counts and ambiguous controls. Native physical state is not inferred. |
| C36R22-T02 / F22-05,D22-01 / A316,A320,A321,A323,A344,A345,E20 | Current witness validation distinguishes scoped delivery, current acquisition and predecessor relation at append/replay; same fact after late cleanup and old-format compatibility. Deliberately indistinguishable nonconforming peer observations are a protocol trust boundary, not a proof of remote state. Missing required proof remains unknown. |
| C36R22-T03 / F22-03 / A299,A300,A343 | `tests/integration/c36r22-worker-findings.test.js`: original Worker selected/own scope at explicit publication and result admission, ordinary/late/cold and local commit-retry, valid relationships as positive controls, independently retained result; no grant expansion. Chosen and unchosen original user refs are separate controls; the C32 late-delivery test selects its original under C36.4 without changing its delivery assertions. Historical receipt reading and current authoritative scope remain distinct. |
| C36R22-T04 / F22-04 / A298,E18 | `tests/contracts/c36r22-catalog.test.js`: bounded final directory size, independent small-catalog exhaustive oracle, exact-fit and one-byte excess, escaped Unicode and digit-count boundaries; external stock CLI/SDK actual first-prompt actionable pair and Worker dispatch controls. |
| C36R22-T05 / A285,A325–326,A355 / A/E/N | Frozen external R22 review matrix uses exact SDK sequences including target IDs, next original/new receiving counts, local terminal cause, cold reopen, separately measured native capture, ordered input and Catalog/preflight controls. Full regression, PTY and five hosted workflows refer to exact reported SHA; all N36 and real-provider A–E remain separately UNVERIFIED. |

## C36-R23 verification

Baseline `599108f4d9e5e59d9be617e798effbcafc534e2e` (R22). These repair groups extend, not replace, prior C36 criteria and do not certify the installed native acceptance cards.

| Criterion | Repository evidence and verification boundary |
|---|---|
| C36R23-T01 / F23-01 / A316,A320,A322–323,A344,E15,E20 | `tests/integration/c36r15-acp-lifecycle.test.js`: current acquisition ambiguity before/after grace, known recovery-only binding versus unavailable target, exact prior retirement, close refusal, ordinary and restricted predecessor, resume/load. Verify next actual native RPC and cold Store; never interpret local detachment as positive release. |
| C36R23-T02 / F23-02 / A310,A322–323,A330,E10,E16,E20 | Same receiving boundary: correlated peer-cancelled restore before/after grace retains the exact target and original due input. Addressed Stop withdraws only the addressed original. Local and native diagnostics remain distinct; exact generation/ownership, duplicates and genuinely unrelated receipt controls. |
| C36R23-T03 / F23-03 / A310,A316,A322,A330,E04,E15 | Same SDK/Store fixture: unadvertised or precisely unavailable restore, ordinary acquisition refusal with/without optional diagnostic, local deadline/shutdown and both methods. No new acquisition, no prompt before refusal, old and new originals each once on next admitted delivery; no asserted retirement of unrelated prior target. Unknown sends and incompatible evidence retain fail-closed classification. |
| C36R23-T04 / A/E/N | Frozen external R23 before/after, real timer and no-return-delay comparisons plus R22 lifecycle/control cases; exact candidate, original 125-criterion overlay and regression evidence delivered separately. Native N36-01–21 and matched real-provider A–E remain UNVERIFIED. |


## C36-R24 verification

| Criterion | Repository evidence and verification boundary |
|---|---|
| C36R24-T01 / F24-01, A310,A315–316,A319,A322,A330 | `tests/integration/c36r15-acp-lifecycle.test.js` R24 wrong-model cases: close absent, refused and confirmed, resume/load, exact model/target and X/Y receiving counts, cold decode. Never execute with the old model. |
| C36R24-T02 / F24-02, A310,A320,A322–323,A330 | R24 retired-predecessor cases: ordinary/restricted predecessor, optional diagnostic present/omitted, ordinary/deadline/shutdown/Stop, resume/load, cold Store and X/Y exactly once unless withdrawn. Existing after-grace R23 tests remain mandatory. |
| C36R24-T03 / F24-03, A288,A300,A343 | R24 private receipt cases fetch known and positional refs before listing, range fetch, page results and prompt; allowed neighboring diagnostic remains complete and readable. Host reader retains private proof in the journal. |
| C36R24-T04 / F24-04, A316,A354 | R24 wrong-model tests verify independent structural and configured-adapter snapshot reads, rejection by a refusing reader, corrupted binding, missing body and missing pointer; R14 late supplement/contradiction and R23 late current-owner controls remain mandatory. |
| C36R24-T05 / A310,A315–323,A330,A344–345 | `tests/core/c36r24-lifecycle.test.js` tests all 4,176 frozen normalized input IDs and delivery refinement using production projections, no oracle runtime import. This establishes the normalized projection boundary only, not a proof of every ACP/Store event order. Independent 62-row paired SDK/Store comparison and 92-row historical lifecycle evidence distinguish protocol limits. |
| C36R24-T06 / A285,A325–326,A355 | Exact candidate full regression, local resource/fixture checks, five CI workflows and distribution result in engineering delivery. Installed-native N36 and real-provider matched A–E remain UNVERIFIED until separately executed. |

## C36-R25 verification

| Criterion | Repository evidence and verification boundary |
|---|---|
| C36R25-T01 / F25-01, A343 | `tests/integration/context-continuity.test.js` checks current, legacy and pointer-only private identities, the retained visible neighbor and ordinary output without a captured body, full and reduced work-map rows, stable cursor traversal and unchanged journal positions. Repeat the independent R25 SDK/Store wire matrix and R18 scoped retrieval controls; exact-candidate results are recorded in the engineering delivery. |
