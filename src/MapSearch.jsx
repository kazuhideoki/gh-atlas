import React, {
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { SearchIcon } from "@primer/octicons-react";
import { jumpCandidates } from "../lib/keyboard.mjs";

export default function MapSearch({ ref, snapshot, onJump, focusMap }) {
  const input = useRef(null);
  const mobileTrigger = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const candidates = useMemo(
    () =>
      open
        ? jumpCandidates(snapshot?.issues || [], snapshot?.prs || [], query)
        : [],
    [open, snapshot, query],
  );
  const active = Math.min(index, candidates.length - 1);
  const activeId = active >= 0 ? `map-search-result-${active}` : undefined;

  function showSearch() {
    // タップの処理中に入力欄を表示してフォーカスし、モバイルのキーボードを開く。
    flushSync(() => setOpen(true));
    input.current?.focus();
  }
  useImperativeHandle(ref, () => ({ open: showSearch }));
  useEffect(() => {
    if (open && activeId)
      document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [open, activeId]);

  function close() {
    setOpen(false);
    setQuery("");
    setIndex(0);
  }
  function choose(id) {
    close();
    focusMap();
    onJump(id);
  }
  function onKeyDown(event) {
    if (
      event.isComposing ||
      event.keyCode === 229 ||
      event.nativeEvent.isComposing
    )
      return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
      return;
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
      if (mobileTrigger.current?.offsetWidth) mobileTrigger.current.focus();
      else focusMap();
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (!candidates.length) return;
      event.preventDefault();
      const next = active + (event.key === "ArrowDown" ? 1 : -1);
      setIndex(Math.min(candidates.length - 1, Math.max(0, next)));
    } else if (event.key === "Enter" && open && candidates[active]) {
      event.preventDefault();
      choose(candidates[active].issue.id);
    }
  }

  return (
    <div
      className={`map-search${open ? " is-open" : ""}`}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
    >
      <button
        ref={mobileTrigger}
        type="button"
        className="icon map-search-trigger"
        aria-label="Issue・PRを検索"
        aria-controls="map-search-field"
        aria-expanded={open}
        onClick={() => {
          if (open) close();
          else showSearch();
        }}
      >
        <SearchIcon size={18} />
      </button>
      <div className="map-search-field" id="map-search-field">
        <div className="map-search-input">
          <SearchIcon size={16} aria-hidden="true" />
          <input
            ref={input}
            role="combobox"
            aria-label="Issue・PRを検索"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls="map-search-results"
            aria-activedescendant={open ? activeId : undefined}
            autoComplete="off"
            placeholder="Issue・PRを検索"
            value={query}
            onFocus={() => setOpen(true)}
            onChange={(event) => {
              setQuery(event.target.value);
              setIndex(0);
            }}
            onKeyDown={onKeyDown}
          />
          <kbd aria-hidden="true">/</kbd>
        </div>
        <div className="map-search-popup" hidden={!open}>
          <div
            id="map-search-results"
            className="jump-results"
            role="listbox"
            aria-label="検索結果"
          >
            {candidates.map(({ issue, prs }, position) => (
              <div
                key={issue.id}
                id={`map-search-result-${position}`}
                role="option"
                aria-selected={position === active}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(issue.id)}
              >
                #{issue.number} {issue.title}
                {prs.map((pr) => (
                  <small key={pr.id}>
                    関連PR #{pr.number} {pr.title}
                  </small>
                ))}
              </div>
            ))}
          </div>
          {!candidates.length && (
            <p role="status">一致する課題がありません。</p>
          )}
        </div>
      </div>
    </div>
  );
}
