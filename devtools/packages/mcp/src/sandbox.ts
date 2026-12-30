import fs from 'node:fs';
import path from 'node:path';

/**
 * Strict workspace root sandbox.
 * Resolves every path against NAKSA_ROOT || process.cwd(),
 * rejecting `..` traversal and symlinks pointing outside the root.
 */
export class WorkspaceSandbox {
  public readonly rootDir: string;

  constructor(rootDir?: string) {
    const rawRoot = rootDir || process.env.NAKSA_ROOT || process.cwd();
    fs.mkdirSync(rawRoot, { recursive: true });
    this.rootDir = fs.realpathSync(rawRoot);
  }

  private assertWithinRoot(candidate: string, originalInput: string): void {
    const rel = path.relative(this.rootDir, candidate);
    if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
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
    return path.relative(this.rootDir, absPath).split(path.sep).join('/');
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
