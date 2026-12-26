import type { PiSetup } from "../../lib/types";

function blankSetup(): PiSetup {
  return {
    name: "新配置",
    agentDir: "",
    executable: "",
    args: [],
    env: [],
    projects: [],
  };
}

function linesOf(text: string): string[] {
  return text.split("\n");
}

function formatEnv(env: PiSetup["env"]): string {
  return env
    .map((pair) => (pair.key ? `${pair.key}=${pair.value}` : pair.value))
    .join("\n");
}

function parseEnv(text: string): PiSetup["env"] {
  return text.split("\n").map((line) => {
    const at = line.indexOf("=");
    if (at <= 0) return { key: "", value: line };
    return { key: line.slice(0, at).trim(), value: line.slice(at + 1) };
  });
}

/** Named pi installations. Each one is used by the projects listed on it. */
export function PiSetupsEditor({
  setups,
  onChange,
}: {
  setups: PiSetup[];
  onChange: (setups: PiSetup[]) => void;
}) {
  const update = (index: number, patch: Partial<PiSetup>) => {
    onChange(
      setups.map((setup, i) => (i === index ? { ...setup, ...patch } : setup)),
    );
  };
  return (
    <section className="setup-section" aria-label="Pi 配置">
      {setups.map((setup, index) => (
        <div className="setup-card" key={index}>
          <label className="setting-row">
            <span className="setting-label">名称</span>
            <input
              className="input"
              value={setup.name}
              onChange={(event) => update(index, { name: event.target.value })}
            />
          </label>
          <label className="setting-row">
            <span className="setting-label">agent 目录</span>
            <input
              className="input"
              placeholder="例如 D:\pi-agents\lab"
              value={setup.agentDir}
              onChange={(event) =>
                update(index, { agentDir: event.target.value })
              }
            />
          </label>
          <label className="setting-row">
            <span className="setting-label">可执行文件</span>
            <input
              className="input"
              placeholder="留空则自动寻找 pi"
              value={setup.executable}
              onChange={(event) =>
                update(index, { executable: event.target.value })
              }
            />
          </label>
          <label className="setting-row setup-block">
            <span className="setting-label">项目目录</span>
            <textarea
              className="input setup-text"
              rows={3}
              placeholder="每行一个项目路径"
              value={setup.projects.join("\n")}
              onChange={(event) =>
                update(index, { projects: linesOf(event.target.value) })
              }
            />
          </label>
          <label className="setting-row setup-block">
            <span className="setting-label">环境变量</span>
            <textarea
              className="input setup-text"
              rows={3}
              placeholder={"每行 KEY=VALUE"}
              value={formatEnv(setup.env)}
              onChange={(event) =>
                update(index, { env: parseEnv(event.target.value) })
              }
            />
          </label>
          <label className="setting-row setup-block">
            <span className="setting-label">额外参数</span>
            <textarea
              className="input setup-text"
              rows={2}
              placeholder="每行一个参数，不经过 shell"
              value={setup.args.join("\n")}
              onChange={(event) =>
                update(index, { args: linesOf(event.target.value) })
              }
            />
          </label>
          <div className="setting-row">
            <span className="setting-label" />
            <button
              type="button"
              className="btn"
              onClick={() => onChange(setups.filter((_, i) => i !== index))}
            >
              删除这个配置
            </button>
          </div>
        </div>
      ))}
      <div className="setting-row">
        <span className="setting-label">Pi 配置</span>
        <button
          type="button"
          className="btn"
          onClick={() => onChange([...setups, blankSetup()])}
        >
          添加配置
        </button>
      </div>
    </section>
  );
}
