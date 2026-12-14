// Where factory projects live (ADR-F-005). In a clone of the repository: the repository itself, as before.
// In a plugin install (the plugin root holds .claude-plugin/plugin.json): the workspace, never the plugin
// folder, which every update replaces. The workspace is the nearest folder at or above CLAUDE_PROJECT_DIR (else
// the current folder) that holds projects/<name>/.factory (or, without a name, any projects/*/.factory); when
// there is none, the starting folder, so the tools report "no project here" (ARCH-1, FR-014).
import { closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readdirSync, writeSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
export const NAME_HELP = 'project names use lowercase letters, digits and hyphens: ^[a-z0-9][a-z0-9-]*$';

export const isPluginInstall = (root) => existsSync(join(root, '.claude-plugin', 'plugin.json'));

const hasProjects = (d) => {
  try {
    return readdirSync(join(d, 'projects')).some((n) => existsSync(join(d, 'projects', n, '.factory')));
  } catch {
    return false;
  }
};

/**
 * A path from Git for Windows' bash (/c/Users/…) in the form Node uses on Windows (C:\Users\…); other paths and
 * other platforms are returned unchanged (FR-015 AC-6). C:/Users/… needs no change: Node accepts it.
 */
export function fromPosixPath(p, platform = process.platform) {
  const m = platform === 'win32' ? /^\/([A-Za-z])(\/.*)?$/.exec(p ?? '') : null;
  return m ? `${m[1].toUpperCase()}:${(m[2] || '/').replace(/\//g, '\\')}` : p;
}

/** A path for an argument to bash: forward slashes on Windows (C:/Users/…), unchanged elsewhere. */
export const bashPath = (p, platform = process.platform) => (platform === 'win32' ? p.replace(/\\/g, '/') : p);

export function workspaceRoot(root, name) {
  if (!isPluginInstall(root)) return resolve(root);
  const start = resolve(fromPosixPath(process.env.CLAUDE_PROJECT_DIR) || process.cwd());
  const holds = NAME_RE.test(name ?? '') ? (d) => existsSync(join(d, 'projects', name, '.factory')) : hasProjects;
  for (let d = start; ; d = dirname(d)) {
    if (holds(d)) return d;
    if (dirname(d) === d) return start;
  }
}

/** Throws unless `file` lies under `base` and no existing part of it below `base` is a symbolic link (SEC-F-1). */
export function assertSafePath(base, file) {
  const rel = relative(base, file);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`refusing to write ${file}: it is outside ${base}`);
  let cur = base;
  for (const part of rel.split(sep)) {
    cur = join(cur, part);
    let st;
    try {
      st = lstatSync(cur);
    } catch {
      break; // does not exist yet; nothing below it exists either
    }
    if (st.isSymbolicLink()) throw new Error(`refusing to write ${file}: ${cur} is a symbolic link`);
  }
}

/**
 * Writes `data` to `file` inside the workspace `base`, creating folders, but never through a symbolic link, a
 * hard link or outside `base` (SEC-F-1, CWE-59). The final open also refuses a link (O_NOFOLLOW).
 */
export function safeWriteFile(base, file, data) {
  assertSafePath(base, file);
  mkdirSync(dirname(file), { recursive: true });
  if (existsSync(file)) {
    const st = lstatSync(file);
    if (!st.isFile() || st.nlink > 1) throw new Error(`refusing to write ${file}: it is not a regular file with a single link`);
  }
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o644);
  try {
    writeSync(fd, data);
  } finally {
    closeSync(fd);
  }
}

/** mkdir -p inside the workspace `base`, never through a symbolic link. */
export function safeMkdir(base, dir) {
  assertSafePath(base, join(dir, '.'));
  mkdirSync(dir, { recursive: true });
}
