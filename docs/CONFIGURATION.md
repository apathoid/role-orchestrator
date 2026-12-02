# Configuration

This guide describes typical usage. The normative contract, complete field meanings, precedence, provider-specific bindings and resource restrictions are in [providers and configuration](PROVIDERS_AND_CONFIGURATION.md) and the [v1 JSON schema](../src/application/configuration/config-v1.schema.json).

## Minimal configuration

Save a UTF-8 JSON file in a trusted location. The default is `$XDG_CONFIG_HOME/role-orchestrator/config.json` or `~/.config/role-orchestrator/config.json`. Use `--config FILE` to select another logical path.

A Generic ACP provider example (replace the executable path and model with actual values):

```json
{
  "schemaVersion": 1,
  "providers": {
    "agent": {
      "adapter": "acp",
      "launch": {"command": "/absolute/path/to/your-acp-agent", "args": [], "env": {}}
    }
  },
  "profiles": {
    "primary": {"provider": "agent", "model": "configured-model"}
  },
  "controllerProfile": "primary"
}
```

The Codex CLI adapter uses `"adapter": "codex-cli"` and the configured native Codex CLI/model. A launch command and arguments may be configured where supported. The presence of an adapter does not prove that the configured native executable, model or account is usable. Native authentication and permissions remain native.

Profiles associate providers, models and optional settings. Roles may provide instructions and preferred profiles, for example a reviewer role. A role is not a mandatory stage. The Controller chooses its own strategy and delegation. Configure only the capabilities needed for the task.

## User settings and features

Logical templates under `features.<kind>.<template>` define a default ID and options with ID, optional name/description and nativeValue. Reference the template from `profiles.<id>.features.<kind>`. Supported kinds are reasoningEffort, collaborationMode and approvalMode; provider-specific transport selectors are defined by `providers.<id>.featureBindings.<kind>`. Use actual native identifiers, not guessed ones.

An absent feature or a declared option with ID native preserves the native configuration without an override. Unsupported required settings are reported rather than silently emulated. Old inline reasoning mappings are not accepted; there is no migration.

Use `role-orchestrator settings --format json` with the selected config/profile to inspect logical choices without opening a native session. Controller reasoning selection remains model-owned for later invocations and Workers; a Worker approval mapping is profile-specific. See the [full feature contract](PROVIDERS_AND_CONFIGURATION.md) and [reasoning effort](REASONING_EFFORT.md).

## Resources, permissions and skills

The current trusted resource defaults are five concurrent invocations, no cumulative invocation ceiling and no hard invocation deadline. A finite trusted invocation deadline is optional; native provider policies remain independent. Project preferences may narrow authorized resource limits or select existing allowed profiles/roles/skills but cannot extend authority, add executable plugins or increase limits. See the exact resource and continuation rules in the normative configuration document.

The optional project file `.role-orchestrator.json` applies to the explicitly selected workspace or path, not a discovered Git root. Secrets referenced via `launch.env` should come from the trusted process environment (for example `{"fromEnv":"VARIABLE_NAME"}`). Do not embed secrets in project preferences.

Native tools and Agent Skills remain discoverable in the real environment. The `skills` command lists supported Agent Skill shortcuts; use `--agent-skill NAME_OR_ABSOLUTE_PATH` to select an Agent Skill or `--skill ID` for a configured RO extension skill. They are distinct facilities. See [extensions](EXTENSIONS.md) for plugin and skill contracts.

## State directory

Selection order: explicit `--state-dir DIR`, trusted `storage.directory`, then automatic Store. The default logical config uses `$XDG_STATE_HOME/role-orchestrator` or `~/.local/state/role-orchestrator`. Other logical config paths select independent subdirectories under configurations/; config content and symlink retargeting do not change this identity.

Independent CLI/ACP runtimes can use the same physical Store. Each Operation has its own writer, artifact and snapshot scope; each ACP session journal is independently owned. RO does not coordinate or lock concurrent external workspace edits. Artifact retention limits are per Operation and applied when preparing a writer for actual mutation, not on read-only redelivery or terminal-result retrieval and not an aggregate disk quota. Closed Operations and diagnostic streams may accumulate. Stop old writers before upgrading; keep or back up old data. There is no migration or implicit fallback to old Stores. Historical snapshots/artifacts/session history are read-only; historical resume is deferred. Select the previous state directory explicitly for historical access. Use `diagnose --config FILE --format json` to inspect the effective Store and provenance.

Restart the ACP runtime after changing configuration or upgrading RO; there is no hot reload or mixed-version negotiation. Do not assume a new installation changes an already running process.

The programmatic API uses the trusted `configuration` and `stateDirectory`/storage contract rather than CLI automatic identity. See [public contracts](CONTRACTS.md).
