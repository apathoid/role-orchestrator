<a name="адаптивный-reasoning-effort"></a>
# Adaptive reasoning effort

**Status: C11R is implemented and verified on automated fixtures; support for specific external models/versions and native CLI/ACP and Zed probes remain UNVERIFIED.** This extends existing executor selection and the single coordination loop. It introduces no separate Router, scheduler, complexity classifier or mandatory delegation.

<a name="1-владение-и-границы"></a>
## 1. Ownership and boundaries

The Controller assesses complexity, uncertainty, requirements and the value of further work. It chooses specialist profile and reasoning level, its own next-turn effort, and whether to continue independently, delegate or finish. The model may change its decision after new observations or continue reasoning with already available context.

Host validates decision shape and identity, selection membership in the trusted catalog, authority, cancellation and resources. Application resolves user-defined level → native effort mapping. The adapter checks technical support and delivers the value through the specific provider contract. Core does not know native names, flags or ACP option IDs.

No mandatory external event between independent Controller turns. No special quotas on effort changes, ban on lowering, rule to increase after N errors, Host judgment of turn utility or mandatory specialist for deeper analysis. No separate mechanism preventing cyclic effort changes is introduced. Possible changes are considered on actual observations, not speculative risks.

Ordinary operation limits, cancellation and unknown-effect rules apply to every invocation. These are not new reasoning restrictions. Authorized independent work does not guarantee each turn is useful; Host does not assess it semantically.

<a name="2-доверенная-конфигурация-профиля"></a>
## 2. Trusted profile configuration

Config remains **schemaVersion: 1**; C24 replaces former inline mapping/default with trusted templates. There is no migration: old `profile.reasoningEffort`/`defaultReasoningLevel` are rejected. Absence of a profile reference preserves native mode.

```json
{
  "features": {
    "reasoningEffort": {
      "standard": {
        "default": "medium",
        "options": [
          {"id":"native"},
          {"id":"medium","nativeValue":"medium"},
          {"id":"xhigh","nativeValue":"high"}
        ]
      }
    }
  },
  "profiles": {
    "primary":{"provider":"provider-a","model":"model-a","features":{"reasoningEffort":"standard"}},
    "unmanaged":{"provider":"provider-b","model":"model-b"}
  }
}
```

Configuration fragment; native values are illustrative, not evidence of real agent compatibility. A template may be shared across profiles. Logical IDs are nonempty and unique within a template; suggested levels `minimal`, `low`, `medium`, `high`, `xhigh` are not a closed enum. Default is required and references an option even for a single option. Order does not imply strength; distinct logical IDs may map to identical native values. `native` is explicitly available only when declared, has no nativeValue and sends no override. Project preferences, model and skill cannot add mappings/authority. The model sees logical levels, not private mappings.

One provider/model may have multiple profiles for existing reasons. A separate profile per effort is unnecessary. The effective setting for an invocation overrides native default only for a selectable choice; the adapter must verify and document precedence. Native mode retains native setting precedence.

<a name="3-каталог-и-выбор-специалиста"></a>
## 3. Catalog and specialist selection

The model-facing profile catalog contains `reasoning: {mode: "native"}` or `{mode: "selectable", levels: [...], defaultLevel: "..."}`. Report available support information with source and provider/model/session scope. Trusted declaration, known adapter support and a specific session's response are distinct. Do not equate unknown with unsupported.

The Controller does not need native mapping or launch settings; the adapter receives the resolved value separately. Do not deliver secrets or unbounded provider payloads in the catalog.

The existing delegate Action accepts optional `reasoningLevel`:

```json
{
  "actionId": "review-concurrency",
  "kind": "delegate",
  "profileId": "specialist",
  "reasoningLevel": "xhigh",
  "objective": "Verify correctness of concurrent recovery",
  "contextRefs": [],
  "dependsOn": [],
  "expectedResult": "Conclusions, supporting grounds and remaining uncertainties"
}
```

If absent, use the selected selectable profile's default or native. An explicitly requested missing level produces a specific action refusal before model prompt; independent authorized actions continue. Controller receives the reason and current available choices. A missing default is not resolved by selecting the first option arbitrarily.

Different actions in one operation may use different profiles/levels. The next action may change effort in either direction. A running invocation is not reconfigured. Effort is an invocation parameter, not a mandatory stage, role, judgment of evidence sufficiency or change of permissions.

<a name="4-следующий-ход-controller"></a>
## 4. Next Controller turn

The initial Controller uses the selected profile default or native. Decision accepts an optional field for dynamic selection:

```json
{
  "nextController": {
    "reasoningLevel": "xhigh",
    "continue": true
  }
}
```

This is a Decision fragment; the existing contract's other required fields remain.

- `reasoningLevel` is selected from the current authorized Controller profile. Changing the Controller profile itself is not part of this extension.
- `continue: true` is the model's explicit decision to make another independent turn, including with unchanged context and effort. No action, user reply or external executor event is required.
- `continue` may be omitted when another decision already entails a next turn, e.g. after specialist results. A setting change alone without substantive control action does not trigger an automatic invocation.
- `nextController` is nonempty: level, `continue: true`, or both. Level without continue requires valid additions/cancellations/wait or another specified basis for a next turn. Empty Decision remains INVALID_PROPOSAL.
- `nextController` is incompatible with finalAssessment and clarification: after completion or user reply the new cycle starts at the effective default. Worker waiting permits level with waitPolicy, but `continue: true` and waitPolicy are mutually exclusive.
- Additions and `continue: true` are compatible: ordinary coordinator launches eligible workers, next Controller receives pending/results snapshot under shared limits. No new scheduler, mandatory waiting for all workers or second competing Controller.
- Selection is **one-shot**: applied to the next new Controller invocation, then default unless the model makes another choice. Continue without level uses default. It is not a sticky global setting. Catalog/context show current actual choice, default and pending selection.
- Accepted decision and binding of its selection to the next attempt are durable. Decision replay, CAS retry or redelivery do not consume twice. The first new Controller attempt, including a correction invocation, consumes the choice; result redelivery is not a new invocation. The C24-R3 reservation/crash-gap rule applies jointly to reasoning and history selections: technical recovery may retain the pending selection if the previous reservation never reached dispatch or a terminal receipt before recovery; explicit continuation supersedes it. See [accepted input and selection](CONTEXT_AND_RECOVERY.md#c24-r3--literal-input-and-unified-selection-boundary).
- Pending selection unused before crash survives technical recovery even if generation counter increased. Only explicit user continuation/superseding decision clears prior pending selection and uses current default; historical routes stay unchanged. If dispatch may already have occurred, do not consider selection unused and automatically replay the attempt.
- Consecutive independent turns, including alternating levels, are permitted up to the ordinary overall resource limit. No effort-specific anti-loop gate.

<a name="неподдерживаемый-выбор-controller"></a>
### Unsupported Controller selection

If Controller requests an unknown/unsupported level for itself, or the adapter explicitly cannot apply it, **show the user a technical error**. Same for unsupported initial default.

Do not automatically start a correction session at previous effort, silently downgrade, replay with default or force delegation. Preserve operation, reason, profile/level, available choices and progress. Use existing technical waiting/result path, not a new state machine. Continuation requires explicit user resume after valid configuration/decision; prior resource use remains.

Independent already authorized worker actions are not cancelled because of a Controller setting error; retain their results. Own selection error applies to next Controller dispatch, not automatically to all additions. Do not invent subsequent actions without a new valid decision. Public APIs, CLI and ACP expose the error explicitly, without empty success or false complete.

Do not confuse unsupported settings with missing acknowledgment. The latter is not this error.

<a name="5-разрешение-dispatch-и-provenance"></a>
## 5. Resolution, dispatch and provenance

Ownership is explicit:

| Stage | Owner | Preserved meaning |
|---|---|---|
| Mapping | Trusted configuration | Authorized level → native effort |
| Selection | Controller or deterministic default | Requested level and selection source |
| Materialization | Application/catalog resolver | Resolved native value and configurationRef |
| Delivery | Provider adapter | What was delivered and through which supported interface |
| Acknowledgment | Provider via adapter | What source confirmed/rejected, if reported |
| Result applicability | Model | Adequacy of information for the task |

Extend existing Profile/Catalog, Action, Decision, Invocation and Attempt.route. No separate execution entity or second reasoning history is needed.

Invocation carries an immutable resolved choice. For a new route use `reasoning: {mode: "native"}` or `{mode: "selectable", level, nativeValue, selectionSource}`, where selectionSource distinguishes `model` and `default`. configurationRef, profileId, providerId, model and idempotencyKey remain for reproducibility. Logical request is stored in Decision/Action; specific route records resolved attempt assignment. Do not reconstruct native value retroactively from new config.

Route is dispatch intent, not evidence of setting delivery or execution. Adapter submission/acknowledgment facts are correlated observations with attemptId, source and time; route is not rewritten. Missing observation means missing information, not refusal.

Distinguish `configured` (authorized by config), `submitted` (adapter delivered value) and `acknowledged` (provider confirmed setting). This is a minimal vocabulary of facts, not mandatory gates. Even acknowledgment does not measure internal reasoning or establish response quality. Host-observed delivery and provider-reported confirmation have distinct provenance.

On snapshot reads, explicit logical level of an accepted Controller Decision or Worker Action requires recorded selectable mode, corresponding level and model selectionSource. Matching but contradictory copies of route in journal and attempt fail validation.

Old snapshots without reasoning are read as **historical invocation setting not recorded**. This is not the same as native default for an absent field in new config. Do not discard historical observations/findings or infer effort from model name.

Replay with the previous idempotencyKey requires effective provider request equivalence under adapter contract, including model/effort and other material parameters. For new worker attempts Host retains materialized input requestHash in route (including objective, expectedResult, instructions/skills, selected context and constraints). Mismatched requestHash, unknown historical hash or changed route prohibit provider_idempotency replay; external attachments also prohibit it because matching refs do not establish actual byte immutability; alternative user_approval/no_effect bases are unchanged. Matching level is insufficient after mapping change. Unknown historical parameters cannot establish equivalence. New effort does not authorize replay of an unknown effect. Independent new reasoning remains allowed.

<a name="6-адаптеры-и-ошибки"></a>
## 6. Adapters and errors

| Situation | Required behavior |
|---|---|
| Value not authorized by profile | Specific refusal before prompt; worker → Controller, own Controller → user |
| Supported delivery method, no separate acknowledgment | Invocation allowed; submission recorded, acknowledgment unknown |
| Provider explicitly rejected setting before prompt | Do not send prompt with substituted value; specific error |
| Provider confirmed value | Preserve provider-reported fact without quality inference |
| Mismatch/refusal detected after possible prompt dispatch | Preserve results and actual effect information; report mismatch, no automatic replay |
| Diagnostic metadata unavailable | Do not block invocation solely because metadata is missing |

Absence of a reliable way to deliver selected settings is a capability error. Absence of separate acknowledgment after delivery via supported contract is informational uncertainty. Do not combine into one `confirmed` gate. Do not confuse effort uncertainty with unknown external effects.

**CLI:** verify the installed version's official contract and precedence over native profile; pass parameter as separate argv without shell interpolation. Native mode adds no override. Adapter does not reconstruct effort from task text. Specify flags/keys only after checking, including errors and cancellation.

**Generic ACP:** use the specific agent/model/session capabilities. First select model, then obtain current config options, select an unambiguous selector, validate value and perform supported request before prompt. Selector is defined by documented protocol contract or explicit trusted adapter configuration. Do not guess by regex/name/first similar option; do not assume reasoning category is mandatory for every ACP agent. Model changes may change options. Missing sufficient acknowledgment alone adds no gate. Parallel attempts must not change each other's effort; settings belong to their session.

**Plugins:** same common Invocation/ProviderPort. An adapter may implement another native representation without provider branches in core. Native profiles of old extensions continue working. If an extension cannot support a selectable setting, refuse that selected capability explicitly; do not silently ignore the field.

<a name="7-диагностика-и-качество"></a>
## 7. Diagnostics and quality

Inspect/trace/export show profile/model, logical level, default/model source, mapping/configurationRef and available submission/acknowledgment facts with attribution. Controller additionally exposes reason for next turn (decisionId), pending/consumed selection and specific error. Historical routes are interpretable without current plugin or original config. Preserve existing redaction, bounded output and capture rules; hidden chain of thought is not required.

All invocations, including independent Controller and failures, are accounted for by existing ledger. Native usage remains measured or unknown; do not invent level prices. Levels do not alter authority, concurrency, ownership, cancellation or recovery rules.

Tests with controlled decisions establish coordination correctness, not LLM selection optimality. Real probes must separately establish support of specific providers/versions and observed benefit: result quality, time, available usage and unnecessary delegation. Efficiency is a verifiable goal, not a promise of automatic improvement with high effort.

<a name="8-фактически-реализованные-границы-и-проверка"></a>
## 8. Implemented boundaries and verification

- Schema v1: `features.reasoningEffort` and explicit profile template references are accepted by trusted decoder, not project preferences. The model sees only `mode`, logical levels, default and source; **not** native mapping values. Missing field in old snapshot/route means `not_recorded`, not today's chosen default.
- `Action.reasoningLevel` is validated on admission of the specific worker. `Decision.nextController` with `continue:true` permits an independent new Controller turn without new events/delegation; choice binds via `reasoningDecisionId` to one attempt and is recorded in `Attempt.route.reasoning`. Explicit user continuation clears pending choice; technical recovery does not consume it.
- ProviderPort `supportsReasoningSelection: true` confirms adapter **can accept** selectable choice. Old plugins without flag execute native; selectable is refused before `open()`. This declares a supported path, not native ACK guarantee.
- Codex CLI: for selectable profile add `-c model_reasoning_effort=<nativeValue as JSON string>` to specific attempt argv; `native` adds no override and retains profile via `--profile`. Value is not constructed from model prompt or executed by shell. Actual Codex version and confirmed behavior require separate verification.
- Generic ACP: after model selection, adapter uses a single `select` selector of category `thought_level` from `session.configOptions`, validates native value, calls `session/set_config_option`, verifies effective value and unchanged model before `session/prompt`. Agents not publishing such a selector do **not yet support selectable** in this adapter. Protocol fixtures do not establish compatibility of all ACP agents.
- `operationTrace` shows requested/source/effective choice, configurationRef, dispatchCertainty and recorded ACP config-option acknowledgment if available. Absence is `not_recorded`, **not** failure. Separate setting acknowledgment does not measure internal reasoning. Trace/export are size-bounded and redacted, but operator must not include secrets without trusted redaction configuration.
- Unsupported own Controller level yields explicit `CAPABILITY_UNAVAILABLE` with operation/profile/known levels, without fallback. Continuation requires user follow-up/resume with current trusted config. No level receives a special quota or intelligence ranking.

Detailed automated and native probe protocols are engineering materials and are not shipped with the product. C12 verifies the integrated product separately.

<a name="проверка-реальных-моделей"></a>
## Real model verification

Automated A44–A54 scenarios verify configuration, selection, journal, idempotency and delivery on doubles/fixtures. They do not establish a particular Codex CLI/ACP agent version's actual ability to apply requested effort or improve result quality. Separate native checks must record version, model, declared choices, set/launch facts and received response; missing provider ACK is not evidence of non-support. External native acceptance and real Controller behavior remain UNVERIFIED.

<a name="c24--пользовательский-default"></a>
## C24 — User default

User settings specify initial Controller reasoning default and default after one-shot model selection finishes. They do not alter Worker defaults or constrain model selection. Accepted logical/native choices, binding identity and source are recorded for the generation; incompatible changes to accepted mapping during recovery are not replaced by current default. Explicit continuation may accept new settings. Native sentinel sends no override. See [common settings](PROVIDERS_AND_CONFIGURATION.md#c24--shared-user-settings).
