# Role Orchestrator — активный roadmap

**Единая оперативная точка входа** — [STATUS](STATUS.md) и [активный план](IMPLEMENTATION_PLAN.md). C12.0 переносит все активные знания и удаляет старый `development/`; Git history хранит архивные материалы. Нет второго источника требований. Следующий шаг определяется исключительно здесь.

- [C25 — Native Transport Reliability & Resource Boundaries](C25_NATIVE_TRANSPORT_RELIABILITY.md) — текущий согласованный план реализации.
- [C26 — Model-facing Evidence Accessibility](C26_MODEL_FACING_EVIDENCE_ACCESSIBILITY.md) — следующий согласованный дизайн; отдельная реализация после C25.
- [C24 — Unified User Configuration & Native Input Capabilities](C24_UNIFIED_USER_CONFIGURATION.md) — завершённый инженерный этап, merged PR #7; native gaps в STATUS.
- [Полные шаги C12.0–C12.9](C12_ACCEPTANCE_DELIVERY.md).
- [Единственная матрица R01–R33, A01–A154, M01–M04](../../tests/ACCEPTANCE_MATRIX.md).
- [Карта переноса C12.0.1](https://github.com/apathoid/role-orchestrator/blob/d9645c569bbc48ccd9cd042d06b0ea7aa7174714/development/reports/C12/MIGRATION_REGISTER.md) — исходный immutable inventory (Git history), а не действующий план.
- [Нативная приёмка и открытые блокеры](NATIVE_ACCEPTANCE.md).
- [C12R.8 — диагностический план, условные исправления и handoff](C12R8_RELIABILITY.md). Следующий инженерный шаг указан в STATUS; не заменяет native acceptance.
- [Статический архитектурный аудит C12.7](ARCHITECTURE_AUDIT.md).
- [Предметная спецификация](../PRODUCT.md), [навигация возможностей](../CAPABILITIES.md), [архитектурные решения](../DECISIONS.md).

Ранее завершённые C00–C11R являются историей в Git; активные контракты находятся в предметных `docs/`, проверки — в `tests/`. Implementation и CI regression не эквивалентны native acceptance. Зелёный CI на предыдущем commit не доказывает текущий HEAD.
