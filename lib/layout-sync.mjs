import { cleanPositions } from "./layout.mjs";
// One request at a time per client; newer local edits cannot be replaced by an
// older GET/PUT response. Across clients the database's last write wins.
export function createLayoutSync({
  request,
  readDraft,
  writeDraft,
  apply,
  status,
  initial,
}) {
  let pending = readDraft(),
    busy = false,
    stopped = false,
    dragging = false;
  let generation = 0;
  async function refresh() {
    if (busy || stopped || dragging) return;
    busy = true;
    const atStart = generation;
    try {
      if (pending) {
        const saving = pending;
        status("配置を保存中…");
        const result = await request("PUT", saving);
        if (stopped) return;
        if (generation === atStart) {
          pending = null;
          writeDraft(null);
          apply(result.positions);
          status("配置を保存済み", { success: true, saved: true });
        }
      } else {
        let result = await request("GET");
        if (stopped || generation !== atStart || dragging) return;
        if (result.positions === null)
          result = await request("POST", initial());
        if (stopped || generation !== atStart || dragging) return;
        apply(result.positions);
        status("配置を同期済み", { success: true });
      }
    } catch (error) {
      if (!stopped && error?.staleRegistration) {
        stopped = true;
        writeDraft(null);
        status(
          "リポジトリの登録が変わりました。画面を再読み込みしてください。",
        );
        return;
      }
      if (!stopped)
        status(
          pending
            ? "配置は未保存です。接続後に再試行します。"
            : "配置を取得できません。接続後に再試行します。",
        );
    } finally {
      busy = false;
      // A new drag during the request must be saved next, even without a timer.
      if (!stopped && !dragging && generation !== atStart && pending)
        void refresh();
    }
  }
  return {
    refresh,
    dragStart() {
      dragging = true;
      generation++;
    },
    save(value) {
      if (stopped) return;
      dragging = false;
      generation++;
      pending = cleanPositions(value);
      writeDraft(pending);
      void refresh();
    },
    stop() {
      stopped = true;
    },
  };
}
