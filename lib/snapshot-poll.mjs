// Serialize focus, manual-refresh and timer requests so an older response cannot
// overwrite a newer snapshot or leave several polling timers running.
export function createSnapshotPoller(
  poll,
  { schedule = setTimeout, cancel = clearTimeout } = {},
) {
  let stopped = false;
  let running = false;
  let requested = false;
  let resumeRequested = false;
  let timer;
  async function run() {
    running = true;
    requested = false;
    const resume = resumeRequested;
    resumeRequested = false;
    let delay = 5000;
    try {
      delay = (await poll({ resume })) || delay;
    } finally {
      running = false;
      if (!stopped) {
        if (requested) request();
        else timer = schedule(request, delay);
      }
    }
  }
  function request({ resume = false } = {}) {
    if (stopped) return;
    resumeRequested ||= resume;
    cancel(timer);
    if (running) requested = true;
    else void run();
  }
  return {
    request,
    stop() {
      stopped = true;
      cancel(timer);
    },
  };
}

// Keep the automatic retry deadline across focus, online and timer requests.
/** @param {(path: string, options: RequestInit) => Promise<Response>} repoFetch */
export function createAutomaticRefresh(repoFetch) {
  let retryAt = 0;
  return async function start(resume = false) {
    const remaining = retryAt - Date.now();
    if (remaining > 0) return { delay: remaining };
    try {
      const response = await repoFetch(
        `/api/refresh?automatic=1${resume ? "&resume=1" : ""}`,
        { method: "POST", headers: { "X-Task-Map": "refresh" } },
      );
      if (response.ok) return { delay: 500 };
      const result = await response.json().catch(() => null);
      // The lease conflict carries working=false. A renamed repo also returns 409.
      if (response.status === 409 && result?.working === false)
        return { delay: 500 };
      throw Error(
        result?.error ||
          `更新を開始できませんでした（HTTP ${response.status}）。`,
      );
    } catch (error) {
      retryAt = Date.now() + 30000;
      return {
        delay: 30000,
        error:
          error instanceof Error
            ? error.message
            : "更新を開始できませんでした。",
      };
    }
  };
}
