# Logos Notes write feasibility preflight

> **Historical.** This describes the prototype before version 1.3.0. For the current tool, see [Reading and changing your Logos notes](notes-guide.md).

## Decision

Proceed to design a supervised create-only experiment. The live inspection
supports trying it, but did not prove a repeatable programmatic write. Do not
enable a write tool or expand either existing remote profile on this evidence.

## Baseline and observations

- Office Mac: macOS 27.3, Logos Free Edition 56.0.0.0242.
- The provider launcher points to the vendor integration worktree
  `upstream-87bfd8a`. Its Git HEAD at this inspection was
  `8c380050823acdad98408ec39802e29774c00470`. This is the source checkout
  observation, not an attestation of the running compiled artifact.
- Native computer use could read the Logos accessibility tree. The Notes
  panel exposed a named `New note` element with an unknown role and no
  explicit secondary action in the returned tree. It also exposed a
  settable search field, a text entry area, and a scroll area with generic
  children. The existence of a text entry area does not establish that it
  is the note body editor or that it supports reliable write/readback.
- The Notes sidebar toggle was identifiable by its label. Its observed
  interaction did not surface a clearly identified notebook selector or
  reference anchor control in the resulting Notes subtree.
- The separate Documents panel exposed selectable outline rows with a
  Notebook type and display names. This establishes notebook discoverability
  there, but not a stable notebook identifier or a deterministic link to
  the new-note target in Notes.
- The tree also contained unrelated Add note text in a guide. Matching
  global labels alone would be ambiguous. Scope all future lookups to
  the specific Notes panel or verified resource context.
- No note or notebook was created or edited. No personal note text,
  notebook names, credentials, or raw accessibility dumps are retained here.
- The existing reader strips rich text and normalized output may truncate
  content. See `logos-mcp-server/src/services/sqlite-reader.ts` and
  `logos-mcp-server/src/services/knowledge-provider.ts`. Treat search
  provenance IDs as candidates until identity survives reopen and sync.

## Next experiment, subject to approval

1. Confirm a disposable notebook and stable target selection. Probe the
   actual Accessibility actions, editor focus, and reference-vs-selection
   anchor via semantic controls. Use the user's approved GUI session.
2. With explicit approval before creation, create one plain-text note with
   a unique marker anchored by **Reference** to Romans 8:28. Confirm notebook,
   anchor kind, full body and save state in Logos. Verify the same note with
   fresh read-only MCP retrieval and again after reopening Logos. Treat
   cross-device sync as separate evidence if required.
3. Reject ambiguous targets, missing permissions, unexpected focus, and
   unavailable desktop sessions before a write. Serialize proposed writes.
   If a submission might have succeeded but readback is inconclusive,
   reconcile by marker before any retry. Test this failure mode before any
   remote exposure.
4. Keep creation separate from notebook creation, append, update, and
   deletion. Editing requires independently proven full content and
   formatting preservation, stable identity, and a concurrent edit guard.

Do not use raw SQLite writes, undocumented private APIs, generic shell or
AppleScript tools, or coordinate-only targeting as the acceptance path.
The existing Plus and Business tool profiles remain read-only. Modern
Accessibility APIs are a candidate; trust for the computer use process
does not establish trust for a future helper or a headless LaunchAgent.

## Sources

- [Logos Notes Tool](https://support.logos.com/hc/en-us/articles/360017978372-Record-Your-Insights-Using-Notes)
- [Logos notebooks](https://support.logos.com/hc/en-us/articles/360018492791-Organize-Your-Notes-with-Notebooks)
- [Apple AXUIElement](https://developer.apple.com/documentation/applicationservices/axuielement_h)
- [Faithlife public API](https://developer.faithlife.com/), which describes
  Community notes; no supported personal Notes Tool write endpoint was identified.
