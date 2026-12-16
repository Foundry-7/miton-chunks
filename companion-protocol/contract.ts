export const COMPANION_PROTOCOL_ID = 'miton.companion' as const;

export interface CompanionProtocolRange {
  readonly minimum: number;
  readonly maximum: number;
}

export const COMPANION_PROTOCOL_RANGE = Object.freeze({
  minimum: 1,
  maximum: 2,
}) satisfies CompanionProtocolRange;

/**
 * ADR-0367 §1 — the first version at which each paired device holds its own
 * view. At v1 the phone mirrors the desktop's project and session and opening
 * one on the phone moves the desktop; from v2 `project.open`, `session.open`
 * and `session.new` change only that device's view, and every command's
 * `expectedProjectId` / `expectedSessionId` names a target in that view.
 */
export const COMPANION_PEER_VIEW_PROTOCOL_VERSION = 2;

/** The device and host both speak the per-device view dialect. */
export function companionPeerViewSupported(protocolVersion: number): boolean {
  return protocolVersion >= COMPANION_PEER_VIEW_PROTOCOL_VERSION;
}

export const COMPANION_TRANSPORTS = Object.freeze([
  'direct',
  'hosted-relay',
  'personal-relay',
  'self-hosted-relay',
  // ADR-0232 §6 — desktop-to-desktop over the local network. Distinct from
  // `direct`, which is the phone reaching its own host: `lan-direct` is two
  // peers that discovered each other and must both prove the same account.
  'lan-direct',
] as const);

export type CompanionTransport = (typeof COMPANION_TRANSPORTS)[number];

export const COMPANION_ENVELOPE_KINDS = Object.freeze([
  'bootstrap',
  'snapshot',
  'delta',
  'command',
  'result',
  'ack',
  'error',
  'ping',
  'attachment-manifest',
  'attachment-chunk',
  'attachment-ack',
] as const);

export type CompanionEnvelopeKind = (typeof COMPANION_ENVELOPE_KINDS)[number];

export const COMPANION_CAPABILITIES = Object.freeze([
  'conversation.read',
  'conversation.send',
  'attachments.send',
  'plans.review',
  'plans.approve',
  'runs.read',
  'runs.control',
  'questions.answer',
  'goals.read',
  'goals.write',
  'costs.read',
  'projects.switch',
  'notifications.receive',
] as const);

export type CompanionCapability = (typeof COMPANION_CAPABILITIES)[number];

export const COMPANION_COMMAND_ACTIONS = Object.freeze([
  'message.send',
  'conversation.history',
  'conversation.output',
  'run.preview',
  'plan.approve',
  'plan.reject',
  'plan.answer',
  'run.continue',
  'run.stop',
  'question.answer',
  'goal.create',
  'goal.promote',
  'project.open',
  'session.open',
  'question.respond',
  'permission.respond',
  'session.new',
  // E10 — the "Continue on desktop" handoff: the phone asks the host to take
  // over the session and stage its draft in the desktop composer. Explicitly
  // NOT `message.send` — a handoff never sends anything; the human at the
  // desktop presses send.
  'session.handoff',
  // ADR-0367 §2.4 (v2) — the cost of a message to a conversation the desktop
  // is not showing, so the phone can review it before sending. Reads only.
  'message.estimate',
] as const);

export type CompanionCommandAction = (typeof COMPANION_COMMAND_ACTIONS)[number];

export const COMPANION_ACTION_CAPABILITY = Object.freeze({
  'message.send': 'conversation.send',
  'conversation.history': 'conversation.read',
  'conversation.output': 'conversation.read',
  'run.preview': 'runs.read',
  'plan.approve': 'plans.approve',
  'plan.reject': 'plans.approve',
  'plan.answer': 'plans.approve',
  'run.continue': 'runs.control',
  'run.stop': 'runs.control',
  'question.answer': 'questions.answer',
  'goal.create': 'goals.write',
  'goal.promote': 'goals.write',
  'project.open': 'projects.switch',
  'session.open': 'conversation.read',
  'question.respond': 'questions.answer',
  'permission.respond': 'runs.control',
  'session.new': 'conversation.send',
  // The handoff stages sendable text in the desktop composer — the send
  // intent is what a Steer-or-above device is scoped for (same mapping as
  // `session.new`, which also moves the conversation forward without sending).
  'session.handoff': 'conversation.send',
  'message.estimate': 'conversation.send',
} as const satisfies Readonly<Record<CompanionCommandAction, CompanionCapability>>);

export const COMPANION_ERROR_CODES = Object.freeze([
  'host_offline',
  'permission_denied',
  'trust_required',
  'policy_blocked',
  'stale_revision',
  'incompatible_protocol',
  'rate_limited',
  'hosted_allowance_exhausted',
  'relay_deployment_unhealthy',
  'cloudflare_authorisation_expired',
  'payload_too_large',
  'transport_unavailable',
  // ADR-0367 §1 (v2 only) — the command targets a conversation that is not the
  // one on the desktop's screen, and the action can only run there today.
  // Recovery is "Continue on desktop".
  'target_not_visible',
  // ADR-0367 §3 — a home-only device reached the host through a relay.
  'network_scope_denied',
] as const);

export type CompanionErrorCode = (typeof COMPANION_ERROR_CODES)[number];

export const COMPANION_LIMITS = Object.freeze({
  encryptedFrameBytes: 1_048_576,
  decryptedEnvelopeBytes: 786_432,
  inlineTextBytes: 262_144,
  outputPreviewBase64Chars: 12_582_912,
  hostedAttachmentBytes: 26_214_400,
  compressedSnapshotBytes: 8_388_608,
  commandBurstPerMinute: 30,
  commandSustainedPerHour: 300,
  unacknowledgedFrames: 128,
  replayWindow: 4_096,
  grantClockSkewMs: 300_000,
  pairingLifetimeMs: 120_000,
  manualPairingAttempts: 5,
  maxPairedDevices: 3,
});

/**
 * Desktop platforms join the mobile ones for ADR-0232 §6: the same Noise
 * session, framing and pairing carry desktop-to-desktop transfer, so the
 * platform enum has to admit both rather than the protocol growing a parallel
 * device model.
 */
export type CompanionPlatform = 'ios' | 'android' | 'pwa' | 'macos' | 'windows' | 'linux';

export const COMPANION_PLATFORMS = Object.freeze([
  'ios',
  'android',
  'pwa',
  'macos',
  'windows',
  'linux',
] as const satisfies ReadonlyArray<CompanionPlatform>);

/** Platforms that can act as a transfer *host* as well as a client. */
export const COMPANION_DESKTOP_PLATFORMS = Object.freeze([
  'macos',
  'windows',
  'linux',
] as const satisfies ReadonlyArray<CompanionPlatform>);

export function isDesktopPlatform(value: CompanionPlatform): boolean {
  return (COMPANION_DESKTOP_PLATFORMS as readonly CompanionPlatform[]).includes(value);
}

export interface CompanionEnvelope<TPayload = unknown> {
  readonly protocolVersion: number;
  readonly messageId: string;
  readonly connectionId: string;
  readonly sentAt: number;
  readonly sequence: number;
  readonly kind: CompanionEnvelopeKind;
  readonly payload: TPayload;
}

export interface RelayUsageSnapshot {
  readonly acceptedCiphertextBytes: number;
  readonly allowanceBytes: number | null;
  readonly warningLevel: 0 | 70 | 90 | 100;
  readonly periodStartedAt: number;
  readonly periodEndsAt: number;
  /**
   * Set for an uncapped subscriber past 250 GiB. It is a review signal only:
   * ADR-0153 §6 forbids an automatic cutoff on that class.
   */
  readonly manualReview: boolean;
}

export interface HostedRelayEntitlement {
  readonly planClass: 'community' | 'lifetime' | 'subscriber';
  readonly limitMode: 'capped' | 'uncapped';
  readonly allowanceBytes: number | null;
  readonly manualReviewBytes: number | null;
  readonly expiresAt: number;
}

export interface HostedRelayMetadata {
  readonly endpoint: string;
  readonly serverId: string;
  readonly planClass: HostedRelayEntitlement['planClass'];
  readonly grantExpiresAt: number;
  readonly refreshedAt: number;
}

export interface RelayCandidate {
  readonly transport: Exclude<CompanionTransport, 'direct'>;
  readonly endpoint: string;
  readonly serverId: string;
  readonly priority: number;
  readonly grant?: string;
  readonly refreshToken?: string;
}

export interface CompanionBootstrap {
  readonly hostId: string;
  readonly hostFingerprint: string;
  readonly negotiatedProtocolVersion: number;
  readonly negotiatedFeatures: readonly string[];
  readonly deviceId: string;
  readonly platform: CompanionPlatform;
  readonly capabilities: readonly CompanionCapability[];
  readonly activeProjectId: string | null;
  readonly activeSessionId: string | null;
  readonly snapshotCursor: string;
  readonly transport: CompanionTransport;
  readonly relayUsage: RelayUsageSnapshot | null;
  readonly pushRegistered: boolean;
}

export interface CompanionProjectedResource {
  readonly resource:
    | 'project'
    | 'session'
    | 'message'
    | 'plan'
    | 'goal'
    | 'task'
    | 'run'
    | 'specialist-team'
    | 'attention'
    | 'cost'
    | 'attachment'
    | 'question'
    | 'permission-request';
  readonly id: string;
  readonly revision: number;
  readonly updatedAt: number;
  readonly value: unknown;
}

export type CompanionContextUsage =
  | {
      readonly kind: 'reported' | 'estimated';
      readonly tokens: number;
      readonly window: number;
      readonly percentage: number;
      readonly inputTokens?: number;
      readonly outputTokens?: number;
      readonly cacheReadTokens?: number;
      readonly cacheWriteTokens?: number;
      readonly recordedAt?: number;
    }
  | { readonly kind: 'unavailable' };

/** Optional, backwards-compatible summary of the active desktop session. */
export interface CompanionSessionTelemetry {
  readonly sessionId: string;
  readonly models: {
    readonly selected: string | null;
    readonly active: string | null;
    readonly lastUsed: string | null;
  };
  readonly context: CompanionContextUsage;
}

export interface CompanionProjectProgress {
  readonly goalCount: number;
  readonly completedGoalCount: number;
  readonly taskCount: number;
  readonly completedTaskCount: number;
  readonly openTaskCount: number;
}

export interface CompanionBuildTimelineItem {
  readonly id: string;
  readonly label: string;
  readonly createdAt: number;
}

export interface CompanionConfinementSummary {
  readonly requested: boolean;
  readonly effective: 'ordinary' | 'protected';
  readonly backend?: 'seatbelt' | 'landlock' | 'app-container' | 'none';
  readonly unavailableReason?: string | null;
}

export interface CompanionLiveBuild {
  readonly id: string;
  readonly sessionId: string;
  readonly phase:
    | 'active'
    | 'waiting_for_model'
    | 'waiting_for_person'
    | 'paused'
    | 'failed'
    | 'verified'
    | 'cancelled';
  readonly phaseLabel: string;
  readonly title: string;
  readonly currentStep: string | null;
  readonly completedSteps: number;
  readonly totalSteps: number;
  readonly startedAt: number | null;
  readonly finishedAt: number | null;
  readonly updatedAt: number;
  readonly timeline: readonly CompanionBuildTimelineItem[];
  readonly confinement?: CompanionConfinementSummary | null;
}

/** Additive project dashboard projection. Older snapshots omit this field. */
export interface CompanionProjectActivity {
  readonly projectId: string;
  readonly sessionId: string | null;
  readonly progress: CompanionProjectProgress;
  readonly recap: string | null;
  readonly recapUpdatedAt: number | null;
  readonly recapUpdating: boolean;
  readonly build: CompanionLiveBuild | null;
}

export type CompanionBackgroundRunState =
  'running' | 'exited' | 'crashed' | 'stopped' | 'interrupted';

export interface CompanionBackgroundRun {
  readonly id: string;
  readonly sessionId: string;
  readonly runId: string;
  readonly projectId?: string | null;
  readonly command: string;
  readonly state: CompanionBackgroundRunState;
  readonly startedAtMs: number;
  readonly daemon: boolean;
  readonly code?: number;
  readonly signal?: number | null;
  readonly reason?: string;
  readonly artefactPath?: string;
  readonly artefactPreview?: boolean;
  readonly summary?: string;
  readonly sequence?: number;
  readonly confinement?: CompanionConfinementSummary | null;
}

export interface CompanionSnapshot {
  readonly cursor: string;
  readonly revision: number;
  /**
   * The project and conversation this snapshot is scoped to. At v1 these are
   * the desktop's; at v2 they are the receiving device's own view.
   */
  readonly activeProjectId: string | null;
  readonly activeSessionId: string | null;
  /** v2 — what the desktop itself has open, so the device can say so when it differs. */
  readonly desktopProjectId?: string | null;
  readonly desktopSessionId?: string | null;
  /** The host's supported range. A device upgrades its sending version from this. */
  readonly hostProtocolRange?: CompanionProtocolRange;
  /** Capabilities granted to this paired device. Missing snapshots fail closed. */
  readonly capabilities?: readonly CompanionCapability[];
  readonly resources: readonly CompanionProjectedResource[];
  readonly sessionTelemetry?: CompanionSessionTelemetry | null;
  readonly projectActivity?: CompanionProjectActivity | null;
  readonly backgroundRuns?: readonly CompanionBackgroundRun[] | null;
}

export interface CompanionDeltaChange {
  readonly operation: 'upsert' | 'remove';
  readonly resource: CompanionProjectedResource;
}

export interface CompanionDelta {
  readonly previousCursor: string;
  readonly cursor: string;
  readonly revision: number;
  readonly activeProjectId?: string | null;
  readonly activeSessionId?: string | null;
  readonly desktopProjectId?: string | null;
  readonly desktopSessionId?: string | null;
  /** `null` clears an older capability set; `undefined` leaves it unchanged. */
  readonly capabilities?: readonly CompanionCapability[] | null;
  readonly sessionTelemetry?: CompanionSessionTelemetry | null;
  readonly projectActivity?: CompanionProjectActivity | null;
  readonly backgroundRuns?: readonly CompanionBackgroundRun[] | null;
  readonly changes: readonly CompanionDeltaChange[];
}

export interface CompanionCommand {
  readonly id: string;
  readonly deviceId: string;
  readonly expectedProjectId: string | null;
  readonly expectedSessionId: string | null;
  readonly expectedRevision: number;
  readonly capability: CompanionCapability;
  readonly action: CompanionCommandAction;
  readonly input: unknown;
  readonly userPresence: 'not-required' | 'verified';
  readonly createdAt: number;
}

export interface CompanionError {
  readonly code: CompanionErrorCode;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly minimumHostVersion?: number;
  readonly minimumClientVersion?: number;
}

export type CompanionCommandResult =
  | {
      readonly id: string;
      readonly ok: true;
      readonly revision: number;
      readonly output: unknown;
    }
  | {
      readonly id: string;
      readonly ok: false;
      readonly error: CompanionError;
    };

export interface PersonalRelayDeployment {
  readonly provider: 'cloudflare' | 'self-hosted';
  readonly endpoint: string;
  readonly serverId: string;
  readonly bundleVersion: string;
  readonly health: 'unknown' | 'healthy' | 'degraded' | 'unreachable';
  readonly lastCheckedAt: number | null;
}

export interface CloudflareConnectionMetadata {
  readonly accountId: string;
  readonly accountLabel: string;
  readonly workerName: string;
  readonly deploymentId: string | null;
  readonly connectedAt: number;
  readonly authorisationExpiresAt: number | null;
}

export const COMPANION_DEVICE_SCOPE_PRESETS = Object.freeze({
  observe: Object.freeze([
    'conversation.read',
    'plans.review',
    'runs.read',
    'goals.read',
    'costs.read',
    'notifications.receive',
  ]),
  steer: Object.freeze([
    'conversation.read',
    'conversation.send',
    'attachments.send',
    'plans.review',
    'runs.read',
    'questions.answer',
    'goals.read',
    'goals.write',
    'costs.read',
    'projects.switch',
    'notifications.receive',
  ]),
  approve: Object.freeze([...COMPANION_CAPABILITIES]),
} as const satisfies Record<string, readonly CompanionCapability[]>);

export type CompanionDeviceScopePreset = keyof typeof COMPANION_DEVICE_SCOPE_PRESETS;

export interface CompanionPairingBundle {
  readonly format: 'miton-companion-pairing';
  readonly protocolMinimum: number;
  readonly protocolMaximum: number;
  readonly pairingId: string;
  readonly hostId: string;
  readonly hostFingerprint: string;
  readonly directCandidates: readonly string[];
  readonly relayCandidates: readonly RelayCandidate[];
  readonly oneTimeSecret: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly requestedDeviceName: string;
  readonly checksum: string;
}

export interface CompanionWakePayload {
  readonly wakeId: string;
  readonly deviceId: string;
  readonly collapseKey: string;
  readonly expiry: number;
}

export interface CompanionAttachmentManifest {
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly chunkSizeBytes: number;
  readonly chunkCount: number;
  readonly sha256: string;
}

export interface CompanionAttachmentChunk {
  readonly attachmentId: string;
  readonly index: number;
  readonly data: string;
}

export interface CompanionAttachmentAck {
  readonly attachmentId: string;
  readonly receivedThrough: number;
  readonly complete: boolean;
}

export interface CompanionRelayGrantClaims {
  readonly version: 1;
  readonly grantId: string;
  readonly serverId: string;
  readonly deviceId: string;
  readonly role: 'host' | 'device';
  readonly planClass: HostedRelayEntitlement['planClass'];
  readonly periodStartedAt: number;
  readonly periodEndsAt: number;
  readonly issuedAt: number;
  readonly expiresAt: number;
}
