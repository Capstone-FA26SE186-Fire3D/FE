export type Milestones = {
  completed: 0 | 1 | 2 | 3;
  label: string;
  tone: "active" | "blocked" | "success";
};

type Check = "passed" | "failed" | "unavailable" | "pending";

// The worker reports transitions, not elapsed/remaining work. Always derive from the
// current snapshot so reloads and retries cannot inherit a previous attempt's progress.
export function processingMilestones(
  target: "model" | "android",
  status: string | undefined,
  check: Check = "pending",
): Milestones | null {
  const item = target === "model" ? "mô hình 3D" : "gói Android";
  switch (status?.toLowerCase()) {
    case "queued": return { completed: 0, label: "Chờ máy nhận việc", tone: "active" };
    case "running": return { completed: 1, label: `Đang dựng ${item}`, tone: "active" };
    case "succeeded":
      if (check === "passed") return { completed: 3, label: "Kiểm tra đạt", tone: "success" };
      if (check === "failed") return { completed: 2, label: "Kiểm tra không đạt", tone: "blocked" };
      if (check === "unavailable") return { completed: 2, label: "Chưa xác minh được kết quả kiểm tra", tone: "blocked" };
      return { completed: 2, label: `Chờ kết quả kiểm tra ${item}`, tone: "active" };
    // Failure, cancellation or an unknown state gives no reliable count of completed steps.
    default: return null;
  }
}

type Run = { processingJobId: string; processingAttemptId: string };
type Qa = { jobId: string; currentAttemptId: string | null };

export function matchesAttempt(jobId: string, attemptId: string | null | undefined, qa: Qa | null | undefined, run: Run) {
  return !!attemptId && qa?.jobId === jobId && qa.currentAttemptId === attemptId &&
    run.processingJobId === jobId && run.processingAttemptId === attemptId;
}
