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
