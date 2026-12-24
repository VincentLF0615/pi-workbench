import { Transcript } from "./Transcript";
import { Composer, ExtensionDialogs } from "./Composer";
import { ModelPicker } from "./ModelPicker";
import { ExtensionWidgets } from "./Dock";
import type { SessionRuntime } from "../lib/store";
import type { Draft, ImageContent } from "../lib/types";

/** One session's transcript, dialogs and composer, used alone or in a split. */
export function SessionColumn({
  runtime,
  focused,
  expandTools,
  treeOpen,
  focusEntryId,
  onFocus,
  onNavigate,
  onFork,
  onOpenCommands,
  onDraftChange,
  onSend,
  onSteer,
  onFollowUp,
  onAbort,
  onAnswer,
  onConfigureModel,
  contextControls,
  treePanel,
}: {
  runtime: SessionRuntime;
  focused: boolean;
  expandTools: boolean;
  treeOpen: boolean;
  focusEntryId?: string | null;
  onFocus: () => void;
  onNavigate: (entryId: string, editorText: string | null) => void;
  onFork: (entryId: string) => void;
  onOpenCommands: () => void;
  onDraftChange: (draft: Draft) => void;
  onSend: (text: string, images: ImageContent[]) => Promise<void>;
  onSteer: (text: string, images: ImageContent[]) => Promise<void>;
  onFollowUp: (text: string, images: ImageContent[]) => Promise<void>;
  onAbort: () => void;
  onAnswer: (
    requestId: string,
    reply: { kind: "value" | "confirmed" | "cancelled"; value?: string },
  ) => void | Promise<void>;
  onConfigureModel: (
    provider: string,
    modelId: string,
    thinkingLevel: string,
  ) => Promise<void>;
  contextControls?: React.ReactNode;
  treePanel?: React.ReactNode;
}) {
  return (
    <div
      className={`body-main session-column ${focused ? "focused" : ""}`}
      onMouseDown={onFocus}
    >
      <Transcript
        key={runtime.info.id}
        sessionId={runtime.info.id}
        items={runtime.transcript}
        busy={runtime.busy}
        opening={runtime.opening}
        expandTools={expandTools}
        focusEntryId={focused ? focusEntryId : null}
        onNavigate={onNavigate}
        onFork={onFork}
      />
      {focused && treeOpen && treePanel}
      <ExtensionDialogs requests={runtime.uiRequests} onAnswer={onAnswer} />
      <ExtensionWidgets widgets={runtime.extensionWidgets} />
      <Composer
        key={runtime.info.id}
        sessionId={runtime.info.id}
        projectDir={runtime.info.projectDir}
        busy={runtime.busy}
        disabled={runtime.info.closed || !runtime.state}
        model={runtime.state?.model}
        draft={runtime.draft}
        queues={runtime.queues}
        pendingMessageCount={runtime.state?.pendingMessageCount}
        stopping={runtime.stopping}
        onOpenCommands={focused ? onOpenCommands : undefined}
        onDraftChange={onDraftChange}
        onSend={onSend}
        onSteer={onSteer}
        onFollowUp={onFollowUp}
        onAbort={onAbort}
        footer={
          <div className="composer-model-row">
            <ModelPicker
              sessionId={runtime.info.id}
              busy={runtime.busy}
              disabled={runtime.info.closed || !runtime.state}
              model={runtime.state?.model}
              thinkingLevel={runtime.state?.thinkingLevel}
              onApply={onConfigureModel}
            />
            {focused && contextControls}
          </div>
        }
      />
    </div>
  );
}
