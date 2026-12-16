import { describe, expect, it } from 'vitest';
import { SkillRegistry } from '../registry';
import { renderProcedureSkill, type SelfEvolutionSession } from './extractor';
import {
  createMemoryAutoRegisteredSkillAuditStore,
  createMemorySkillDraftStore,
  createSkillSelfEvolutionRuntime,
  type SelfEvolutionEgressOperation,
  type SelfEvolutionRuntimeOptions,
  type WithEgressAccounting,
} from './index';

const EVIDENCE = [
  { sessionId: 'past-1', outcome: 'succeeded' as const, useCase: 'release', schemaMatches: true },
  { sessionId: 'past-2', outcome: 'succeeded' as const, useCase: 'release', schemaMatches: true },
];

function session(overrides: Partial<SelfEvolutionSession> = {}): SelfEvolutionSession {
  return {
    id: 'current-1',
    workspacePath: '/workspace/project',
    outcome: 'succeeded',
    title: 'Deploy the release',
    messages: [
      { role: 'user', content: 'Deploy the release.' },
      { role: 'tool', toolName: 'shell', content: 'run the release checks', succeeded: true },
    ],
    ...overrides,
  };
}

function runtime(
  overrides: Partial<SelfEvolutionRuntimeOptions> = {},
): ReturnType<typeof createSkillSelfEvolutionRuntime> {
  const options: SelfEvolutionRuntimeOptions = {
    context: 'chat',
    workspacePath: '/workspace/project',
    registry: new SkillRegistry(),
    drafts: createMemorySkillDraftStore(),
    audit: createMemoryAutoRegisteredSkillAuditStore(),
    synthesise: renderProcedureSkill,
    withEgressAccounting: async (_operation, action) => action(),
    now: () => 1_735_689_600_000,
    idFactory: (() => {
      let count = 0;
      return (prefix: string) => `${prefix}-${++count}`;
    })(),
    ...overrides,
  };
  return createSkillSelfEvolutionRuntime(options);
}

describe('chat-session self-evolution runtime', () => {
  it('auto-registers only after both confidence axes and records a monotonic audit row', async () => {
    const egressOperations: string[] = [];
    const withEgressAccounting: WithEgressAccounting = async <T>(
      operation: SelfEvolutionEgressOperation,
      action: () => Promise<T>,
    ): Promise<T> => {
      egressOperations.push(operation);
      return action();
    };
    const instance = runtime({ withEgressAccounting });
    const result = await instance.proposeFromSession(session(), {
      enabled: true,
      sessionMode: 'autoedit',
      usefulnessEvidence: EVIDENCE,
    });

    expect(result.status).toBe('auto-registered');
    if (result.status !== 'auto-registered') return;
    expect(result.audit).toMatchObject({
      name: 'deploy-the-release',
      confidenceAegis: 0,
      confidenceUsefulness: 1,
      nonce: 1,
    });
    expect(egressOperations).toEqual(['skill-procedure-extraction']);
    expect(await instance.listAutoRegistered()).toHaveLength(1);
  });

  it('drafts a G0 candidate after redaction and never registers it automatically', async () => {
    const instance = runtime({
      synthesise: async (input) =>
        `${renderProcedureSkill(input)}\nContact jane@example.com for approval.`,
    });
    const result = await instance.proposeFromSession(session(), {
      enabled: true,
      sessionMode: 'autoedit',
      usefulnessEvidence: EVIDENCE,
    });

    expect(result.status).toBe('drafted');
    if (result.status !== 'drafted') return;
    expect(result.reason).toBe('aegis');
    expect(result.draft.tags).toContain('G0 redaction tripped');
    expect(result.draft.confidenceUsefulness).toBe(0);
    expect(result.draft.skillMarkdown).not.toContain('jane@example.com');
  });

  it('keeps low-usefulness candidates as drafts and supports approve, reject, and revoke', async () => {
    const instance = runtime();
    const result = await instance.proposeFromSession(session(), {
      enabled: true,
      sessionMode: 'fullaccess',
      usefulnessEvidence: [EVIDENCE[0]!],
    });
    expect(result.status).toBe('drafted');
    if (result.status !== 'drafted') return;

    const approval = await instance.approveDraft(result.draft.id);
    expect(approval.status).toBe('approved');
    if (approval.status !== 'approved') return;
    expect(await instance.listAutoRegistered()).toHaveLength(1);

    const revoke = await instance.revokeAutoRegistered(approval.audit.id);
    expect(revoke.status).toBe('revoked');
    expect(await instance.listAutoRegistered()).toEqual([]);

    const second = await instance.proposeFromSession(
      session({ id: 'current-2', title: 'Review the release' }),
      {
        enabled: true,
        sessionMode: 'autoedit',
        usefulnessEvidence: [],
      },
    );
    expect(second.status).toBe('drafted');
    if (second.status !== 'drafted') return;
    expect(await instance.rejectDraft(second.draft.id)).toMatchObject({ status: 'rejected' });
  });

  it('enforces global opt-in, mode taxonomy, workflow isolation, and workspace isolation', async () => {
    const instance = runtime();
    await expect(
      instance.proposeFromSession(session(), {
        enabled: false,
        sessionMode: 'autoedit',
        usefulnessEvidence: EVIDENCE,
      }),
    ).resolves.toEqual({ status: 'skipped', reason: 'disabled' });
    await expect(
      instance.proposeFromSession(session(), {
        enabled: true,
        sessionMode: 'chat',
        usefulnessEvidence: EVIDENCE,
      }),
    ).resolves.toEqual({ status: 'skipped', reason: 'mode-off' });
    await expect(
      instance.proposeFromSession(session(), {
        enabled: true,
        sessionMode: 'plan',
        usefulnessEvidence: EVIDENCE,
      }),
    ).resolves.toEqual({ status: 'skipped', reason: 'mode-opt-in-required' });

    const workflow = runtime({ context: 'workflow' });
    await expect(
      workflow.proposeFromSession(session(), {
        enabled: true,
        sessionMode: 'autoedit',
        usefulnessEvidence: EVIDENCE,
      }),
    ).resolves.toEqual({ status: 'blocked', reason: 'workflow-only' });

    const otherWorkspace = runtime({ workspacePath: '/workspace/other' });
    await expect(
      otherWorkspace.proposeFromSession(session(), {
        enabled: true,
        sessionMode: 'autoedit',
        usefulnessEvidence: EVIDENCE,
      }),
    ).resolves.toEqual({ status: 'blocked', reason: 'workspace-mismatch' });
  });

  it('turns the daily auto-register cap and name collision into reviewable drafts', async () => {
    const instance = runtime({ dailyCap: 0 });
    const result = await instance.proposeFromSession(session(), {
      enabled: true,
      sessionMode: 'autoedit',
      usefulnessEvidence: EVIDENCE,
    });
    expect(result.status).toBe('drafted');
    if (result.status !== 'drafted') return;
    expect(result.reason).toBe('daily-cap');

    const collision = runtime({
      registry: (() => {
        const registry = new SkillRegistry();
        registry.loadFromMarkdown(
          '---\nname: deploy-the-release\ndescription: Existing\n---\nExisting body.',
        );
        return registry;
      })(),
    });
    const collisionResult = await collision.proposeFromSession(session(), {
      enabled: true,
      sessionMode: 'autoedit',
      usefulnessEvidence: EVIDENCE,
    });
    expect(collisionResult.status).toBe('drafted');
    if (collisionResult.status === 'drafted') expect(collisionResult.reason).toBe('name-conflict');
  });

  /**
   * The nonce is `max(existing) + 1` read across an `await`, so two proposals
   * resolving concurrently used to compute the same value and the audit's
   * ordering key stopped being unique. Registration is serialised now.
   */
  it('allocates distinct nonces to concurrent proposals', async () => {
    const registry = new SkillRegistry();
    const audit = createMemoryAutoRegisteredSkillAuditStore();
    const instance = runtime({ registry, audit, dailyCap: 10 });

    const [first, second] = await Promise.all([
      instance.proposeFromSession(session({ id: 'a', title: 'Deploy the release' }), {
        enabled: true,
        sessionMode: 'autoedit',
        usefulnessEvidence: EVIDENCE,
      }),
      instance.proposeFromSession(session({ id: 'b', title: 'Cut a hotfix' }), {
        enabled: true,
        sessionMode: 'autoedit',
        usefulnessEvidence: EVIDENCE,
      }),
    ]);

    expect(first.status).toBe('auto-registered');
    expect(second.status).toBe('auto-registered');
    const rows = await instance.listAutoRegistered();
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.nonce)).size).toBe(2);
  });

  /**
   * The auto-register path builds its `SkillDraft` in memory and never `put`s
   * it, so `registerSkill` must not try to delete it. A store that throws on an
   * unknown id would otherwise roll back a registration that had succeeded.
   */
  it('does not delete a draft the auto-register path never stored', async () => {
    const removed: string[] = [];
    const drafts = createMemorySkillDraftStore();
    const strictDrafts: typeof drafts = {
      ...drafts,
      remove: async (id: string) => {
        const existing = await drafts.get(id);
        if (!existing) throw new Error(`no such draft: ${id}`);
        removed.push(id);
        return drafts.remove(id);
      },
    };

    const instance = runtime({ drafts: strictDrafts });
    const result = await instance.proposeFromSession(session(), {
      enabled: true,
      sessionMode: 'autoedit',
      usefulnessEvidence: EVIDENCE,
    });

    expect(result.status).toBe('auto-registered');
    expect(removed).toEqual([]);
    expect(await instance.listAutoRegistered()).toHaveLength(1);
  });
});
