import { describe, expect, it } from 'vitest';

import type { CompanionSnapshot } from './contract';
import {
  DEFAULT_COMPANION_DISPLAY_PREFERENCES,
  deriveCompanionViewModel,
  presentCompanionMessage,
} from './projection';

describe('deriveCompanionViewModel', () => {
  it('keeps another conversation failure out of the current chat status', () => {
    const snapshot = {
      cursor: 'c2',
      revision: 2,
      activeProjectId: 'project-1',
      activeSessionId: 'session-1',
      resources: [
        {
          resource: 'attention',
          id: 'current',
          revision: 2,
          updatedAt: 1,
          value: {
            projectId: 'project-1',
            chronicleId: 'session-1',
            state: 'awaiting_user_input',
            summary: 'Choose an audience',
          },
        },
        {
          resource: 'attention',
          id: 'other-session',
          revision: 2,
          updatedAt: 3,
          value: {
            projectId: 'project-1',
            chronicleId: 'session-2',
            state: 'crashed',
            summary: 'Execution stopped',
          },
        },
        {
          resource: 'attention',
          id: 'other-project',
          revision: 2,
          updatedAt: 4,
          value: {
            projectId: 'project-2',
            chronicleId: 'session-1',
            state: 'crashed',
            summary: 'Another project stopped',
          },
        },
      ],
    } satisfies CompanionSnapshot;
    expect(deriveCompanionViewModel(snapshot).attention?.summary).toBe('Choose an audience');
  });

  it('turns a mixed snapshot into the current companion surfaces', () => {
    const snapshot = {
      cursor: 'c7',
      revision: 7,
      activeProjectId: 'project-1',
      activeSessionId: 'session-1',
      resources: [
        {
          resource: 'project',
          id: 'project-1',
          revision: 7,
          updatedAt: 10,
          value: { id: 'project-1', name: 'Aurora', lastOpened: 10 },
        },
        {
          resource: 'session',
          id: 'session-1',
          revision: 7,
          updatedAt: 20,
          value: { title: 'Companion refresh', projectId: 'project-1', status: 'active' },
        },
        {
          resource: 'message',
          id: 'message-1',
          revision: 7,
          updatedAt: 21,
          value: { sessionId: 'session-1', role: 'assistant', content: 'Ready.', timestamp: 21 },
        },
        {
          resource: 'message',
          id: 'message-2',
          revision: 7,
          updatedAt: 22,
          value: { sessionId: 'session-1', role: 'user', content: 'Ship it.', timestamp: 22 },
        },
        {
          resource: 'plan',
          id: 'plan-1',
          revision: 7,
          updatedAt: 30,
          value: {
            sessionId: 'session-1',
            state: {
              steps: [{ id: 'step-1', title: 'Review the new shell' }],
              decisions: { 'step-1': 'waiting' },
              cancelled: false,
            },
          },
        },
        {
          resource: 'attention',
          id: 'attention-1',
          revision: 7,
          updatedAt: 40,
          value: { summary: 'Choose a deployment target', state: 'awaiting_user_input' },
        },
        {
          resource: 'run',
          id: 'run-1',
          revision: 7,
          updatedAt: 50,
          value: { presetTitle: 'Release checks', status: 'running', startedAt: 50 },
        },
        {
          resource: 'specialist-team',
          id: 'team-1',
          revision: 7,
          updatedAt: 55,
          value: {
            teamId: 'team-1',
            planId: 'plan-specialists',
            objective: 'Audit the project surfaces',
            rationale: 'The project spans mobile and desktop concerns.',
            projectLabel: 'Aurora',
            status: 'validating',
            validationStatus: 'running',
            roles: [
              {
                specialistId: 'mobile-reviewer',
                displayName: 'Mobile App Reviewer',
                jobTitle: 'Mobile App Reviewer',
                responsibility: 'Review the companion app.',
                status: 'complete',
                latestUpdate: 'Report ready',
                reportSummary: 'Found one navigation gap.',
              },
            ],
          },
        },
        {
          resource: 'cost',
          id: 'cost-1',
          revision: 7,
          updatedAt: 60,
          value: {
            totalCostUsd: 1.25,
            entryCount: 3,
            breakdown: [
              {
                provider: 'OpenRouter',
                model: 'Test model',
                calls: 2,
                costUsd: 1.25,
                costKnown: true,
                mainSessionCostUsd: 1,
                specialistCostUsd: 0.25,
                unattributedCostUsd: 0,
                mainSessionCostKnown: true,
                specialistCostKnown: true,
                costAttributionKnown: true,
                inputTokens: 100,
                outputTokens: 20,
              },
            ],
          },
        },
      ],
    } satisfies CompanionSnapshot;

    const view = deriveCompanionViewModel(snapshot);

    expect(view.project?.name).toBe('Aurora');
    expect(view.session?.title).toBe('Companion refresh');
    expect(view.messages.map((message) => message.content)).toEqual(['Ready.', 'Ship it.']);
    expect(view.plan?.waitingStep?.title).toBe('Review the new shell');
    expect(view.plan?.planSteps).toEqual([
      { id: 'step-1', title: 'Review the new shell', status: 'waiting', index: 0 },
    ]);
    expect(view.plan?.updatedAt).toBe(30);
    expect(view.attention?.summary).toBe('Choose a deployment target');
    expect(view.runs[0]?.status).toBe('running');
    expect(view.specialistTeams[0]?.objective).toBe('Audit the project surfaces');
    expect(view.specialistTeams[0]?.roles[0]?.displayName).toBe('Mobile App Reviewer');
    expect(view.specialistTeams[0]?.validationStatus).toBe('running');
    expect(view.cost?.totalCostUsd).toBe(1.25);
    expect(view.cost?.breakdown?.[0]).toMatchObject({
      costKnown: true,
      mainSessionCostUsd: 1,
      specialistCostUsd: 0.25,
      mainSessionCostKnown: true,
      specialistCostKnown: true,
      costAttributionKnown: true,
    });
    expect(view.activity.some((item) => item.label === 'Choose a deployment target')).toBe(true);
    expect(view.activity.find((item) => item.id === 'plan-1')?.updatedAt).toBe(30);
  });

  it('keeps defaults compact without overriding accessibility scaling', () => {
    expect(DEFAULT_COMPANION_DISPLAY_PREFERENCES).toEqual({
      textSize: 'system',
      density: 'compact',
    });
    expect(deriveCompanionViewModel(null).messages).toEqual([]);
    expect(deriveCompanionViewModel(null).project).toBeNull();
  });

  it('does not promote ordinary running activity into a needs-attention message', () => {
    const snapshot = {
      cursor: 'c2',
      revision: 2,
      activeProjectId: 'project-1',
      activeSessionId: 'session-1',
      resources: [
        {
          resource: 'attention',
          id: 'running-1',
          revision: 2,
          updatedAt: 2,
          value: { summary: 'Miton is working', state: 'running' },
        },
      ],
    } satisfies CompanionSnapshot;
    const view = deriveCompanionViewModel(snapshot);
    expect(view.attention).toBeNull();
    expect(view.activity.some((item) => item.id === 'running-1')).toBe(false);
  });

  it('turns a legacy model hand-off into a useful user-facing notice', () => {
    const content =
      "Model switch: openrouter/~deepseek/example/model-1 → openrouter/minimax/example/model-2:free (Forge cache-miss storm).\n\nContinue the user's task from where the conversation left off.";

    const presented = presentCompanionMessage(content);

    expect(presented).toBe(
      'Example Provider switched models. The previous model was missing cached context, so Miton chose a steadier model for this turn. It continued the task from where it left off.',
    );
    expect(presented).not.toContain('openrouter/');
    expect(presented).not.toContain("Continue the user's task");
  });

  it('presents transformed messages in the derived companion view', () => {
    const snapshot = {
      cursor: 'c1',
      revision: 1,
      activeProjectId: null,
      activeSessionId: 'session-1',
      resources: [
        {
          resource: 'message',
          id: 'message-1',
          revision: 1,
          updatedAt: 1,
          value: {
            sessionId: 'session-1',
            role: 'assistant',
            content: 'Model switch: p/a → p/b (cost blow-up).',
            timestamp: 1,
          },
        },
      ],
    } satisfies CompanionSnapshot;

    expect(deriveCompanionViewModel(snapshot).messages[0]?.content).toBe(
      'Miton switched from A to B. The turn was getting expensive, so Miton chose a cheaper model. It continued the task from where it left off.',
    );
  });

  it('populates activeQuestion and activePermissionRequest from projected resources', () => {
    const snapshot: CompanionSnapshot = {
      cursor: 'c2',
      revision: 2,
      activeProjectId: 'project-1',
      activeSessionId: 'session-1',
      resources: [
        {
          resource: 'question',
          id: 'q-1',
          revision: 2,
          updatedAt: 100,
          value: {
            id: 'q-1',
            projectId: 'project-1',
            sessionId: 'session-1',
            prompt: 'Choose database',
            options: [{ id: 'opt-1', label: 'SQLite' }],
            allowCustomResponse: true,
            createdAt: 100,
          },
        },
        {
          resource: 'permission-request',
          id: 'perm-1',
          revision: 2,
          updatedAt: 105,
          value: {
            id: 'perm-1',
            projectId: 'project-1',
            sessionId: 'session-1',
            tool: 'shell_exec',
            description: 'Run migration script',
            inputPreview: 'npm run migrate',
            createdAt: 105,
          },
        },
      ],
    };

    const vm = deriveCompanionViewModel(snapshot);
    expect(vm.activeQuestion).toEqual({
      id: 'q-1',
      projectId: 'project-1',
      sessionId: 'session-1',
      prompt: 'Choose database',
      options: [{ id: 'opt-1', label: 'SQLite', recommended: false }],
      allowCustomResponse: true,
      multiple: false,
      createdAt: 100,
    });
    expect(vm.activePermissionRequest).toEqual({
      id: 'perm-1',
      projectId: 'project-1',
      sessionId: 'session-1',
      tool: 'shell_exec',
      description: 'Run migration script',
      inputPreview: 'npm run migrate',
      createdAt: 105,
    });
    expect(vm.needsAttentionCount).toBe(2);
  });

  it('sets activeQuestion and activePermissionRequest to null when not in snapshot', () => {
    const emptySnapshot: CompanionSnapshot = {
      cursor: 'c3',
      revision: 3,
      activeProjectId: null,
      activeSessionId: null,
      resources: [],
    };

    const vm = deriveCompanionViewModel(emptySnapshot);
    expect(vm.activeQuestion).toBeNull();
    expect(vm.activePermissionRequest).toBeNull();

    const nullVm = deriveCompanionViewModel(null);
    expect(nullVm.activeQuestion).toBeNull();
    expect(nullVm.activePermissionRequest).toBeNull();
  });

  it('parses session.responding status', () => {
    const snapshot: CompanionSnapshot = {
      cursor: 'c4',
      revision: 4,
      activeProjectId: 'project-1',
      activeSessionId: 'session-1',
      resources: [
        {
          resource: 'session',
          id: 'session-1',
          revision: 4,
          updatedAt: 100,
          value: { title: 'Working session', projectId: 'project-1', responding: true },
        },
      ],
    };

    const vm = deriveCompanionViewModel(snapshot);
    expect(vm.session?.responding).toBe(true);
  });
});
