import type { Hunk } from './types/index.js';

export interface PatchChunk {
  /**
    * `diff --git a/… b/…` header line. A type change (file ↔ link, status T) produces two consecutive blocks
    * with the same header: buildContext merges them to keep the association with name-status.
   */
  header: string;
  binary: boolean;
  hunks: Hunk[];
  additions: number;
  deletions: number;
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

/** Splits a unified patch (`git diff`) into one block per file, in git order. */
export function parsePatch(patch: string): PatchChunk[] {
  const chunks: PatchChunk[] = [];
  let current: PatchChunk | undefined;
  let hunk: Hunk | undefined;
  let oldLine = 0;
  let newLine = 0;

  for (const raw of patch.split('\n')) {
    if (raw.startsWith('diff --git ')) {
      current = { header: raw, binary: false, hunks: [], additions: 0, deletions: 0 };
      chunks.push(current);
      hunk = undefined;
      continue;
    }
    if (!current) continue;

    const m = HUNK_RE.exec(raw);
    if (m) {
      hunk = {
        oldStart: Number(m[1]),
        oldLines: m[2] === undefined ? 1 : Number(m[2]),
        newStart: Number(m[3]),
        newLines: m[4] === undefined ? 1 : Number(m[4]),
        header: m[5] ?? '',
        lines: [],
      };
      oldLine = hunk.oldStart;
      newLine = hunk.newStart;
      current.hunks.push(hunk);
      continue;
    }

    if (!hunk) {
      if (raw.startsWith('Binary files ') || raw === 'GIT binary patch') current.binary = true;
      continue;
    }

    const tag = raw[0];
    if (tag === '+') {
      hunk.lines.push({ type: 'add', text: raw.slice(1), newLine: newLine++ });
      current.additions++;
    } else if (tag === '-') {
      hunk.lines.push({ type: 'del', text: raw.slice(1), oldLine: oldLine++ });
      current.deletions++;
    } else if (tag === ' ') {
      hunk.lines.push({ type: 'ctx', text: raw.slice(1), oldLine: oldLine++, newLine: newLine++ });
    }
    // `\ No newline at end of file` and trailing empty lines: ignored.
  }
  return chunks;
}

/** Added lines of a set of hunks, with their number in the head version. */
export function addedLines(hunks: Hunk[]): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  for (const h of hunks) for (const l of h.lines) if (l.type === 'add') out.push({ line: l.newLine!, text: l.text });
  return out;
}

export function removedLines(hunks: Hunk[]): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  for (const h of hunks) for (const l of h.lines) if (l.type === 'del') out.push({ line: l.oldLine!, text: l.text });
  return out;
}

/** Truncates hunks to `maxLines` lines in total (mutates the received array). Returns true if truncated. */
export function truncateHunks(hunks: Hunk[], maxLines: number): boolean {
  let budget = maxLines;
  for (let i = 0; i < hunks.length; i++) {
    const h = hunks[i];
    if (h.lines.length <= budget) {
      budget -= h.lines.length;
      continue;
    }
    h.lines = h.lines.slice(0, Math.max(0, budget));
    hunks.length = h.lines.length ? i + 1 : i;
    return true;
  }
  return false;
}
