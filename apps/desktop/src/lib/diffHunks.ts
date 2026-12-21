/** One applicable slice of a unified diff, with the file header git apply needs. */
export interface DiffHunk {
  header: string;
  body: string;
  patch: string;
  lines: string[];
}

/**
 * Split `git diff` output into hunks. Each hunk patch repeats the file header
 * so `git apply --cached` can stage or unstage that block alone.
 */
export function parseDiffHunks(diff: string): DiffHunk[] {
  const text = diff.replace(/\r\n/g, "\n");
  if (!text.trim()) return [];
  const lines = text.split("\n");
  const hunks: DiffHunk[] = [];
  let fileHeader: string[] = [];
  let current: string[] | null = null;

  const flush = () => {
    if (!current || current.length === 0) return;
    const header = current[0] ?? "";
    const body = current.join("\n");
    const patch = [...fileHeader, ...current].join("\n");
    hunks.push({
      header,
      body,
      patch: patch.endsWith("\n") ? patch : `${patch}\n`,
      lines: current,
    });
    current = null;
  };

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      flush();
      fileHeader = [line];
      continue;
    }
    if (
      fileHeader.length > 0 &&
      current === null &&
      (line.startsWith("index ") ||
        line.startsWith("--- ") ||
        line.startsWith("+++ ") ||
        line.startsWith("new file") ||
        line.startsWith("deleted file") ||
        line.startsWith("old mode") ||
        line.startsWith("new mode") ||
        line.startsWith("similarity ") ||
        line.startsWith("rename ") ||
        line.startsWith("copy "))
    ) {
      fileHeader.push(line);
      continue;
    }
    if (line.startsWith("@@")) {
      flush();
      current = [line];
      continue;
    }
    if (current) current.push(line);
    else if (fileHeader.length > 0) fileHeader.push(line);
  }
  flush();
  return hunks;
}
