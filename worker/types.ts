import type { Config, Env } from './env.js';
import type { Repo, User, Workspace } from './db/repo.js';
import type { Graph } from './whatsapp/graph.js';

export type AppEnv = {
  Bindings: Env;
  Variables: {
    config: Config;
    repo: Repo;
    graph: Graph;
    user: User;
    workspace: Workspace;
  };
};
