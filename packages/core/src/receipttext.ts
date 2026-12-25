// The receipt as plain text, for the twosystems command and the Claude Code plugin.
// Part of twosystems, created by Shashikant.
import type { Receipt } from "./receipt.js";

export function money(usd: number): string {
  const size = Math.abs(usd);
  const text = size < 0.01 ? size.toFixed(5) : size.toFixed(2);
  return usd < 0 && Number(text) !== 0 ? `-$${text}` : `$${text}`;
}

/** The receipt as plain text. */
export function formatReceipt(r: Receipt, days: number | undefined): string {
  const lines: string[] = [];
  lines.push(`twosystems receipt${days === undefined ? "" : ` (last ${days} days)`}`);
  lines.push(`Sessions watched:        ${r.sessions}`);
  lines.push(
    `Checks run:              ${r.decisions.total} (act ${r.decisions.byBand.act}, unsure ${r.decisions.byBand.unsure}, silent ${r.decisions.byBand.silent}, not evaluated ${r.decisions.byBand.not_evaluated})`,
  );
  const missed = r.decisions.notShown > 0 ? `; due but not shown in time: ${r.decisions.notShown}` : "";
  const notices = r.decisions.notices > 0 ? `only a notice, nothing to answer: ${r.decisions.notices}; ` : "";
  lines.push(`Suggestions shown:       ${r.decisions.shown} (${notices}held back on purpose: ${r.decisions.heldOut}${missed})`);
  lines.push(`Taken / declined:        ${r.actions.accepted} / ${r.actions.declined}`);
  lines.push(`Our own cost:            ${money(r.ownCostUsd)}`);
  lines.push(`Estimated tokens saved:  ${r.estimatedTokensSaved.toLocaleString("en-US")} (an estimate, not a measurement)`);
  const v = r.verified;
  if (v.status === "not_enough_data") {
    lines.push(`Verified saving:         not enough data yet (${v.shown} chosen to show and ${v.heldOut} held back with complete usage; ${v.needed} of each needed)`);
  } else {
    const fmt = (x: number) => (v.unit === "usd" ? money(x) : `${Math.round(x).toLocaleString("en-US")} tokens`);
    const range = `95% interval ${fmt(v.perMoment.low)} to ${fmt(v.perMoment.high)}`;
    const basis = v.unit === "usd" ? "at API prices, after our own cost" : `in tokens: no price known for ${v.unpriced.join(", ")}`;
    const figure = {
      verified: `${fmt(v.perMoment.mean)} per suggestion chosen to show (${range}; ${basis})`,
      costs_more: `none. Each suggestion chosen to show cost ${fmt(-v.perMoment.mean)} more (saving, ${range}; ${basis})`,
      no_clear_effect: `no clear effect yet (${range} per suggestion chosen to show; ${basis})`,
    }[v.status];
    lines.push(`Verified saving:         ${figure}`);
  }
  return lines.join("\n");
}
