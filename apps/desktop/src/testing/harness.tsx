import { useState } from "react";
import { render, screen } from "@testing-library/react";
import type { Draft, PiQueues } from "../lib/types";
import App from "../App";
import { Composer } from "../components/Composer";
import { base, mocks, settings } from "./setup";

export * from "./setup";

export async function renderBusyApp() {
  const snapshot = {
    ...base,
    state: { ...base.state, isStreaming: true, pendingMessageCount: 0 },
  };
  mocks.api.openSession.mockResolvedValue(snapshot);
  mocks.api.getState.mockResolvedValue(snapshot.state);
  mocks.api.getSettings.mockResolvedValue({
    ...settings,
    lastProject: "C:/project",
  });
  render(<App />);
  await screen.findByRole("button", { name: "追加指令" });
}

type Submit = (text: string, images: Draft["images"]) => Promise<void>;

export function ComposerHarness({
  send,
  vision = true,
  busy = false,
  steer = send,
  followUp = send,
  queues = null,
  pendingMessageCount = 0,
  stopping = false,
  onAbort = () => {},
  projectDir = null,
}: {
  send: Submit;
  vision?: boolean;
  busy?: boolean;
  steer?: Submit;
  followUp?: Submit;
  queues?: PiQueues | null;
  pendingMessageCount?: number;
  stopping?: boolean;
  onAbort?: () => void;
  projectDir?: string | null;
}) {
  const [draft, setDraft] = useState<Draft>({ text: "", images: [] });
  return (
    <Composer
      sessionId="s1"
      projectDir={projectDir}
      busy={busy}
      draft={draft}
      queues={queues}
      pendingMessageCount={pendingMessageCount}
      stopping={stopping}
      onDraftChange={setDraft}
      onSend={send}
      onSteer={steer}
      onFollowUp={followUp}
      onAbort={onAbort}
      model={{
        id: "mock",
        provider: "offline",
        input: vision ? ["text", "image"] : ["text"],
      }}
    />
  );
}
