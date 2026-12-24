import { useEffect, useId, useRef, useState } from "react";
import { useDialogFocus } from "../../lib/useDialogFocus";

/** Rename a session without falling back to a native prompt. */
export function RenameDialog({
  open,
  current,
  onSubmit,
  onClose,
}: {
  open: boolean;
  current: string;
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(current);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const { requestClose, onKeyDown } = useDialogFocus({
    open,
    onClose,
    dialogRef,
    initialFocusRef: inputRef,
    pending,
  });

  useEffect(() => {
    if (open) {
      setValue(current);
      setError(null);
    }
  }, [open, current]);

  if (!open) return null;
  const submit = async () => {
    if (pending || !value.trim()) return;
    setPending(true);
    setError(null);
    try {
      await onSubmit(value.trim());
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
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className="modal-title" id={titleId}>
          重命名会话
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="modal-body">
            <input
              ref={inputRef}
              className="input"
              aria-label="会话名称"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              disabled={pending}
              autoFocus
            />
            {error && (
              <div className="row-error" role="alert">
                {error}
              </div>
            )}
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className="btn ghost"
              onClick={requestClose}
              disabled={pending}
            >
              取消
            </button>
            <button
              type="submit"
              className="btn primary"
              disabled={pending || !value.trim()}
            >
              {pending ? "保存中…" : "保存名称"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
