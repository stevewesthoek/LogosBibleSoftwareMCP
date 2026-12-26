# Astra 6.3 prompt — Logos MCP create-only upgrade

Work in the LogosBibleSoftwareMCP repository. Read
`docs/write-feasibility-preflight.md` first. Use it as the evidence baseline.
Read only the relevant note reader, normalized provider and remote profile
source as needed. This task is self-contained. No prior conversation,
attachments, or unrelated project history is needed.

Produce a decision-ready design and test plan for one operation: create a
plain-text note with a Scripture Reference anchor in an explicitly approved
disposable Logos notebook through the macOS UI, with local human approval
and fresh read-only verification. This is planning only. Do not write code,
change notes, change permissions, or deploy anything.

The Office preflight found a named New note element, a text entry area,
and selectable notebook rows in the Documents outline. It did not prove
invocation, editor identity, notebook targeting, anchor selection, save
confirmation, or stable record identity. Treat those as hypotheses.

Deliver:
1. A conditional go/no-go for a supervised single-note experiment and explicit
   stop conditions.
2. The smallest semantic UI inspection and acceptance sequence for validating
   notebook, Reference anchor, plain-text body and persistence.
3. Required approval content and execution boundaries, including desktop
   availability, permission checks, immediate pre-submit target verification,
   and readback after reopen.
4. Outcomes and recovery for ambiguous controls, wrong focus, duplicate
   requests, interruptions after submit, delayed readback and sync. Distinguish
   safe retry before submission from reconciliation after uncertain submission.
5. The smallest future local write-adapter interface if the experiment passes.
   Identify separate evidence gates for append, update, and remote exposure.

Keep the existing Plus and Business profiles read-only. Exclude direct SQLite
writes, private APIs, generic remote scripting, deletion and bulk operations.
Do not infer supported functionality from tool names or AX roles. Label
observed facts, hypotheses and decisions that require fresh evidence.
