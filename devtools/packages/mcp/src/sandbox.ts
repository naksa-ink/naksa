import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function safeRealpath(dirPath: string): string | null {
  try {
    if (!fs.existsSync(dirPath)) return null;
    return fs.realpathSync(dirPath);
  } catch {
    return null;
  }
}

function isWithinDir(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/**
 * Workspace sandbox for local MCP execution.
 * - Strict mode (when `rootDir` or `NAKSA_ROOT` is explicitly set): confines all reads/writes/symlinks
 *   strictly within `rootDir`.
 * - User-workspace mode (default `npx naksa-mcp` with no `NAKSA_ROOT`): resolves relative paths against
 *   `process.cwd()` while permitting valid user project and temp paths under `os.homedir()` and `os.tmpdir()`
 *   (and blocking sensitive credential/system directories like `~/.ssh`, `~/.aws`, `~/.gnupg`, `/etc`).
 */
export class WorkspaceSandbox {
  public readonly rootDir: string;
  public readonly strictRoot: boolean;
  private readonly allowedRoots: string[];
  private readonly blockedPrefixes: string[];

  constructor(rootDir?: string) {
    const explicitRoot =
      (typeof rootDir === 'string' && rootDir.trim() ? rootDir.trim() : '') ||
      (typeof process.env.NAKSA_ROOT === 'string' && process.env.NAKSA_ROOT.trim()
        ? process.env.NAKSA_ROOT.trim()
        : '');
    this.strictRoot = Boolean(explicitRoot);
    const rawRoot = explicitRoot || process.cwd();
    fs.mkdirSync(rawRoot, { recursive: true });
    this.rootDir = fs.realpathSync(rawRoot);

    const home = safeRealpath(os.homedir()) ?? os.homedir();
    const tmp = safeRealpath(os.tmpdir()) ?? os.tmpdir();
    this.allowedRoots = this.strictRoot
      ? [this.rootDir]
      : Array.from(
          new Set(
            [
              this.rootDir,
              os.homedir(),
              home,
              os.tmpdir(),
              tmp,
              '/tmp',
              safeRealpath('/tmp'),
              '/private/tmp',
              '/var/folders',
              '/private/var/folders',
              safeRealpath('/var/folders'),
            ].filter((v): v is string => Boolean(v)),
          ),
        );

    this.blockedPrefixes = Array.from(
      new Set(
        [
          path.join(home, '.ssh'),
          path.join(home, '.aws'),
          path.join(home, '.gnupg'),
          path.join(home, '.kube'),
          path.join(home, '.netrc'),
          path.join(home, '.config', 'gcloud'),
          '/etc',
          '/private/etc',
          '/System',
          '/var/root',
        ].flatMap((p) => {
          const rp = safeRealpath(p);
          return rp && rp !== p ? [p, rp] : [p];
        }),
      ),
    );
  }

  private assertWithinRoot(candidate: string, originalInput: string): void {
    for (const blocked of this.blockedPrefixes) {
      if (isWithinDir(blocked, candidate)) {
        throw new Error(`Path "${originalInput}" accesses restricted directory (${blocked})`);
      }
    }
    if (this.strictRoot) {
      if (!isWithinDir(this.rootDir, candidate)) {
        throw new Error(`Path "${originalInput}" escapes workspace root (${this.rootDir})`);
      }
      return;
    }
    if (!this.allowedRoots.some((root) => isWithinDir(root, candidate))) {
      throw new Error(`Path "${originalInput}" escapes workspace root (${this.rootDir})`);
    }
  }

  /**
   * Resolves a path for reading. Rejects `..` escape and symlinks pointing outside root.
   */
  resolveReadPath(inputPath: string): string {
    if (!inputPath || typeof inputPath !== 'string') {
      throw new Error('File path is required');
    }
    const candidate = path.resolve(this.rootDir, inputPath);
    this.assertWithinRoot(candidate, inputPath);
    if (!fs.existsSync(candidate)) {
      throw new Error(`File not found: ${inputPath}`);
    }
    const real = fs.realpathSync(candidate);
    this.assertWithinRoot(real, inputPath);
    return real;
  }

  /**
   * Resolves a path for writing (creating parent dirs inside root if needed).
   * Rejects `..` escape and any existing symlink/parent pointing outside root.
   */
  resolveWritePath(inputPath: string): string {
    if (!inputPath || typeof inputPath !== 'string') {
      throw new Error('File path is required');
    }
    const candidate = path.resolve(this.rootDir, inputPath);
    this.assertWithinRoot(candidate, inputPath);

    // Walk up until we find an existing ancestor and verify its realpath is inside root
    let probe = candidate;
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
    if (fs.existsSync(probe)) {
      const realProbe = fs.realpathSync(probe);
      this.assertWithinRoot(realProbe, inputPath);
    }

    // If the target itself exists and is a symlink, verify its target is inside root
    if (fs.existsSync(candidate)) {
      const realTarget = fs.realpathSync(candidate);
      this.assertWithinRoot(realTarget, inputPath);
    }

    fs.mkdirSync(path.dirname(candidate), { recursive: true });
    return candidate;
  }

  toRelative(absPath: string): string {
    if (isWithinDir(this.rootDir, absPath)) {
      return path.relative(this.rootDir, absPath).split(path.sep).join('/') || '.';
    }
    return absPath.split(path.sep).join('/');
  }

  listFilesByExtension(ext: string, maxDepth = 6): string[] {
    const results: string[] = [];
    const ignored = new Set(['node_modules', '.git', 'dist', '.next', '.venv']);

    const walk = (dir: string, depth: number) => {
      if (depth > maxDepth) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (ignored.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) {
          // Verify symlink stays inside root before following
          try {
            const real = fs.realpathSync(full);
            this.assertWithinRoot(real, full);
            const stat = fs.statSync(real);
            if (stat.isDirectory()) {
              walk(real, depth + 1);
            } else if (stat.isFile() && entry.name.endsWith(ext)) {
              results.push(full);
            }
          } catch {
            // Skip symlinks pointing outside root
          }
          continue;
        }
        if (entry.isDirectory()) {
          walk(full, depth + 1);
        } else if (entry.isFile() && entry.name.endsWith(ext)) {
          results.push(full);
        }
      }
    };

    walk(this.rootDir, 0);
    return results.sort();
  }
}
