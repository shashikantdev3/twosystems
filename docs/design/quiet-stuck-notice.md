# Design note: a quiet stuck notice where no dialog is shown

**Status:** proposed 12 December 2026, built 25 December 2026. [Decision 0010](../decisions/0010-stuck-notice-where-nothing-asks.md) says what was built, and corrects one reason given below: by Claude Code's documentation, auto mode does show the prompt when a hook asks. The rest of this note is the proposal as written.

## Problem

The stuck check asks through Claude Code's permission dialog. In auto, don't-ask and bypass modes there is no dialog, and an "ask" there could block a step, so twosystems stays silent. Those are also the modes where an agent runs longest without anyone watching.

## Proposal

When the check is confident in one of those modes, show a notice and change nothing else. The agent keeps running.

- **Where:** the status line ("twosystems: may be stuck, same error 3 times") and one toast. No band, no sound, nothing in Claude's context.
- **When:** by the same signals and thresholds as the dialog, at most once per loop of the same error or command, and not again until something changes (a file edited, a different error, a new prompt).
- **What the person can do:** press Escape and give a hint, or ignore it. The notice says so in a few words.
- **Gone when:** a tool call succeeds after the repeated failure, the turn ends, or a new prompt is sent.

## What must be true before it ships

- It never returns "ask" or "deny", and a failure of twosystems leaves the step as it was. A test covers each mode.
- It is recorded as its own kind of suggestion. A notice nobody answered must not count as taken or declined, and it takes part in the holdout, so its effect can be measured.
- With nobody at the screen (`claude -p`, scheduled runs) nothing is shown and only the record is kept.

## Open questions

- Can a plugin tell "someone is watching" from "a surface is attached"? If not, notices will be recorded as shown when nobody saw them. **Answer:** no, it cannot.
- Where an organization manages Claude Code, the permission mode is not reported to a plugin a person installs. A notice is harmless there, so it could show even when the mode is unknown. The dialog must not. **Answer:** built that way.
- Should a setting turn the notice off by itself? **Answer:** yes, `stuck_notice`.

## Not proposed

Stopping the agent, or telling Claude it may be stuck. Both act without the person.
