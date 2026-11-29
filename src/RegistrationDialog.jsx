import { useEffect, useRef, useState } from "react";

import { skillInstallArgs } from "../lib/skill-install.mjs";

const agents = {
  codex: "Codex",
  "claude-code": "Claude Code",
  antigravity: "Antigravity",
};
const scopes = { user: "ユーザー全体", project: "リポジトリ単位" };

function Choice({ label, options, value, change }) {
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="view-switch">
        {Object.entries(options).map(([id, name]) => (
          <button
            key={id}
            type="button"
            aria-pressed={value === id}
            onClick={() => change(id)}
          >
            {name}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function Command({ command, primary = false }) {
  const [feedback, setFeedback] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setFeedback("コピーしました");
    } catch {
      setFeedback("コマンドを選択してコピーしてください");
    }
  }
  return (
    <div className="registration-command">
      <code>{command}</code>
      <button
        type="button"
        className={primary ? "primary" : undefined}
        onClick={copy}
      >
        コピー
      </button>
      <small role="status">{feedback}</small>
    </div>
  );
}

export function RegistrationDialog({ close }) {
  const ref = useRef(null);
  const [agent, setAgent] = useState(() => {
    try {
      const saved = localStorage.getItem("gh-atlas-registration-agent");
      if (Object.hasOwn(agents, saved)) return saved;
    } catch {
      /* Storage is optional. */
    }
    return "codex";
  });
  const [scope, setScope] = useState("user");
  useEffect(() => {
    ref.current.showModal();
  }, []);
  const args = `--agent ${agent} --scope ${scope}`;
  return (
    <dialog
      ref={ref}
      className="keyboard-dialog registration-dialog"
      aria-labelledby="registration-title"
      onClose={close}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="dialog-heading">
        <h2 id="registration-title">gh-atlas Skill・Hook の登録・解除</h2>
        <button onClick={() => ref.current.close()}>
          閉じる <kbd>Esc</kbd>
        </button>
      </div>
      <p>
        起票スキルで計画を親子Issueに分け、必須の依存と理由をマップに反映できます。着手Hookは、着手文面を送ったOpen
        Issueに「着手済み」を付けます。
      </p>
      <Choice
        label="エージェント"
        options={agents}
        value={agent}
        change={(id) => {
          setAgent(id);
          try {
            localStorage.setItem("gh-atlas-registration-agent", id);
          } catch {
            /* Storage is optional. */
          }
        }}
      />
      <Choice
        label="登録範囲"
        options={scopes}
        value={scope}
        change={setScope}
      />
      <h3>Skill と Hook をまとめて登録</h3>
      <p>
        {scope === "user"
          ? "この端末のすべてのリポジトリで使えます。"
          : "登録したいリポジトリの作業ディレクトリで実行してください。"}
      </p>
      <Command primary key={args} command={`gh atlas setup ${args}`} />
      <details>
        <summary>初回の準備・更新・個別に登録する方法</summary>
        <p>
          Node.js 22.13以降と gh skill install に対応するGitHub CLIを用意し、gh
          auth login
          で接続します。拡張を初めて使う場合はこちらを実行してください。
        </p>
        <Command command="gh extension install kazuhideoki/gh-atlas" />
        <p>導入済みでコマンドが使えない場合</p>
        <Command command="gh extension upgrade gh-atlas" />
        <p>起票スキルのみ</p>
        <Command
          key={"skill" + args}
          command={`gh ${skillInstallArgs(agent, scope).join(" ")}`}
        />
        <p>着手Hookのみ</p>
        <Command
          key={"hook" + args}
          command={`gh atlas hook install ${args}`}
        />
      </details>
      <p>
        {agent === "codex" &&
          "Codexの /hooks でHookを確認し、信頼してください。"}
        登録後は新しい会話で「この計画を親子Issueに分けて。まずは案だけ」と頼めます。
      </p>
      <details>
        <summary>Skill・Hook の登録を解除する方法</summary>
        <p>
          登録時と同じエージェントと範囲を選んでください。
          {scope === "project" &&
            "対象リポジトリの作業ディレクトリで実行してください。"}
          {scope === "project" &&
            agent !== "claude-code" &&
            "Codex と Antigravity で共有する Skill は、両方から解除されます。"}
        </p>
        <p>Skill と Hook をまとめて解除</p>
        <Command
          key={"uninstall" + args}
          command={`gh atlas uninstall ${args}`}
        />
        <p>起票スキルのみ</p>
        <Command
          key={"uninstall-skill" + args}
          command={`gh atlas skill uninstall ${args}`}
        />
        <p>着手Hookのみ</p>
        <Command
          key={"uninstall-hook" + args}
          command={`gh atlas hook uninstall ${args}`}
        />
      </details>
    </dialog>
  );
}
