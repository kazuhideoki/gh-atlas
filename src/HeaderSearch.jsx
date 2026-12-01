import { useId, useImperativeHandle, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { SearchIcon, XIcon } from "@primer/octicons-react";

export default function HeaderSearch({
  ref,
  inputRef,
  label,
  hasQuery,
  onDismiss,
  children,
}) {
  const id = useId();
  const trigger = useRef(null);
  const [expanded, setExpanded] = useState(false);

  function open() {
    // タップの処理中に入力欄を表示し、iOSでキーボードを開く。
    if (trigger.current?.offsetWidth && !expanded) {
      flushSync(() => setExpanded(true));
    }
    inputRef.current?.focus({ preventScroll: true });
  }

  function close(restoreFocus = false) {
    setExpanded(false);
    onDismiss?.();
    if (restoreFocus && trigger.current?.offsetWidth) {
      trigger.current.focus({ preventScroll: true });
      return true;
    }
    return false;
  }

  useImperativeHandle(ref, () => ({ open, close }));

  return (
    <div
      className="header-search"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          !event.isComposing &&
          event.keyCode !== 229 &&
          expanded &&
          trigger.current?.offsetWidth
        ) {
          event.preventDefault();
          event.stopPropagation();
          close(true);
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="header-menu-trigger header-search-trigger"
        aria-label={hasQuery ? `${label}（検索条件あり）` : label}
        aria-controls={id}
        aria-expanded={expanded}
        onClick={() => (expanded ? close(true) : open())}
      >
        <SearchIcon size={16} aria-hidden="true" />
        {hasQuery && (
          <span className="menu-indicator filtered" aria-hidden="true" />
        )}
      </button>
      <div className="header-search-panel" id={id} data-expanded={expanded}>
        <div className="header-search-content">{children}</div>
        <button
          type="button"
          className="header-menu-trigger header-search-close"
          aria-label="検索を閉じる"
          onClick={() => close(true)}
        >
          <XIcon size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
