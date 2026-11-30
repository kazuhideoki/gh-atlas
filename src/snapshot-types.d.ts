export interface Issue {
  id: string;
  number: number;
  title: string;
}
export interface PullRequest {
  number: number;
  title: string;
  status: string;
}
export interface Snapshot {
  repo: string;
  fetchedAt: string | null;
  issues: Issue[];
  prs: PullRequest[];
}
export interface SnapshotState {
  snapshot: Snapshot | null;
  working: boolean;
  error?: string | null;
  hosted?: boolean;
  closing?: boolean;
  refreshAvailableAt?: number;
  autoRefreshAfterMs?: number;
  resumeRefreshAfterMs?: number;
  pollAfterMs?: number;
  waitForRefresh?: boolean;
}
