// twosystems core, created by Shashikant.
// https://github.com/shashikantdev3/twosystems
export { VERSION } from "./version.js";

export {
  MAX_DEPTH,
  MAX_EVENT_BYTES,
  MAX_EVENT_VALUES,
  MAX_LOCK_BYTES,
  MAX_LOCK_VALUES,
  MAX_MOMENT_BYTES,
  MAX_MOMENT_VALUES,
  isDateTime,
  isWellFormed,
  isUuid,
  parseJson,
  validateEvent,
  validateEventText,
  validateEventsJsonl,
  validateLock,
  validateLockText,
  validateMoment,
  validateMomentText,
  type Agent,
  type Band,
  type Decision,
  type DecisionName,
  type DecisionsLock,
  type Engine,
  type EngineKind,
  type LockDecision,
  type Moment,
  type MomentScore,
  type MomentTrigger,
  type Suggestion,
  type TaskReason,
  type TaskStart,
  type Thresholds,
  type TwoSystemsEvent,
  type Usage,
  type UserAction,
  type UserActionKind,
  type ValidationResult,
} from "./contracts.js";

export { type Config, cacheTtlFor, readConfig } from "./config.js";
export {
  DEFAULT_OPENROUTER_MODEL,
  type DecisionEngine,
  type EngineAnswer,
  EngineError,
  type EngineFailure,
  OllamaEngine,
  OpenRouterEngine,
  RulesEngine,
  createEngine,
} from "./engines/index.js";
export { appendEvent, isToken, newId, readEventLog, readEvents, timestamp, type ReadResult } from "./eventlog.js";
export { type HookResult, handleHook, recordEvents } from "./hookrunner.js";
export { type HookInput, askBeforeTool, canAsk, eventKind, lastTranscriptUsage, parseHookPayload, showNote } from "./hooks.js";
export {
  DEFAULT_HOLDOUT_RATE,
  type LoadedLock,
  applyThresholds,
  builtInLock,
  defaultLock,
  lockHash,
  lockMismatch,
} from "./lock.js";
export { readLock } from "./lockfile.js";
export { type Evaluation, type EvaluateInput, evaluate, sessionToken } from "./pipeline.js";
export { type DecisionQuestion, LABEL_SUGGESTION, QUESTIONS, labelsOf, questionHash, sha256 } from "./questions.js";
export { type Interval, type Receipt, RECEIPT_RULES, buildReceipt, holdoutSaving, requestTokens } from "./receipt.js";
export { NOTICE_REASONS } from "./notice.js";
export { REDACTED, redact } from "./redact.js";
export {
  type CacheWrite,
  type ModelPrice,
  type ModelShare,
  PRICES,
  PRICES_CHECKED,
  type TaskOptions,
  type TaskSummary,
  type TokenCounts,
  priceFor,
  requestCost,
  costNote,
  formatDuration,
  formatTasks,
  formatTokens,
  summarizeTasks,
  taskLine,
  totalTokens,
} from "./tasks.js";
export {
  type FreshStartSignal,
  type Observation,
  SIGNAL_RULES,
  type SignalName,
  type StuckLoop,
  type StuckSignal,
  errorFingerprint,
  freshStartSignals,
  isNewTopic,
  promptOverlap,
  stuckLoop,
  stuckSignals,
} from "./signals.js";
export { type State, buildState } from "./state.js";
export { main } from "./cli.js";
