# Logos MCP 1.5.0 Phase 5 qualification

**Candidate** `83c3ac4e844d66db780c858ded812de665972bae` on `feat/library-intelligence`. **Installation is awaiting owner approval.**

Claude Code had advanced from `4711452` to `2a6dbb2` in a scratch clone. Its last commit shortened the Notes instructions. The requested worktree incorporated the commits by fast-forward, preserving their history. A background recheck passed 371 targeted tests at `2a6dbb2`. The [acceptance checklist](acceptance-1.5.0.md) retains the prior Phase 4 results.

## Office Business production handoff

The installed unified 1.5.0 build corresponds to `e6e4c526332cf11dac8a839b1ded7ebb7132f943`. A clean rebuild matched the installed JavaScript and declarations byte for byte. The deployed npm archive is in `unified-business/` in the local release evidence directory. Its SHA-256 is `614aee22d50a8fe5d4ebb7781f79c37d4628ce5c9af04d780befdf0a1d384595`.

The unified source passed 998 tests. The authenticated endpoint advertised 23 tools. In the owner-run Business check, Logos Notes successfully ran `get_study_context`, `search_personal_studies` and `read_library`. The owner observed no foreground change during the final retry. The native monitor expired before the read, so this retry provides owner observation. No writes were exercised in Business, and Claude was skipped. Existing note-write approval remains required.

The earlier Business focus issue remains intermittent and its cause is unconfirmed. The experimental focus patch was rolled back and is outside this production build. Logos can report that it could not verify the previous tab position or window state. The older Business read-only connector can remain disabled. Retain the unified archive and the qualified pre-unification 1.5.0 and 1.4.0 rollback archives. See the [production procedure](release-1.5.0.md#office-business-production).

## Review findings and disposition

| Reviewed revision | Findings and disposition |
|---|---|
| Claude Code Phase 5 reviews | Recovered fixes for duplicate book titles, partial comparisons, wrong subsection ancestry and incomplete chapters, verse and footnote detection, pagination, notes contention, shutdown and connector guidance. |
| `2a6dbb2`, GPT-6.2 Extra High | Book-filtered handles enforce the verified resource. Wrong headings are refused. Snippet limits and Bible catalogue types are applied consistently. Unsupported locations fall back to a book link, and returned text requires a Logos citation. |
| `30063d4`, GPT-6.2 Extra High | Shared usage now commits under one cross-process lock. Session and delivery checks refuse book text when macOS reports a lock. Queue admission and wait deadlines cover abandoned calls. Scope uncertainty is disclosed, reopening requires corroboration, and installation preflight queries the current change request as well as operator status. |
| `62d6a55`, GPT-6.2 Extra High | Foreground tracking watches activation of Logos without using unrelated keyboard or mouse activity. Cleanup ties actions to the observed visit and avoids uncertain deferred tab closure. Helper compilation is coalesced, accepted Logos versions are checked before opening, and the foreground helper checks call deadlines and cancellation before opening a search hit. |
| `ed1879e`, GPT-6.2 Extra High | Review identified skipped cleanup on cancellation from a minimized window, cross-request HTTP cancellation, appendix identity, and unverified beginning-of-list evidence. Later revisions added native cleanup, authenticated MCP sessions, exact heading checks and both list boundaries. This review reached its usage limit before a verdict. |
| `752559f`, GPT-6.2 Extra High | Review held the release for inferred edition abbreviations, unordered heading matches, inferred page anchors, stale-query identity and cancelled callers retaining slots. `5858a6b` removes abbreviation guessing, checks requested and opened headings, preserves the verified page, compares the full search query, and releases a cancelled caller's shared wait. |
| `5858a6b`, GPT-6.2 Extra High | Review held the release for bibliographic identity, unordered table-of-contents matches, unmarked truncated chapters, cancellation inside native loops and coordinate-based tab ownership. `bc61b8a` addressed bibliographic conflicts, ordered TOC discovery, observed chapter endings, cancellation checks inside native loops and safer tab identification. |
| `bc61b8a`, GPT-6.2 Extra High | Review held the release for abbreviated editions, compound chapter numbers, cancellation during focus preparation, stale remote consent and a competing-writer case. `2c2079a` covers those cases, including consent checks before opening and returning book data. |
| `2c2079a`, GPT-6.2 Extra High | Independent review identified search-history query identity, conflicting citations, numbered biblical book names, a repeat result click, and outgoing private choices after consent was revoked. Subsequent commits require exact history corroboration for quote elision, reject conflicting sources, verify chapter ordinals, send one result click, and recheck consent on refusals. |
| `d2d553e` through `5e2e405`, GPT-6.2 standard | Standard-effort review found and checked conflicting citations where book titles coincide with authors’ names, including shared surnames. The final targeted independent check rejected the conflicting attribution and accepted the correct source. `252203a` adds a TypeScript typing correction to the same comparison. |
| `25c8243` through `fb17297`, GPT-6.2 standard | Review found unverified restoration after Back, missing cleanup warnings on intermediate visits and refusals, unconfirmed table-of-contents expansion, and claims of uniqueness from narrowed or incompletely checked results. Native cleanup verifies window and tab state. Reused positions without proof generate a notice. Request-wide tracking preserves that notice through fallbacks. Heading lookup requires observed branch expansion and evidence that covers the original request. |
| `83c3ac4`, GPT-6.2 standard | Independent source review passed the exact commit. The reviewer reproduced the earlier duplicate-chapter case against the final source. An incomplete catalogue produced an ambiguity refusal before reading text. A complete catalogue with a verified parent returned the requested chapter. No release-blocking source findings remain. |

## Validation and release artifacts

- Node 26.15.1 and Vitest 3.2.4. The TypeScript build and **997 tests across 56 files** passed on `83c3ac4`. The suite covers native helper compilation, queue cancellation, shared quota, loopback authentication, and note approval paths with fixture data.
- The package was built from a Git archive of the exact candidate. The npm archive contains 277 entries. The separate MCPB archive passed its ZIP integrity check.
- The archive swap used disposable directories and existing dependency fixtures. The 1.4.0 package was unpacked, replaced by 1.5.0, restored to 1.4.0 and unpacked again as 1.5.0. It verified the 16 existing Notes tool definitions and 40 existing study tools, four added tools, the authentication gate and default book opt-out, identical fixture settings and journal, and matching endpoint-app signatures across the swap. The 1.4.0 archive is a local build from the release tag at `b8936cfde1d5b4a01890b7ad68893e477f920f23`.
- The stronger two-connector prompt on `752559f` used actual tool inventories with synthetic responses. Owned-book requests used `compare_library_passage`, `search_library`, and `read_library`. Personal study requests used `get_study_context` and `search_notes`. The candidate’s advertised Notes tools and instructions match that run byte for byte.
- On the preceding reviewed candidate `5858a6b`, a live read verified KJV at Romans 8:28 with a matching citation and link, and NIV was refused. A live precise search disclosed partial results and opened a cited hit from *Kinship by Covenant*. Exact chapter and subsection requests returned explicit refusals on that run.
- The exact unpacked archive returned the cited opening of Chapter 9 of *Kinship by Covenant* at page 238, its Conclusions subsection at page 276 with Chapter 9 as the immediate parent, and KJV Romans 8:29. Each read preserved the starting tab identities and order, preserved the window visibility state and closed Print/Export. Across 549 samples, Logos stayed in the background with no clipboard or Space changes.
- The final archive refused a real book request while Logos was foregrounded. An interrupted qualification attempt left control with the owner and was resumed once Logos was back in the background. The retry started with ten tabs and the interrupted attempt had started with nine. The extra tab’s ownership was unverified, so the retry preserved it. The foreground refusal and both attempts are preserved with the artifacts.
- The installed Office npm package reported **1.4.0**. The production endpoint and tunnel were outside the archive rehearsal. Live read-only checks used the candidate from its unpacked directory with the existing UI lock and recorded result metadata only.

| Artifact | SHA-256 |
|---|---|
| Candidate npm archive `logos-mcp-server-1.5.0.tgz` | `95f026e057c8bb8918cccd43f43f6bf71932469af7c0a5aff03e0569fc50b262` |
| Claude desktop study bundle `logos-bible-1.5.0.mcpb` | `abd581879fa6d0ff7560a1205051ee537ad167383fe2bf904073a342a3211d84` |
| Preserved 1.4.0 rollback archive `logos-mcp-server-1.4.0.tgz` | `e57f058c8aaaa212ff409c979c1b6888e32a056d1c597fd39641a0266e01d83b` |

The [installation and rollback procedure](release-1.5.0.md#install-after-approval) identifies the package swap and verification steps. The Brain runbook `operations/runbooks/logos-mcp-local-operations.md` has the 1.5.0 approval-gate section in its local working copy. Its production record remains 1.4.0.

## Remaining checks and limitations

- The owner locked and unlocked the Office Mac. The native session probe recorded unlocked → locked → unlocked, and the fixture suite verifies that book requests refuse when the session check reports a lock. No real book request was made while locked. The candidate retains the same native lock detection and refusal gate.
- The earlier non-interference observation recorded zero Logos foreground observations, clipboard changes, Space changes or program-generated input across 1,896 samples. When Logos reuses a tab, the server can restore and verify the window and tab layout while still lacking proof of that tab’s previous reading position. It reports this uncertainty on results and refusals.
- Live ChatGPT Business and installed Claude 1.5.0 are gated on installation approval and, for sharing book excerpts in ChatGPT, owner opt-in.
- Search reports partial results if full scope or scroll boundaries cannot be verified. Ambiguous editions and section paths may require a resource ID or exact page. Links to unverified locations open the book only.
- After an interruption or a hard exit, the owner may need to close a leftover Print/Export window or tab. Usage and temporary recovery state are recorded locally without book text. Client transcripts and Logos activity history have their own retention behavior.
