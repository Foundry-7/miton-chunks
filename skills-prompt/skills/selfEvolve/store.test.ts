import { describe, expect, it, vi } from 'vitest';
import {
  createMemorySkillDraftStore,
  createSkillDraftStore,
  DEFAULT_SELF_EVOLUTION_DRAFT_DIRECTORY,
  type SkillDraft,
  type SkillDraftFileSystem,
} from './store';

const DRAFT: SkillDraft = {
  id: 'draft-1',
  workspacePath: '/workspace/project',
  sessionId: 'session-1',
  skillName: 'release-check',
  skillMarkdown: '---\nname: release-check\ndescription: Check releases\n---\nRun checks.',
  createdAt: 100,
  confidenceAegis: 1,
  confidenceUsefulness: 0.3,
  aegisSummary: { signalCount: 1, byCategory: { 'pii:email': 1 } },
  tags: ['G0 redaction tripped'],
  reason: 'aegis',
};

function fakeFileSystem(): SkillDraftFileSystem {
  const files = new Map<string, string>();
  return {
    ensureDirectory: vi.fn(async () => {}),
    listFiles: vi.fn(async (directory) =>
      [...files.keys()]
        .filter((path) => path.startsWith(`${directory}/`))
        .map((path) => path.slice(directory.length + 1)),
    ),
    readFile: vi.fn(async (path) => files.get(path) ?? null),
    writeFile: vi.fn(async (path, content) => {
      files.set(path, content);
    }),
    removeFile: vi.fn(async (path) => {
      files.delete(path);
    }),
  };
}

describe('self-evolution draft stores', () => {
  it('keeps the in-memory test store ordered and removable', async () => {
    const store = createMemorySkillDraftStore();
    await store.put(DRAFT);
    expect(await store.get(DRAFT.id)).toEqual(DRAFT);
    expect(await store.list()).toEqual([DRAFT]);
    await store.remove(DRAFT.id);
    expect(await store.list()).toEqual([]);
  });

  it('persists JSON drafts through the host filesystem adapter under the locked directory', async () => {
    const fileSystem = fakeFileSystem();
    const store = createSkillDraftStore(fileSystem);

    await store.put(DRAFT);

    expect(fileSystem.ensureDirectory).toHaveBeenCalledWith(DEFAULT_SELF_EVOLUTION_DRAFT_DIRECTORY);
    expect(await store.list()).toEqual([DRAFT]);
    expect(await store.get(DRAFT.id)).toEqual(DRAFT);
    await store.remove(DRAFT.id);
    expect(await store.get(DRAFT.id)).toBeUndefined();
  });
});
