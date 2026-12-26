import { useEffect, useId, useRef, useState } from "react";
import { useDialogFocus } from "../../lib/useDialogFocus";
import type { SearchHit } from "../../lib/types";

/** Search user and assistant text across session files. */
export function SearchDialog({
  open,
  onClose,
  onSearch,
  onOpenHit,
}: {
  open: boolean;
  onClose: () => void;
  onSearch: (request: {
    query: string;
    caseSensitive: boolean;
    wholeWord: boolean;
    regex: boolean;
  }) => Promise<SearchHit[]>;
  onOpenHit: (hit: SearchHit) => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const { requestClose, onKeyDown } = useDialogFocus({
    open,
    onClose,
    dialogRef,
  });
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const requestId = useRef(0);

  useEffect(() => {
    if (!open) return;
    const text = query.trim();
    if (!text) {
      setHits([]);
      setError(null);
      setSearching(false);
      return;
    }
    const id = ++requestId.current;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void onSearch({ query: text, caseSensitive, wholeWord, regex })
        .then((next) => {
          if (id !== requestId.current) return;
          setHits(next);
          setError(null);
        })
        .catch((cause) => {
          if (id !== requestId.current) return;
          setHits([]);
          setError(String(cause));
        })
        .finally(() => {
          if (id === requestId.current) setSearching(false);
        });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [open, query, caseSensitive, wholeWord, regex, onSearch]);

  if (!open) return null;
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div
        ref={dialogRef}
        className="modal wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className="modal-title" id={titleId}>
          搜索会话
        </div>
        <div className="modal-body">
          <input
            className="input"
            autoFocus
            placeholder="搜索你的消息和 pi 的回答"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="search-options">
            <label>
              <input
                type="checkbox"
                checked={caseSensitive}
                onChange={(event) => setCaseSensitive(event.target.checked)}
              />
              区分大小写
            </label>
            <label>
              <input
                type="checkbox"
                checked={wholeWord}
                onChange={(event) => setWholeWord(event.target.checked)}
              />
              全词
            </label>
            <label>
              <input
                type="checkbox"
                checked={regex}
                onChange={(event) => setRegex(event.target.checked)}
              />
              正则
            </label>
          </div>
          {(searching || hits.length > 0) && (
            <p className="setting-note search-status">
              {searching ? "搜索中…" : `${hits.length} 条结果`}
            </p>
          )}
          {error && (
            <p className="setting-note" role="alert">
              {error}
            </p>
          )}
          {!searching && !error && query.trim() && hits.length === 0 && (
            <div className="dock-empty" role="status">
              没有找到匹配的会话
            </div>
          )}
          <div className="search-hits">
            {hits.map((hit) => (
              <button
                key={`${hit.sessionPath}:${hit.entryId}`}
                type="button"
                className="fork-item search-hit"
                onClick={() => onOpenHit(hit)}
              >
                <span className="search-hit-title">
                  {hit.role === "user" ? "你" : "pi"} · {hit.title || "会话"}
                </span>
                <span className="search-hit-excerpt">{hit.excerpt}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={requestClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
