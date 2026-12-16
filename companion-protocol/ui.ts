// Pure projection and interaction helpers shared by native and browser clients.
// This entry point deliberately excludes transport and cryptography modules.
export {
  deriveCompanionViewModel,
  readCompanionHistoryPage,
  readCompanionActivitySteps,
  DEFAULT_COMPANION_DISPLAY_PREFERENCES,
} from './projection';
export {
  companionHasCapability,
  companionCanPerformAction,
  companionCanAnswerQuestion,
} from './actionPermissions';
export { protectedActionSnapshotIsCurrent } from './actionTarget';
export {
  activeSessionPlanResource,
  readCompanionPlanReview,
  hasCompanionPlanReview,
  type CompanionPlanReview,
  type CompanionPlanReviewStep,
} from './planReview';
export {
  companionPlanHasStarted,
  companionPlanExecutionChoice,
  suggestedCompanionPlanBranch,
  type PlanExecutionKind,
} from './planExecution';
export {
  buildProjectSessionGroups,
  projectNavigationResources,
  type ProjectSessionGroup,
} from './projectNavigation';
export { isPlanAcceptanceQuestion, isPlanCommitAnswer } from './planApproval';
export {
  activityTelemetryCopy,
  formatAggregateCostUsd,
  projectProgressCopy,
  formatSummaryUpdatedAt,
  formatElapsedDuration,
  groupActivityTasks,
  belongsToCurrentActivity,
  type ActivityTelemetryCopy,
  type ActivityTaskGroup,
} from './activitySummary';

export {
  advanceReveal,
  finishReveal,
  STREAM_REVEAL_BASE_CPS,
  STREAM_REVEAL_CATCH_UP_MS,
  STREAM_REVEAL_FINISH_MS,
} from './streamReveal';
