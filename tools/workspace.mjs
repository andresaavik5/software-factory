// Where factory projects live (ADR-F-005). In a clone of the repository: the repository itself, as before.
// In a plugin install (the plugin root holds .claude-plugin/plugin.json): the workspace Claude Code is
// opened in (CLAUDE_PROJECT_DIR, else the current folder), never the plugin folder, which every update replaces.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const isPluginInstall = (root) => existsSync(join(root, '.claude-plugin', 'plugin.json'));

export function workspaceRoot(root) {
  if (!isPluginInstall(root)) return resolve(root);
  return resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
}

export const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
export const NAME_HELP = 'project names use lowercase letters, digits and hyphens: ^[a-z0-9][a-z0-9-]*$';
