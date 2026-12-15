/**
 * Loaded only by Pi Workbench via `pi --mode rpc --extension`.
 * Pi 1.10 has no RPC command that moves the session leaf, but extensions can
 * call navigateTree. The handler is awaited before the prompt is reported
 * as handled, so the workbench reloads the transcript afterwards.
 */
export default function (pi: {
  registerCommand: (
    name: string,
    command: {
      description: string;
      handler: (
        args: string,
        ctx: {
          waitForIdle?: () => Promise<void>;
          navigateTree: (
            targetId: string,
            options?: { summarize?: boolean },
          ) => Promise<unknown>;
        },
      ) => Promise<void>;
    },
  ) => void;
}) {
  pi.registerCommand("pi-workbench-navigate", {
    description: "Move the current session to an earlier entry (Pi Workbench)",
    handler: async (args, ctx) => {
      const [targetId, mode] = args.trim().split(/\s+/);
      if (!targetId) return;
      await ctx.waitForIdle?.();
      await ctx.navigateTree(targetId, { summarize: mode === "summarize" });
    },
  });
}
