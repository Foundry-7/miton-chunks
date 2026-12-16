import { describe, expect, it } from 'vitest';

import {
  COMPANION_CAPABILITIES,
  COMPANION_ACTION_CAPABILITY,
  COMPANION_COMMAND_ACTIONS,
  COMPANION_DEVICE_SCOPE_PRESETS,
  COMPANION_ENVELOPE_KINDS,
  COMPANION_ERROR_CODES,
  COMPANION_LIMITS,
  COMPANION_PROTOCOL_ID,
  COMPANION_PROTOCOL_RANGE,
  COMPANION_TRANSPORTS,
} from '../index';

describe('companion protocol contract', () => {
  it('uses one namespaced version range across every transport', () => {
    expect(COMPANION_PROTOCOL_ID).toBe('miton.companion');
    expect(COMPANION_PROTOCOL_RANGE).toEqual({ minimum: 1, maximum: 2 });
    expect(COMPANION_TRANSPORTS).toEqual([
      'direct',
      'hosted-relay',
      'personal-relay',
      'self-hosted-relay',
      // ADR-0232 §6 — desktop-to-desktop over the local network.
      'lan-direct',
    ]);
  });

  it('locks the envelope kinds required for bootstrap, projection and command exchange', () => {
    expect(COMPANION_ENVELOPE_KINDS).toEqual([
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
    ]);
  });

  it('locks independently assignable device capabilities', () => {
    expect(COMPANION_CAPABILITIES).toEqual([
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
    ]);
  });

  it('locks command actions that must re-enter canonical desktop action paths', () => {
    expect(COMPANION_COMMAND_ACTIONS).toEqual([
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
      'session.handoff',
      'message.estimate',
    ]);
  });

  it('keeps plan decisions in Approve scope and ordinary questions in Steer scope', () => {
    expect(COMPANION_ACTION_CAPABILITY).toMatchObject({
      'plan.approve': 'plans.approve',
      'plan.reject': 'plans.approve',
      'plan.answer': 'plans.approve',
      'question.answer': 'questions.answer',
      'goal.create': 'goals.write',
    });
    expect(COMPANION_DEVICE_SCOPE_PRESETS.steer).toContain('questions.answer');
    expect(COMPANION_DEVICE_SCOPE_PRESETS.steer).not.toContain('plans.approve');
    expect(COMPANION_DEVICE_SCOPE_PRESETS.approve).toContain('plans.approve');
  });

  it('uses stable machine codes rather than upstream or presentation copy', () => {
    expect(COMPANION_ERROR_CODES).toEqual([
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
      'target_not_visible',
      'network_scope_denied',
    ]);
  });

  it('locks allocation, replay, rate and pairing limits before decoders exist', () => {
    expect(COMPANION_LIMITS).toEqual({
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
  });
});
