import { useEffect, useId, useRef, useState } from "react";
import { useDialogFocus } from "../../lib/useDialogFocus";

/** Confirmation dialog for destructive session operations. */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  pendingLabel = "处理中…",
  danger = false,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  pendingLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const messageId = useId();
  const { requestClose, onKeyDown } = useDialogFocus({
    open,
    onClose,
    dialogRef,
    initialFocusRef: danger ? cancelRef : confirmRef,
    pending,
  });

  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  if (!open) return null;
  const confirm = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setPending(false);
    }
  };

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
        role={danger ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className="modal-title" id={titleId}>
          {title}
        </div>
        <div className="modal-body">
          <p className="confirm-message" id={messageId}>
            {message}
          </p>
          {error && (
            <div className="row-error" role="alert">
              {error}
            </div>
          )}
        </div>
        <div className="modal-actions">
          <button
            ref={cancelRef}
            type="button"
            className="btn ghost"
            onClick={requestClose}
            disabled={pending}
          >
            取消
          </button>
          <button
            ref={confirmRef}
            type="button"
            className={`btn ${danger ? "danger" : "primary"}`}
            onClick={() => void confirm()}
            disabled={pending}
          >
            {pending ? pendingLabel : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
