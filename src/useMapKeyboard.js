import { useEffectEvent, useEffect } from "react";
import { toggleHeaderMenu, navigateHeaderMenu } from "./header-menu.js";
import { openGitHub } from "./open-github.js";
import { direction, navigate } from "../lib/keyboard.mjs";
export function useMapKeyboard({
  keyboardDialog,
  mode,
  changeMode,
  issue,
  issueTitleRef,
  issueStatusRef,
  copyPromptRef,
  closeIssueRef,
  canvasRef,
  nodes,
  activeId,
  toggle,
  selectNode,
  setSelection,
  setDetailExpanded,
  focusMap,
  searchRef,
  setKeyboardDialog,
  flow,
  fitScene,
  inspectorRef,
}) {
  const keyboard = useEffectEvent((event) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.nativeEvent?.isComposing ||
      keyboardDialog ||
      event.target.closest("dialog")
    )
      return;
    const openMenu = document.querySelector(".header-menu-panel:popover-open");
    if (
      event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      event.key.toLowerCase() === "k"
    ) {
      const panelId = mode === "prs" ? "pr-status-panel" : "map-status-panel";
      const trigger = document.querySelector(
        `button[popovertarget="${panelId}"]`,
      );
      const repo = trigger
        ?.closest("header")
        ?.querySelector(".repo-select:enabled");
      const control = event.shiftKey ? repo : trigger;
      if (!control) return;
      event.preventDefault();
      if (event.repeat) return;
      toggleHeaderMenu(control);
      return;
    }
    if (openMenu) {
      navigateHeaderMenu(event, openMenu);
      return;
    }
    const editing = event.target.closest(
      "input, textarea, select, [contenteditable]:not([contenteditable='false'])",
    );
    if (editing) return;
    if (
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      event.key.toLowerCase() === "v" &&
      !event.repeat &&
      !document.querySelector("dialog[open]")
    ) {
      event.preventDefault();
      changeMode(mode === "issues" ? "prs" : "issues");
      return;
    }
    if (mode === "prs") return;
    if (
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.shiftKey &&
      !event.repeat
    ) {
      const key = event.key.toLowerCase();
      if (key === "o" && issue?.url?.startsWith("https://github.com/")) {
        event.preventDefault();
        openGitHub(issue.url);
        return;
      }
      const trigger = {
        e: issueTitleRef.current,
        s: issueStatusRef.current,
      }[key];
      if (trigger && !trigger.disabled) {
        event.preventDefault();
        if (key === "s") trigger.focus();
        else trigger.click();
        return;
      }
    }
    if (event.metaKey && !event.ctrlKey && !event.altKey && !event.repeat) {
      if (
        !event.shiftKey &&
        event.key.toLowerCase() === "c" &&
        !window.getSelection()?.toString() &&
        copyPromptRef.current
      ) {
        event.preventDefault();
        copyPromptRef.current.click();
      } else if (
        !event.shiftKey &&
        (event.key === "Backspace" || event.key === "Delete") &&
        closeIssueRef.current &&
        !closeIssueRef.current.disabled
      ) {
        event.preventDefault();
        closeIssueRef.current.click();
      }
      return;
    }
    if (event.metaKey || event.altKey) return;
    const onMap = event.target === canvasRef.current;
    const key = direction(event);
    // 初回表示でまだ操作要素にフォーカスがない場合もカードへ移動する。
    if (key && nodes.length > 0 && (onMap || event.target === document.body)) {
      event.preventDefault();
      event.stopPropagation();
      const next = navigate(nodes, activeId, key);
      if (next.toggle) toggle(next.toggle, next.expanded);
      else selectNode(next.id);
      return;
    }
    if (event.ctrlKey) return;
    if (event.key === "Escape") {
      event.preventDefault();
      setSelection(null);
      setDetailExpanded(false);
      focusMap();
      return;
    }
    if (event.key === "/" || event.key === "?") {
      event.preventDefault();
      if (event.key === "/") searchRef.current?.open();
      else setKeyboardDialog(true);
      return;
    }
    if (!onMap) return;
    if (event.key.toLowerCase() === "f") {
      event.preventDefault();
      if (event.shiftKey && activeId)
        flow.fitView({ nodes: [{ id: activeId }], maxZoom: 1, duration: 200 });
      else fitScene();
    } else if (event.key === "Enter" && issue) {
      event.preventDefault();
      inspectorRef.current?.focus();
    }
  });
  useEffect(() => {
    // 再読み込み直後は body にフォーカスがあり、app 内にはイベントが届かない。
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, []);
}
