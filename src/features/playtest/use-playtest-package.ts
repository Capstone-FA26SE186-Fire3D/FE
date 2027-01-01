"use client";

import { useMemo, useRef } from "react";

import { useAsyncData } from "@/api/use-async-data";
import { usePolling } from "@/api/use-polling";
import { processingMilestones } from "@/features/processing/milestones";
import { isJobSucceeded, isJobTerminal, qaVerdict } from "@/features/scenarios/version-readiness";
import type { JobQa, ProcessingJobDetail, ProcessingJobSummary, VersionIssuePage } from "@/features/scenarios/version-types";
import { scenarioVersionsApi } from "@/features/scenarios/versions-api";

/** After a job Succeeds, wait this many polls for its validation run before reporting "no QA yet". */
const QA_WAIT_POLLS = 5;

/**
 * What the server says about the ReleasePackage of one version. It reports only: the real gate is BE
 * (`DRAFT_SNAPSHOT_REQUIRED`, `PLAYTEST_PACKAGE_REQUIRED`, `RUNTIME_INCOMPATIBLE` on prepare), and a Succeeded job or a
 * Built row alone is not an accepted package.
 */
export type PlaytestPackageState =
  | { kind: "loading" }
  | { kind: "error"; error: unknown }
  /** No ReleasePackage job exists for this version. */
  | { kind: "none" }
  /** Queued or Running. */
  | { kind: "building"; job: ProcessingJobSummary }
  | { kind: "failed"; job: ProcessingJobSummary }
  /** Job Succeeded; `qa` is the verdict of its newest validation run (`checking` while the run is awaited). */
  | { kind: "succeeded"; job: ProcessingJobSummary; qa: "passed" | "failed" | "none" | "checking"; blockers: number; pin?: { artifactId: string; validationRunId: string } };

export type PlaytestPackageWatch = { state: PlaytestPackageState; reload: () => void };

export function playtestProgress(state: PlaytestPackageState) {
  if (state.kind === "building") return processingMilestones("android", state.job.status);
  if (state.kind !== "succeeded") return null;
  const check = state.qa === "none" ? "unavailable" : state.qa === "checking" ? "pending" : state.qa;
  return processingMilestones("android", state.job.status, check);
}

type Snapshot = { detail: ProcessingJobDetail; qa?: JobQa; issues?: VersionIssuePage; attempts: number };

/** Package-build jobs of the revision, newest first (BE order), narrowed to this version's ReleasePackage jobs. */
export function usePlaytestPackage({ accessToken, revisionId, versionId, enabled = true }: { accessToken: string; revisionId: string; versionId: string; enabled?: boolean }): PlaytestPackageWatch {
  const jobsQuery = useAsyncData(`playtest-jobs:${revisionId}`, (signal) => scenarioVersionsApi.listRevisionJobs(accessToken, revisionId, signal), enabled);
  const job = useMemo(
    () => (jobsQuery.data?.items ?? []).find((item) => item.scenarioVersionId === versionId && item.kind === "ReleasePackage"),
    [jobsQuery.data, versionId],
  );

  const attempts = useRef({ jobId: "", count: 0 });
  const polling = usePolling<Snapshot>({
    enabled: enabled && Boolean(job),
    resetKey: job?.id ?? "",
    fetcher: async (signal) => {
      const detail = await scenarioVersionsApi.getJob(accessToken, (job as ProcessingJobSummary).id, signal);
      if (!isJobSucceeded(detail.job.status)) return { detail, attempts: 0 };
      const qa = await scenarioVersionsApi.getJobQa(accessToken, detail.job.id, signal);
      const issues = qa.validationRuns.items.length ? await scenarioVersionsApi.listRevisionIssues(accessToken, revisionId, signal) : undefined;
      if (attempts.current.jobId !== detail.job.id) attempts.current = { jobId: detail.job.id, count: 0 };
      attempts.current.count += 1;
      return { detail, qa, issues, attempts: attempts.current.count };
    },
    isDone: (snapshot) => {
      if (!isJobTerminal(snapshot.detail.job.status)) return false;
      if (!isJobSucceeded(snapshot.detail.job.status)) return true;
      return (snapshot.qa?.validationRuns.items.length ?? 0) > 0 || snapshot.attempts >= QA_WAIT_POLLS;
    },
  });

  const { reload: reloadJobs } = jobsQuery;
  const { refresh } = polling;
  const reload = () => { reloadJobs(); refresh(); };

  const snapshot = polling.data && job && polling.data.detail.job.id === job.id ? polling.data : undefined;
  let state: PlaytestPackageState;
  if (jobsQuery.error !== undefined) state = { kind: "error", error: jobsQuery.error };
  else if (!jobsQuery.data) state = { kind: "loading" };
  else if (!job) state = { kind: "none" };
  else if (polling.error !== undefined) state = { kind: "error", error: polling.error };
  else if (!snapshot) state = { kind: "loading" };
  else {
    const status = snapshot.detail.job.status;
    if (!isJobTerminal(status)) state = { kind: "building", job: snapshot.detail.job };
    else if (!isJobSucceeded(status)) state = { kind: "failed", job: snapshot.detail.job };
    else if (!snapshot.qa) state = { kind: "succeeded", job: snapshot.detail.job, qa: "checking", blockers: 0 };
    else {
      const verdict = qaVerdict(snapshot.qa.validationRuns.items, snapshot.issues?.items ?? []);
      const qa = verdict.kind === "none" ? (polling.finished ? "none" : "checking") : verdict.kind;
      const run = verdict.kind === "passed" ? verdict.run : undefined;
      const pin = run?.artifactId && run.scenarioVersionId === versionId && run.revisionId === revisionId
        && run.processingJobId === job.id && snapshot.qa.jobId === job.id && run.processingAttemptId
        && run.processingAttemptId === snapshot.detail.currentAttemptId && run.processingAttemptId === snapshot.qa.currentAttemptId
        && snapshot.detail.job.kind === "ReleasePackage" && snapshot.detail.job.scenarioVersionId === versionId
        ? { artifactId: run.artifactId, validationRunId: run.id } : undefined;
      state = { kind: "succeeded", job: snapshot.detail.job, qa: qa === "passed" && !pin ? "failed" : qa, pin, blockers: verdict.kind === "failed" ? verdict.blockingIssues.length : 0 };
    }
  }
  return { state, reload };
}

/** Lines naming what is still missing before a playtest can be prepared, from what the server reported. Empty = nothing known missing. */
export function packageMissing(state: PlaytestPackageState): string[] {
  switch (state.kind) {
    case "none": return ["Chưa dựng gói 3D cho phiên bản này."];
    case "building": return ["Gói 3D đang được dựng."];
    case "failed": return ["Dựng gói 3D bị lỗi; dựng lại ở tab Dựng gói."];
    case "succeeded":
      if (state.qa === "failed") return [`Gói 3D kiểm tra không đạt${state.blockers ? ` (${state.blockers} lỗi chặn)` : ""}.`];
      if (state.qa === "none") return ["Gói 3D đã dựng xong, đang chờ kết quả kiểm tra."];
      return [];
    default: return [];
  }
}
