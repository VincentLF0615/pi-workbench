import { useState } from "react";
import type { SessionEntry } from "../../lib/types";

/** A node of the session tree, with a tolerant shape for pi's optional fields. */
type TreeChild = {
  entry: SessionEntry;
  children?: TreeChild[];
  label?: string;
  labelTimestamp?: string;
};

/** Read-only session tree for branch navigation. */
export function SessionTreePanel({
  tree,
  onFork,
  onClose,
}: {
  tree: TreeChild[] | null;
  onFork: (entryId: string) => void;
  onClose: () => void;
}) {
  if (!tree) return null;

  const total = countNodes(tree);
  return (
    <div className="tree-panel">
      <div className="tree-head">
        <span>会话树 · {total} 个节点</span>
        <button type="button" className="btn ghost" onClick={onClose}>
          关闭
        </button>
      </div>
      <div className="tree-body">
        {tree.map((node, index) => (
          <TreeNode key={node.entry.id || index} node={node} onFork={onFork} />
        ))}
      </div>
    </div>
  );
}

function countNodes(nodes: TreeChild[]): number {
  return nodes.reduce(
    (total, node) => total + 1 + countNodes(node.children ?? []),
    0,
  );
}

function TreeNode({
  node,
  onFork,
}: {
  node: TreeChild;
  onFork: (entryId: string) => void;
}) {
  const [open, setOpen] = useState(true);
  const entry = node.entry;
  const label = node.label ?? entryLabel(entry);
  const children = node.children ?? [];

  return (
    <div className="tree-node">
      <div className="tree-row">
        {children.length > 0 ? (
          <button
            type="button"
            className="tree-caret"
            onClick={() => setOpen(!open)}
          >
            {open ? "▾" : "▸"}
          </button>
        ) : (
          <span className="tree-caret empty" />
        )}
        <span className={`tree-type type-${entry.type}`}>{entry.type}</span>
        <span className="tree-label" title={label}>
          {label}
        </span>
        {entry.type === "message" && (
          <button
            type="button"
            className="tree-fork"
            onClick={() => onFork(entry.id)}
            title="从这里分叉"
          >
            分叉
          </button>
        )}
      </div>
      {open && children.length > 0 && (
        <div className="tree-children">
          {children.map((child, index) => (
            <TreeNode
              key={child.entry.id || index}
              node={child}
              onFork={onFork}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function entryLabel(entry: {
  type: string;
  timestamp: string;
  [key: string]: unknown;
}): string {
  if (entry.type === "message") {
    const message = entry.message as
      { role?: string; content?: unknown } | undefined;
    const role = message?.role ?? "?";
    const text =
      typeof message?.content === "string"
        ? message.content
        : Array.isArray(message?.content)
          ? (message.content as { text?: string }[])
              .map((block) => block.text ?? "")
              .filter(Boolean)
              .join(" ")
          : "";
    const preview = text.trim().slice(0, 60);
    return preview ? `${role}: ${preview}` : role;
  }
  if (entry.type === "compaction") return "压缩";
  if (entry.type === "model_change") {
    return `模型 → ${String(entry.modelId ?? "?")}`;
  }
  if (entry.type === "thinking_level_change") {
    return `思考 → ${String(entry.thinkingLevel ?? "?")}`;
  }
  const time = new Date(entry.timestamp);
  return Number.isFinite(time.getTime())
    ? time.toLocaleTimeString()
    : entry.type;
}
