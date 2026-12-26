import type { PiConfigKind } from "../../lib/types";

/** pi's configuration files the settings page shows, and what each holds. */
export const PI_CONFIG_FILES: {
  kind: PiConfigKind;
  name: string;
  description: string;
}[] = [
  {
    kind: "models",
    name: "models.json",
    description: "服务商、接口地址与模型",
  },
  {
    kind: "auth",
    name: "auth.json",
    description: "各服务商的凭据（密钥已脱敏）",
  },
  {
    kind: "settings",
    name: "settings.json",
    description: "默认模型、主题等全局设置",
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The lines a config card lists for a parsed file; secrets are masked
 *  before they reach here (backend `mask_secrets`). */
export function summarizePiConfig(
  kind: PiConfigKind,
  value: unknown,
  limit = 8,
): string[] {
  if (!isRecord(value)) return [];
  let lines: string[];
  if (kind === "models" && isRecord(value.providers)) {
    lines = Object.entries(value.providers).map(([name, provider]) => {
      const models =
        isRecord(provider) && Array.isArray(provider.models)
          ? provider.models.length
          : 0;
      return models ? `${name} · ${models} 个模型` : name;
    });
  } else if (kind === "auth") {
    const names = Object.keys(value);
    lines = names.length ? [`已配置凭据：${names.join("、")}`] : [];
  } else if (kind === "settings") {
    // pi writes settings.json flat: one scalar per key.
    lines = Object.entries(value)
      .filter(([, item]) => item === null || typeof item !== "object")
      .map(([key, item]) => `${key} = ${JSON.stringify(item)}`);
  } else {
    lines = Object.keys(value);
  }
  return lines.length > limit
    ? [...lines.slice(0, limit), `…还有 ${lines.length - limit} 项`]
    : lines;
}
