// The stuck notice (decision 0010): where twosystems does not ask before a step,
// it shows a message and changes nothing. A notice is never answered,
// so the record's reason says that it was one, and the receipt counts it apart.
// Part of twosystems, created by Shashikant.
import type { Decision } from "./model.js";

/**
 * Permission modes in which twosystems asks. People choose auto and bypass modes
 * to be interrupted less, and in don't-ask mode Claude Code denies the call.
 */
export const ASKING_MODES: ReadonlySet<string> = new Set(["default", "acceptEdits", "plan"]);

/** Reason codes of a stuck suggestion made as a notice: shown, held back on purpose, or due but never shown. */
export const NOTICE_REASONS = { shown: "notice", heldBack: "notice_holdout", notShown: "notice_not_shown" } as const;

/** Mark a stuck decision that acts as a notice. A decision that stays silent keeps its record as it is. */
export function markNotice(decision: Decision, shown: boolean): void {
  if (decision.band !== "act" || decision.suggestion === undefined) return;
  decision.reason = decision.holdout ? NOTICE_REASONS.heldBack : shown ? NOTICE_REASONS.shown : NOTICE_REASONS.notShown;
}
