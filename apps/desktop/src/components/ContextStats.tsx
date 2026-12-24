import type { SessionStats } from "../lib/types";

/** Breakdown of the numbers `get_session_stats` actually reports. */
export function ContextStats({
  stats,
  onClose,
}: {
  stats: SessionStats;
  onClose: () => void;
}) {
  const usage = stats.contextUsage;
  const rows: [string, string][] = [
    [
      "上下文",
      usage?.tokens != null
        ? `${usage.tokens} / ${usage.contextWindow}${
            usage.percent != null ? `（${usage.percent}%）` : ""
          }`
        : "未知",
    ],
    ["输入", String(stats.tokens?.input ?? 0)],
    ["输出", String(stats.tokens?.output ?? 0)],
    ["缓存读取", String(stats.tokens?.cacheRead ?? 0)],
    ["缓存写入", String(stats.tokens?.cacheWrite ?? 0)],
    [
      "累计 token",
      String(stats.tokens?.total ?? stats.tokens?.totalTokens ?? 0),
    ],
    ["用户消息", String(stats.userMessages ?? 0)],
    ["助手消息", String(stats.assistantMessages ?? 0)],
    ["工具调用", String(stats.toolCalls ?? 0)],
    ["费用", `$${(stats.cost ?? 0).toFixed(4)}`],
  ];

  return (
    <div className="context-stats" role="dialog" aria-label="用量拆解">
      <div className="context-stats-head">
        <strong>用量</strong>
        <button
          type="button"
          className="btn ghost context-stats-close"
          aria-label="关闭用量"
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <dl>
        {rows.map(([label, value]) => (
          <div key={label} className="context-stats-row">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
