import type { FileNode } from "./types";

export interface FileMention {
  /** Index of the `@` that opened the mention. */
  start: number;
  /** Caret position where the query ends. */
  end: number;
  query: string;
}

export interface MentionCandidate {
  path: string;
  relative: string;
  isDir: boolean;
}

/** `@` starts a file mention only at the beginning or after whitespace. */
export function activeFileMention(
  text: string,
  caret: number,
): FileMention | null {
  const end = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, end);
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(before.charAt(at - 1))) return null;
  const query = before.slice(at + 1);
  if (/[\s@]/.test(query)) return null;
  return { start: at, end, query };
}

export function relativeToProject(path: string, projectDir: string): string {
  const norm = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "");
  const file = norm(path);
  const root = norm(projectDir);
  if (file.toLowerCase() === root.toLowerCase()) return "";
  if (file.toLowerCase().startsWith(`${root.toLowerCase()}/`)) {
    return file.slice(root.length + 1);
  }
  return file;
}

export function flattenMentionCandidates(
  nodes: FileNode[],
  projectDir: string,
): MentionCandidate[] {
  const out: MentionCandidate[] = [];
  const walk = (list: FileNode[]) => {
    for (const node of list) {
      const relative = relativeToProject(node.path, projectDir);
      if (relative) {
        out.push({ path: node.path, relative, isDir: node.is_dir });
      }
      if (node.children?.length) walk(node.children);
    }
  };
  walk(nodes);
  return out;
}

export function filterMentionCandidates(
  candidates: MentionCandidate[],
  query: string,
  limit = 12,
): MentionCandidate[] {
  const needle = query.replace(/\\/g, "/").toLowerCase();
  const ranked = candidates
    .map((candidate) => {
      const relative = candidate.relative.toLowerCase();
      const name = relative.split("/").pop() ?? relative;
      let score = -1;
      if (!needle) score = candidate.isDir ? 1 : 2;
      else if (name.startsWith(needle)) score = 0;
      else if (relative.startsWith(needle)) score = 1;
      else if (relative.includes(needle)) score = 2;
      return { candidate, score };
    })
    .filter((entry) => entry.score >= 0)
    .sort(
      (left, right) =>
        left.score - right.score ||
        left.candidate.relative.localeCompare(right.candidate.relative),
    );
  return ranked.slice(0, limit).map((entry) => entry.candidate);
}

/** Message token for a project path, matching PiDeck / omp GUI `@` refs. */
export function formatMentionInsert(relative: string, isDir: boolean): string {
  const path = isDir && !relative.endsWith("/") ? `${relative}/` : relative;
  if (/[\s"@]/.test(path)) {
    return `@"${path.replace(/"/g, '\\"')}"`;
  }
  return `@${path}`;
}

export function applyFileMention(
  text: string,
  mention: FileMention,
  insert: string,
  options?: { trailingSpace?: boolean },
): { text: string; caret: number } {
  const suffix = options?.trailingSpace === false ? "" : " ";
  const next = `${text.slice(0, mention.start)}${insert}${suffix}${text.slice(mention.end)}`;
  return { text: next, caret: mention.start + insert.length + suffix.length };
}

/** Append a file mention to an existing draft, keeping a space before it. */
export function appendMention(
  text: string,
  insert: string,
  isDir: boolean,
): string {
  const separator = text && !/\s$/.test(text) ? " " : "";
  const suffix = isDir ? "" : " ";
  return `${text}${separator}${insert}${suffix}`;
}
