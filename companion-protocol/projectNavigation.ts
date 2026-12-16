import type { CompanionProjectedResource } from './contract';

export interface ProjectSessionGroup {
  readonly id: string;
  readonly title: string;
  readonly project: CompanionProjectedResource | null;
  readonly sessions: readonly CompanionProjectedResource[];
  readonly isCurrentProject: boolean;
  readonly requiresProjectSwitch: boolean;
}

function valueRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function projectTitle(resource: CompanionProjectedResource): string {
  const value = valueRecord(resource.value);
  const name = value.name ?? value.title;
  return typeof name === 'string' && name.trim() ? name.trim() : 'Untitled project';
}

function sessionProjectId(resource: CompanionProjectedResource): string | null {
  const value = valueRecord(resource.value);
  return typeof value.projectId === 'string' && value.projectId.trim() ? value.projectId : null;
}

/** Hide another project's name and session titles until the device can switch projects. */
export function projectNavigationResources(
  resources: readonly CompanionProjectedResource[],
  activeProjectId: string | null,
  activeSessionId: string | null,
  canSwitchProjects: boolean,
): readonly CompanionProjectedResource[] {
  return resources.filter((resource) => {
    if (resource.resource === 'project') {
      return canSwitchProjects || resource.id === activeProjectId;
    }
    if (resource.resource !== 'session') return false;
    return (
      canSwitchProjects ||
      resource.id === activeSessionId ||
      sessionProjectId(resource) === activeProjectId
    );
  });
}

export function buildProjectSessionGroups(
  resources: readonly CompanionProjectedResource[],
  activeProjectId: string | null,
  activeSessionId: string | null,
): readonly ProjectSessionGroup[] {
  const projectsById = new Map<string, CompanionProjectedResource>();
  for (const resource of resources) {
    if (resource.resource !== 'project') continue;
    const existing = projectsById.get(resource.id);
    if (
      existing === undefined ||
      resource.revision > existing.revision ||
      (resource.revision === existing.revision && resource.updatedAt > existing.updatedAt)
    ) {
      projectsById.set(resource.id, resource);
    }
  }
  const projects = [...projectsById.values()];
  const sessions = resources.filter((resource) => resource.resource === 'session');
  const sessionsByProjectId = new Map<string, CompanionProjectedResource[]>();
  const personalSessions: CompanionProjectedResource[] = [];

  for (const session of sessions) {
    const sessionProject = sessionProjectId(session);
    const projectId =
      session.id === activeSessionId && activeProjectId !== null && sessionProject !== null
        ? activeProjectId
        : sessionProject;
    if (projectId === null) {
      personalSessions.push(session);
      continue;
    }
    const group = sessionsByProjectId.get(projectId) ?? [];
    group.push(session);
    sessionsByProjectId.set(projectId, group);
  }

  const orderedProjects = [...projects].sort((left, right) => {
    if (left.id === activeProjectId) return -1;
    if (right.id === activeProjectId) return 1;
    return right.updatedAt - left.updatedAt;
  });
  const titleCounts = new Map<string, number>();
  for (const project of orderedProjects) {
    const title = projectTitle(project);
    titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
  }
  const seenTitles = new Map<string, number>();
  const knownProjectIds = new Set(orderedProjects.map((project) => project.id));
  const groups: ProjectSessionGroup[] = orderedProjects.map((project) => {
    const baseTitle = projectTitle(project);
    const titleNumber = (seenTitles.get(baseTitle) ?? 0) + 1;
    seenTitles.set(baseTitle, titleNumber);
    const title =
      (titleCounts.get(baseTitle) ?? 0) > 1 && titleNumber > 1
        ? `${baseTitle} (another folder${titleNumber > 2 ? ` ${titleNumber}` : ''})`
        : baseTitle;
    const projectSessions = sortSessions(
      sessionsByProjectId.get(project.id) ?? [],
      activeSessionId,
    );
    const isCurrentProject =
      project.id === activeProjectId ||
      projectSessions.some((session) => session.id === activeSessionId);
    return {
      id: `project:${project.id}`,
      title,
      project,
      sessions: projectSessions,
      isCurrentProject,
      requiresProjectSwitch: !isCurrentProject,
    };
  });

  if (activeProjectId && !knownProjectIds.has(activeProjectId)) {
    groups.unshift({
      id: `project:${activeProjectId}`,
      title: 'Current project',
      project: null,
      sessions: sortSessions(sessionsByProjectId.get(activeProjectId) ?? [], activeSessionId),
      isCurrentProject: true,
      requiresProjectSwitch: false,
    });
    knownProjectIds.add(activeProjectId);
  }

  const otherProjectSessions: CompanionProjectedResource[] = [];
  for (const [projectId, projectSessions] of sessionsByProjectId) {
    if (knownProjectIds.has(projectId)) continue;
    otherProjectSessions.push(...projectSessions);
  }

  if (otherProjectSessions.length > 0) {
    groups.push({
      id: 'other-projects',
      title: 'Other projects',
      project: null,
      sessions: sortSessions(otherProjectSessions, activeSessionId),
      isCurrentProject: false,
      requiresProjectSwitch: true,
    });
  }

  if (personalSessions.length > 0) {
    groups.push({
      id: 'personal-chats',
      title: 'Personal chats',
      project: null,
      sessions: sortSessions(personalSessions, activeSessionId),
      isCurrentProject: false,
      requiresProjectSwitch: activeProjectId !== null,
    });
  }

  return groups;
}

function sortSessions(
  sessions: readonly CompanionProjectedResource[],
  activeSessionId: string | null,
): readonly CompanionProjectedResource[] {
  return [...sessions].sort((left, right) => {
    if (left.id === activeSessionId) return -1;
    if (right.id === activeSessionId) return 1;
    return right.updatedAt - left.updatedAt;
  });
}
