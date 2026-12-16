import type { ForgeAdapter, ForgeHost, ForgeRepo, ForgeStatus } from './types';
import { GithubAdapter } from './adapters/github';
import { GitlabAdapter } from './adapters/gitlab';
import { BitbucketAdapter } from './adapters/bitbucket';
import { BitbucketServerAdapter } from './adapters/bitbucketServer';
import { GiteaAdapter } from './adapters/gitea';
import { ForgejoAdapter } from './adapters/forgejo';
import { GerritAdapter } from './adapters/gerrit';

const ADAPTERS: Record<ForgeHost, (instance?: string, account?: string) => ForgeAdapter> = {
  github: (instance) => new GithubAdapter(instance),
  gitlab: (instance) => new GitlabAdapter(instance),
  // ADR-0317 — a Bitbucket `instance` is a Server/DC connection (Cloud rides
  // the OAuth path), so the two products take two adapters rather than one
  // adapter guessing at wire shapes. ADR-0322 — a Server/DC connection also
  // carries the account its token authenticates as (named at connect time);
  // the adapter needs it for the participant-status verdict write.
  bitbucket: (instance, account) =>
    instance === undefined || instance.length === 0
      ? new BitbucketAdapter()
      : new BitbucketServerAdapter(instance, account),
  gitea: (instance) => new GiteaAdapter(instance),
  forgejo: (instance) => new ForgejoAdapter(instance),
  gerrit: (instance) => new GerritAdapter(instance),
};

export class ForgeClient {
  private adapters = new Map<string, ForgeAdapter>();

  /**
   * The adapter for one forge connection. `instance` is a self-hosted
   * authority (GitLab — ADR-0312, GitHub Enterprise Server — ADR-0315); it
   * keys the cache, so two instances never share an adapter and the public
   * forges keep their singletons. `account` (ADR-0322) is the connection's
   * named account and keys with it, so an adapter always carries the account
   * it was fetched with.
   */
  getAdapter(host: ForgeHost, instance?: string, account?: string): ForgeAdapter {
    const key =
      instance === undefined || instance.length === 0
        ? host
        : `${host}:${instance}:${account ?? ''}`;
    let adapter = this.adapters.get(key);
    if (adapter === undefined) {
      adapter = ADAPTERS[host](instance, account);
      this.adapters.set(key, adapter);
    }
    return adapter;
  }

  async getStatus(host: ForgeHost, instance?: string): Promise<ForgeStatus> {
    return this.getAdapter(host, instance).status();
  }

  async getRepo(
    host: ForgeHost,
    owner: string,
    repo: string,
    instance?: string,
  ): Promise<ForgeRepo> {
    return this.getAdapter(host, instance).getRepo(owner, repo);
  }
}

export const forgeClient = new ForgeClient();
