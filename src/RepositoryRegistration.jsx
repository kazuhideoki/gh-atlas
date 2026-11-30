import { useEffect, useId, useRef, useState } from "react";
import { atlasRequest } from "./atlas-api.js";

const endpoint = "/api/repos/candidates";
const installationSettings = "https://github.com/settings/installations";
const dateFormat = new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium" });
const filterOptions = [
  ["private", "公開範囲", "Private", "Public"],
  ["archived", "アーカイブ", "アーカイブ済み", "未アーカイブ"],
  ["fork", "フォーク", "フォーク", "フォーク以外"],
];

export function RepositoryRegistration({ add, close }) {
  const dialog = useRef(null);
  const title = useId();
  const [listing, setListing] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [refreshes, setRefreshes] = useState(0);
  const [owner, setOwner] = useState("");
  const [name, setName] = useState("");
  const [filters, setFilters] = useState({});
  const [since, setSince] = useState("");
  const [manual, setManual] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState(null);

  useEffect(() => {
    dialog.current.showModal();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await atlasRequest(endpoint, {
          method: refreshes ? "POST" : "GET",
          signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok)
          throw Error(data.error || "候補を取得できませんでした");
        if (!controller.signal.aborted) setListing(data);
      } catch (error) {
        if (!controller.signal.aborted) setLoadError(error.message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [refreshes]);

  async function register(repo) {
    setAdding(true);
    setAddError(null);
    try {
      await add(repo);
    } catch (error) {
      setAddError(error);
    } finally {
      setAdding(false);
    }
  }

  const ownerQuery = owner.trim().toLowerCase();
  const nameQuery = name.trim().toLowerCase();
  const cutoff = since ? Date.parse(since + "T00:00:00") : null;
  const visible = (listing?.candidates ?? [])
    .filter((candidate) => {
      const [owner, name] = candidate.repo.toLowerCase().split("/");
      return (
        owner.includes(ownerQuery) &&
        name.includes(nameQuery) &&
        filterOptions.every(
          ([key]) => !filters[key] || String(candidate[key]) === filters[key],
        ) &&
        (cutoff === null || Date.parse(candidate.updatedAt) >= cutoff)
      );
    })
    .sort(
      (a, b) =>
        (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0) ||
        a.repo.localeCompare(b.repo),
    );

  return (
    <dialog
      ref={dialog}
      className="keyboard-dialog repository-registration"
      aria-labelledby={title}
      onClose={close}
      onCancel={(event) => {
        if (adding) event.preventDefault();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="dialog-heading">
        <h2 id={title}>リポジトリを登録</h2>
        <button
          type="button"
          disabled={adding}
          onClick={() => dialog.current.close()}
        >
          閉じる <kbd>Esc</kbd>
        </button>
      </div>
      <fieldset className="repository-filters">
        <legend>候補の絞り込み</legend>
        <label>
          オーナー
          <input
            autoFocus
            type="search"
            value={owner}
            onChange={(event) => setOwner(event.target.value)}
          />
        </label>
        <label>
          リポジトリ名
          <input
            type="search"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {filterOptions.map(([key, label, yes, no]) => (
          <label key={key}>
            {label}
            <select
              value={filters[key] ?? ""}
              onChange={(event) =>
                setFilters({ ...filters, [key]: event.target.value })
              }
            >
              <option value="">すべて</option>
              <option value="true">{yes}</option>
              <option value="false">{no}</option>
            </select>
          </label>
        ))}
        <label>
          更新日（指定日以降）
          <input
            type="date"
            value={since}
            onChange={(event) => setSince(event.target.value)}
          />
        </label>
      </fieldset>
      <div className="repository-list-heading">
        <span role="status">
          {loading
            ? "候補を取得しています…"
            : listing && `${visible.length} / ${listing.candidates.length} 件`}
        </span>
        <button
          type="button"
          disabled={loading || adding}
          onClick={() => {
            setLoading(true);
            setLoadError("");
            setRefreshes((count) => count + 1);
          }}
        >
          候補を再取得
        </button>
      </div>
      {loadError && <p role="alert">{loadError}</p>}
      {addError && (
        <p role="alert">
          {addError.message}{" "}
          {addError.installationUrl && (
            <a href={addError.installationUrl} target="_blank" rel="noreferrer">
              GitHub App をインストール
            </a>
          )}
        </p>
      )}
      {listing &&
        (visible.length ? (
          <ul className="repository-candidates">
            {visible.map((candidate) => (
              <li key={candidate.repo}>
                <div>
                  <strong>{candidate.repo}</strong>
                  <small>
                    {candidate.private ? "Private" : "Public"}
                    {candidate.archived && " · アーカイブ済み"}
                    {candidate.fork && " · フォーク"}
                    {Number.isFinite(Date.parse(candidate.updatedAt)) && (
                      <>
                        {" "}
                        · 更新{" "}
                        <time dateTime={candidate.updatedAt}>
                          {dateFormat.format(new Date(candidate.updatedAt))}
                        </time>
                      </>
                    )}
                  </small>
                </div>
                {candidate.registeredAs ? (
                  <span className="repository-registered">
                    登録済み
                    {candidate.registeredAs.toLowerCase() !==
                      candidate.repo.toLowerCase() &&
                      `（${candidate.registeredAs}）`}
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={adding}
                    aria-label={`${candidate.repo} を登録`}
                    onClick={() => register(candidate.repo)}
                  >
                    登録
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>
            {listing.candidates.length
              ? "条件に一致する候補がありません。"
              : "アクセスできるリポジトリの候補がありません。"}
          </p>
        ))}
      <form
        className="repository-manual"
        onSubmit={(event) => {
          event.preventDefault();
          if (!adding) void register(manual.trim());
        }}
      >
        <label>
          リポジトリを手入力
          <input
            value={manual}
            placeholder="owner/repo"
            required
            onChange={(event) => setManual(event.target.value)}
          />
        </label>
        <button disabled={adding || !manual.trim()} type="submit">
          登録
        </button>
      </form>
      <p>
        候補に見つからない場合は、
        <a
          href={listing?.installationUrl ?? installationSettings}
          target="_blank"
          rel="noreferrer"
        >
          GitHub App のインストール設定
        </a>
        を確認できます。
      </p>
    </dialog>
  );
}
