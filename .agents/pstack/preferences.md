# quieter model preferences

These repository defaults apply on every machine. Read them through [the model policy](models.md) and [the client adapter](harnesses.md). Explicit task choices and personal overrides take precedence.

The release preference is `follow-family`. Follow verified successors within each approved model series and existing access tier. Exact task choices and persistent version pins remain available. Inherit native reasoning effort and speed except where a role specifies guidance below.

## T3 Code multi-model routing

Use **GPT-6.3 Astra** (`codex`, `gpt-6.3-astra`) by default for every role. Use **Claude Opus** (`claudeAgent`) first for frontend and design work, with Astra as the fallback. In mixed tasks, route each part by its purpose. For example, Opus designs the settings panel and Astra implements its server API.

Apply these choices in hosts with cross-provider delegation. In T3 Code, confirm the providers, IDs, and supported options with `orchestrator_capabilities` before the first `delegate_task`.

| Task | Role labels | Model and effort |
| --- | --- | --- |
| Frontend and design | `frontend` | Opus for product design, UI prototypes, React components, layout, styling, motion, and accessibility. Use `medium` or `high` for routine edits and `high` or `xhigh` for complex work. |
| Implementation and fixes | `feature, refactoring`, `bug-fix`, `perf-issue`, `hillclimb` | Astra. Inherit effort for small fixes. Use `high` or `xhigh` for complex changes. |
| Hard debugging and systems architecture | `hardest tasks` | Astra at `xhigh` or `max`. |
| Writing, synthesis, and judgment | `judgment and prose`, `how explainer`, `why synthesizer`, `reflect judgment, divergent, synthesizer` | Astra |
| Exploration and investigation | `how explorer`, `why investigators`, `reflect tooling` | Astra |
| Verification and non-critical tasks | `swarm workers`, `throwaway` | Astra |
| Design and architecture comparisons | `architect runners`, `arena runners` | Use Opus first for frontend and design, Astra first for systems architecture. Use the other model for a second perspective. For a third direction, repeat the first model. |
| Independent judge | `arena cross-judge pool` | Choose one judge from Astra and Opus. Prefer a different family from the parent. |
| Full review panel | `interrogate reviewers` | Run three fresh, read-only reviews in parallel, one each from GPT-6.3 Astra (`codex`), Gemini Neon (`antigravity`), and Claude Opus (`claudeAgent`). |
| Expert second opinion | `expert consultation` | One read-only Astra consultation per task at `medium` or `high` when blocked on a hard design or debugging decision. This limit applies only to consultations. |
| Rate limits and unavailability | `limit fallback` | Astra for Opus. If Astra itself is unavailable, follow the [model policy](models.md#handle-rate-limits-and-unavailability). |

Reserve the full panel for complex changes or an explicit review panel request. For routine and moderate changes, use the task's model for any review or skip review. If a panel loses a model family, report the gap and run the remaining reviewers.

## Single-harness defaults

When running outside T3 Code (without cross-provider delegation), use the active harness's default series below. Each default covers every required role in [setup](setup.md), including difficult implementation, writing, verification workers, and panel entries. Preserve explicit panel sizes. Repeated models provide separate perspectives rather than model diversity.

| Harness | Default model series | Optional expert |
| --- | --- | --- |
| Codex | GPT-6.3 Astra (`gpt-6.3-astra`) | Disabled |
| Claude Code | Anthropic Claude Opus | Disabled |
| Antigravity | Google Gemini Neon | Disabled |
| Cursor | Newest verified Grok coding release | Disabled |
| OpenCode Go | Current DeepSeek coding default included in the Go plan (DeepSeek Flash for lightweight and exploration work) | Disabled |
| Other harnesses | `inherit-parent` until configured | Disabled |

## Discovery starting points

On 2026-12-11, T3 Code listed `gpt-6.3-astra` for `codex`, `gemini-4-neon` for `antigravity`, and `claude-opus-5-5` for `claudeAgent`. Confirm access on each machine. These IDs follow the release preference above.

The following entries apply to standalone clients. Confirm support and access before passing an explicit ID.

- `antigravity`: `gemini-4-neon` (`thought_level`: `low` through `xhigh`).
- `cursor`: `grok-4.7` (`reasoning_effort`: `low` through `xhigh`, `fastMode`, `contextWindow`: `256k` or `500k`). The standalone `grok` provider instance was disabled.
- `opencode`: `canRunChildTask: true` with an empty capabilities short list. `opencode models` listed `opencode-go/deepseek-v4.1-flash`, `opencode/deepseek-v4.1-flash-free`, `opencode-go/deepseek-v4-pro`, `opencode-go/grok-4.7`, and `opencode-go/glm-5.3`. Confirm connected OpenCode provider authorization before passing an explicit OpenCode ID, preserve privacy and region restrictions, and do not substitute an unapproved paid provider.

## Change these preferences

Update this file to change the shared model series, cross-provider routing, fallback choices, consultation limits, or release preferences. For a role-specific exception, add its existing `<role>: <value>` line under a section for that harness, with any pin, effort, or speed preference beside it. An explicit `inherit-parent` override keeps that role inherited.

Resolve current IDs and machine-specific OpenCode agent names locally. Do not rewrite this file during routine discovery or copy a machine's authentication state into it. Use `setup-pstack` when changing preferences, rather than editing bundled skill instructions.
