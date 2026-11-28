import React, { useRef } from "react";
import { ChevronDownIcon, ChevronUpIcon } from "@primer/octicons-react";

export default function DetailToggle({ expanded, onChange }) {
  const gesture = useRef(null);
  const suppressClick = useRef(false);
  const label = expanded ? "詳細を小さく表示" : "詳細を広げる";
  return (
    <button
      type="button"
      className="mobile-detail-toggle"
      aria-label={label}
      aria-expanded={expanded}
      title={label}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        suppressClick.current = false;
        gesture.current = { id: event.pointerId, y: event.clientY };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerUp={(event) => {
        if (gesture.current?.id !== event.pointerId) return;
        const distance = event.clientY - gesture.current.y;
        gesture.current = null;
        if (Math.abs(distance) >= 24) {
          suppressClick.current = true;
          onChange(distance < 0);
        }
      }}
      onPointerCancel={() => {
        gesture.current = null;
        suppressClick.current = true;
      }}
      onLostPointerCapture={() => {
        gesture.current = null;
      }}
      onClick={(event) => {
        if (event.detail !== 0 && suppressClick.current) {
          suppressClick.current = false;
          return;
        }
        onChange(!expanded);
      }}
    >
      {expanded ? <ChevronDownIcon size={24} /> : <ChevronUpIcon size={24} />}
    </button>
  );
}
