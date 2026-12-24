# @layouthero/proposal

`ProposalEngine` turns a list of core `Operation`s (from the AI pipeline, MCP, Review auto-fix,
Explore) into a reviewable proposal and applies it through `@layouthero/core` `DocumentStore`.

## Single source of truth

`previewOperations` runs the **same command path** as `applyProposal`: it builds a throwaway
`DocumentStore` from the base document and applies one batch with the same actor scopes. The preview
document therefore equals the applied document, except for the commit stamp
(`manifest.revision`, `manifest.updated_at`), which previews keep at the base values. Locked layers,
unknown ids, token-kind mismatches and invalid overrides are rejected with the store's own error.
Applying is one batch → one revision, undoable with `undoProposal`; ids chosen by the caller are kept.

`normalizeOperations` (run by `previewOperations` and `createProposal`, so stored proposal operations
equal what is previewed and applied) inserts `BindToken(fill, null)` before a `SetStyle` on a node whose
fill is bound to a token. Without it the token keeps winning at render time and the style change is
invisible. This is the same pair the Inspector sends when a user picks a colour on a bound fill.

## Operation coverage

`OPERATION_COMMAND_LIST["1"]` (AI06 validation) is the contract. The AI system prompt
(`apps/web/src/ai/aiSystemPrompt.ts`) advertises the six kinds marked ★ today. Every kind in the list
previews and applies; `src/operation-coverage.test.ts` has a case per kind (typed `Record<OperationKind, …>`,
so a new kind without a test does not compile) and checks preview == apply and apply → undo.

| Kind | In prompt | Validated (AI06) | Engine before | Engine now |
| --- | --- | --- | --- | --- |
| CreatePage, RenamePage | | yes | unsupported | store |
| CreateNode | ★ | yes | root/parent only (`page_id` unsupported) | store |
| UpdateNode | ★ | yes | hand-rolled | store |
| MoveNode | | yes | **unsupported** | store |
| DeleteNode | | yes | hand-rolled (no lock check, left dangling refs) | store |
| SetLayout | ★ | yes | hand-rolled | store |
| SetStyle | ★ | yes | hand-rolled (paint only) | store (+ detach normalisation) |
| CreateToken, UpdateToken, DeleteToken | CreateToken ★ | yes | hand-rolled | store |
| SetArtworkTheme | | yes | hand-rolled | store |
| BindToken | ★ | yes | **unsupported** | store |
| CreateComponent, UpdateComponent, DeleteComponent | | yes | hand-rolled | store |
| CreateInstance, SetOverride, ResetOverride, SetInstanceVariant, DetachInstance | | yes | **unsupported** | store |

Core operations that validation does not accept (export areas, prototype links, sections, library
releases, swap/migrate instances, …) are rejected before they reach the engine and are not advertised.
