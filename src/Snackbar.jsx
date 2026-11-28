import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

function SnackbarMessage({ message, onDismiss }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const remaining = useRef(4000);
  useEffect(() => {
    const timer = setTimeout(() => setAnnouncement(message), 50);
    return () => clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    if (hovered || focused) return;
    const started = Date.now();
    const timer = setTimeout(onDismiss, remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(
        0,
        remaining.current - (Date.now() - started),
      );
    };
  }, [hovered, focused, onDismiss]);
  return (
    <div
      className="snackbar"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      <span aria-hidden="true">✓</span>
      <span role="status" aria-atomic="true">
        {announcement}
      </span>
      <button type="button" aria-label="成功通知を閉じる" onClick={onDismiss}>
        閉じる
      </button>
    </div>
  );
}

/** 成功は最新の1件を表示。同じ文面の連続操作でも寿命と読み上げを更新する。 */
export function useSnackbar() {
  const [event, setEvent] = useState(null);
  const sequence = useRef(0);
  const show = useCallback((message) => {
    setEvent({ message, id: ++sequence.current });
  }, []);
  const dismiss = useCallback(() => setEvent(null), []);
  return {
    show,
    snackbar: event
      ? createPortal(
          <SnackbarMessage
            key={event.id}
            message={event.message}
            onDismiss={dismiss}
          />,
          document.body,
        )
      : null,
  };
}
