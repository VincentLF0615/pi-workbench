import { useId, useRef } from "react";
import { useDialogFocus } from "../../lib/useDialogFocus";

/** Fork dialog: pick which user message to branch from. */
export function ForkDialog({
  open,
  messages,
  onPick,
  onClose,
}: {
  open: boolean;
  messages: { entryId: string; text: string }[] | null;
  onPick: (entryId: string) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const { requestClose, onKeyDown } = useDialogFocus({
    open,
    onClose,
    dialogRef,
  });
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
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className="modal-title" id={titleId}>
          从哪条消息分叉？
        </div>
        <div className="modal-body">
          {messages === null && <div className="muted">正在读取…</div>}
          {messages?.length === 0 && (
            <div className="muted">这个会话还没有可分叉的消息</div>
          )}
          {messages?.map((message) => (
            <button
              key={message.entryId}
              type="button"
              className="fork-item"
              onClick={() => {
                onPick(message.entryId);
                requestClose();
              }}
            >
              {message.text.length > 120
                ? `${message.text.slice(0, 120)}…`
                : message.text}
            </button>
          ))}
        </div>
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={requestClose}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}
