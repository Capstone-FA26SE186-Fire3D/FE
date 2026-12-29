import type { PageResponse } from "@/features/organizations/types";

export type BuildingLocationInput = {
  provinceCode?: string | null;
  wardCode?: string | null;
  address: string | null;
  city: string | null;
  district: string | null;
  latitude: number | null;
  longitude: number | null;
  geojson: string | null;
};

export type BuildingContactInput = {
  contactName: string;
  contactRole: string | null;
  phone: string | null;
  email: string | null;
  isPrimary: boolean;
};

/** Facility sheet of Mẫu PC06 part II (BE#212). */
export type OnSiteForce = { teamSize: number; leaderName: string | null; leaderPhone: string | null; availableInHours: boolean; availableOffHours: boolean };
export type EmergencyContact = { name: string; phone: string; role: string | null };
export type BuildingFacility = {
  floorAreaSquareMeters?: number | null;
  facilityHeadName?: string | null;
  facilityHeadPhone?: string | null;
  onSiteForce?: OnSiteForce | null;
  emergencyContacts?: EmergencyContact[];
};

export type BuildingInput = BuildingFacility & {
  name: string;
  /** `Apartment` | `School` (exact case); anything else is refused with 400. */
  buildingType: string | null;
  totalFloors: number;
  location: BuildingLocationInput | null;
  contact: BuildingContactInput | null;
};

export type BuildingSummary = {
  id: string;
  name: string;
  buildingType: string | null;
  totalFloors: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  /** `Group1` | `Group2` | `BelowThreshold`, computed by the API; null without a type. Absent on older responses. */
  riskGroup?: string | null;
  riskStatus?: "Complete" | "Incomplete";
  riskMissingFields?: string[];
};

/** How a category turns a declaration into a risk group: storeys or floor area, or floor area alone. */
export type CategoryCalculation = "FloorsOrArea" | "AreaOnly";
export type CategoryThreshold = { floors: number | null; areaSquareMeters: number };
export type CategoryRules = {
  calculation: CategoryCalculation;
  group1: CategoryThreshold;
  group2: CategoryThreshold;
  /** `effectiveDate` is `YYYY-MM-DD`. */
  legal: { document: string; section: string; effectiveDate: string; sourceUrl: string };
  scopeNote: string;
};
export type CategoryVersion = { versionId: string; number: number; status: "Submitted" | "Approved" | "Rejected"; rules: CategoryRules; submittedAt: string; decidedAt: string | null; decidedByName: string | null; reason: string | null };
/**
 * `ruleKey` is null for a category an admin added. The optional fields come from the reviewed catalog (BE#265):
 * `scopeNote` from the organization list; `approved`, `latest` and `activationBlockers` from the admin list.
 */
export type TemplateCounts = { inHours: number; offHours: number };
export type BuildingCategory = {
  templateCounts?: TemplateCounts;
  code: string; label: string; isActive: boolean; ruleKey: string | null; version: number; etag: string;
  scopeNote?: string | null; approved?: CategoryVersion | null; latest?: CategoryVersion | null; activationBlockers?: string[];
};
/** `supportsReview` is true once the server accepts new categories; without it the admin page only renames and hides. */
export type BuildingCategoryCatalog = { items: BuildingCategory[]; allowedRuleKeys: string[]; supportsReview?: boolean; supportsTemplateCategories?: boolean };
export type AddressCatalog = { items: { code: string; name: string; provinceCode?: string }[]; source: string; version: string };
export type FacilityDeclaration = { buildingType: string | null; totalFloors: number; floorAreaSquareMeters: number | null };
export type FacilityConfirmation = { id: string; actorId: string; confirmedAt: string; reason: string; sourceRevisionId: string; sourceAttemptId: string; declaration: FacilityDeclaration; ifcReading: Record<string, unknown>; isCurrent?: boolean };
export type FacilityConfirmationView = { buildingId: string; revisionId: string; sourceAttemptId: string | null; buildingVersion: number; etag: string; declaration: FacilityDeclaration; ifcReading: Record<string, unknown> | null; current: FacilityConfirmation | null; history: FacilityConfirmation[] };

export type Building = BuildingSummary & BuildingFacility & {
  organizationId: string;
  /** Set once a signed PC06 plan (PDF) has been uploaded. */
  signedPlanDocumentId?: string | null;
  location: (BuildingLocationInput & { id: string }) | null;
  contact: (BuildingContactInput & { id: string }) | null;
};

export type BuildingFilters = {
  search?: string;
  isActive?: boolean;
  page?: number;
  pageSize?: number;
  /** PlatformAdmin only (required for it). OrganizationUser must NOT send it. */
  organizationId?: string;
};

/** Known values are typed; anything newer from the BE is still accepted and shown as-is. */
type Tolerant<T extends string> = T | (string & {});

export type RevisionStatus = "Draft" | "Uploaded" | "Processing" | "NeedsFix" | "ReadyForScenario" | "ConfirmedForTraining" | "Rejected" | "Failed" | "Superseded";
export type QuarantineStatus = "Pending" | "Accepted" | "Rejected";
export type JobStatus = "Queued" | "Running" | "Succeeded" | "Failed" | "Cancelled";
export type AttemptStatus = "Running" | "Succeeded" | "Failed" | "Expired";
export type ValidationStatus = "Passed" | "Failed";

export type SourceDocument = {
  id: string;
  originalFilename: string;
  fileSizeBytes: number;
  quarantineStatus: Tolerant<QuarantineStatus>;
  createdAt: string;
};

export type BuildingRevision = {
  id: string;
  buildingId: string;
  versionLabel: string;
  status: Tolerant<RevisionStatus>;
  createdAt: string;
  sourceDocument: SourceDocument | null;
};

export type InitiateIfcUploadInput = {
  fileSizeBytes: number;
  originalFilename: string;
  versionLabel: string;
  /** Lowercase hex SHA-256 of the file. BE rejects initiate without it (VALIDATION_ERROR sha256Hash). */
  sha256Hash: string;
};

export type InitiatedIfcUpload = {
  revisionId: string;
  uploadUrl: string;
  objectKey: string;
};

export type FinalizeIfcUploadInput = {
  objectKey: string;
  fileSizeBytes: number;
  mimeType: string;
  sha256Hash: string;
  originalFilename: string;
};

/** ReprocessRequired: an artifact exists but predates the editor contract; no URL or coordinates are returned. */
export type EditorPreviewStatus = Tolerant<"Ready" | "NotReady" | "ReprocessRequired">;

export type EditorPreview = {
  buildingId: string;
  revisionId: string;
  revisionStatus: Tolerant<RevisionStatus>;
  status: EditorPreviewStatus;
  artifactId: string | null;
  attemptId: string | null;
  sha256Hash: string | null;
  downloadUrl: string | null;
  expiresAt: string | null;
  coordinateTransform: unknown | null;
  floors: unknown | null;
  semanticMapping: unknown | null;
};

export type ProcessingJob = {
  id: string;
  revisionId: string;
  sourceDocumentId: string;
  scenarioVersionId: string | null;
  kind: string;
  /** `Succeeded` is NOT a QA verdict. */
  status: Tolerant<JobStatus>;
  createdAt: string;
};

export type ProcessingAttempt = {
  id: string;
  attemptNumber: number;
  status: Tolerant<AttemptStatus>;
  toolchainVersion: string;
  startedAt: string;
  finishedAt: string | null;
  outputHash: string | null;
  /** Worker text about the run; shown only when it is Vietnamese. Optional: older responses lack it. */
  message?: string | null;
  /** Completed | WorkerFailed | LeaseExpired, derived from `status`; null while running. Optional: older responses lack it. */
  endReason?: string | null;
};

export type ProcessingJobDetail = {
  job: ProcessingJob;
  inputHash: string;
  currentAttemptId: string | null;
  currentAttempt: ProcessingAttempt | null;
  /** The run before the current one, so people see why the job is on its second run. Optional: older responses lack it. */
  previousAttempt?: ProcessingAttempt | null;
};

export type ValidationRun = {
  id: string;
  revisionId: string;
  processingJobId: string;
  processingAttemptId: string;
  artifactId: string | null;
  scenarioVersionId: string | null;
  scope: string;
  validatorVersion: string;
  /** Worker result. Read together with the current issues. */
  status: Tolerant<ValidationStatus>;
  summary: unknown;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
};

export type JobQa = {
  jobId: string;
  currentAttemptId: string | null;
  validationRuns: PageResponse<ValidationRun>;
};

export type IssueSeverity = "Info" | "Warning" | "Error" | "Critical";

export type RevisionIssue = {
  id: string;
  revisionId: string;
  validationRunId: string;
  processingAttemptId: string;
  artifactId: string | null;
  issueCode: string;
  severity: IssueSeverity | (string & {});
  status: string;
  message: string;
  evidence: unknown;
  /** IFC elements the worker reported for this issue (`[]` when none); highlighted in the preview. */
  ifcGlobalIds?: string[] | null;
  isCurrentAttempt: boolean;
  createdAt: string;
};

export type EquipmentDecisionKind = "Confirmed" | "Retyped" | "Rejected";

/** Candidate of `GET /api/revisions/{id}/equipment-candidates` (IFC-04, BE `docs/ifc-equipment-candidates.md`). */
export type EquipmentCandidate = {
  id: string;
  ifcGlobalId: string;
  /** Capability the worker detected (for example `extinguisher.portable`, `door.standard`). */
  catalogKey: string;
  source: "ifc" | "inferred" | (string & {});
  ifcClass?: string | null;
  confidence: number;
  floorId?: string | null;
  position: number[];
  rotationY?: number | null;
  bbox?: number[] | null;
  /** Below confidence 0.9: the worker is not sure. */
  needsConfirmation: boolean;
  decision?: { decision: EquipmentDecisionKind | (string & {}); catalogKey?: string | null; note?: string | null; decidedBy?: string; decidedAt?: string } | null;
  /** The decision on the same GlobalId in the newest earlier revision; never applied until saved. */
  suggestedDecision?: { decision: EquipmentDecisionKind | (string & {}); catalogKey?: string | null; fromRevisionId: string } | null;
};

export type EquipmentCandidates = {
  revisionId: string;
  artifactId?: string | null;
  metadataAvailable: boolean;
  /** Overlay version = ETag (`"0"` before the first save). */
  version: number;
  items: EquipmentCandidate[];
  revisionStatus?: Tolerant<RevisionStatus> | null;
  /** IFC_EXIT_UNKNOWN: the revision stays NeedsFix until an IfcDoor candidate is Confirmed/Retyped as `door.exit`. */
  exitConfirmationRequired?: boolean;
};

export type EquipmentDecisionInput = { candidateId: string; decision: EquipmentDecisionKind; catalogKey?: string; note?: string };

export type RevisionArtifact = {
  id: string;
  revisionId: string;
  jobId: string;
  attemptId: string;
  artifactType: string;
  sha256Hash: string;
  metadata: unknown;
  isRuntimeReady: boolean;
  isCurrentAttempt: boolean;
  createdAt: string;
};

export type ProcessingLog = {
  id: string;
  revisionId: string;
  jobId: string;
  step: string;
  status: string;
  message: string | null;
  durationMs: number | null;
  attemptNumber: number;
  loggedAt: string;
  /** Why this run ended (see `ProcessingAttempt.endReason`). Optional: older responses lack it. */
  endReason?: string | null;
};

export type BimFact = {
  id: string;
  revisionId: string;
  ifcGlobalId: string;
  entityType: string;
  propertyPath: string;
  value: unknown;
  sourceHash: string;
  qualityFlags: unknown;
  createdAt: string;
};

export type AnnotationItem = {
  id: string;
  ifcGlobalId: string;
  label: string;
  note: string | null;
};

export type AnnotationSnapshot = {
  revisionId: string;
  id: string | null;
  /** Version 0 = empty overlay. The next PUT sends If-Match `"<version>"`. */
  version: number;
  data: { items: AnnotationItem[] };
  provenance: string | null;
  createdBy: string | null;
  createdAt: string | null;
  eTag?: string | null;
};

export type ProcessRevisionResult = { jobId: string };
export type RetryJobResult = { jobId: string; outcome: string };

export type ConfirmTrainingInput = {
  scenarioVersionId: string;
  validationRunId: string;
  annotationSetId?: string | null;
};

export type BuildingVisibility = "Private" | "Public";

export type BuildingAccess = {
  buildingId: string;
  visibility: BuildingVisibility | (string & {});
  /** Drives the ETag `"access-<n>"` used in If-Match. */
  accessRevision: number;
  hasParticipationCode: boolean;
  /** Present ONLY in the rotate response. Never fetched again; show once. */
  code?: string | null;
};

export type ScenarioVersionSummary = {
  id: string;
  scenarioId: string;
  revisionId: string;
  buildingId: string;
  organizationId: string;
  versionNumber: number;
  name: string;
  schemaVersion: string;
  algorithmVersion: string;
  timeLimitSeconds: number;
  scenarioHash: string;
  createdAt: string;
  /** BE default "NotSubmitted"; missing on deployments older than BE#52. */
  reviewStatus?: "NotSubmitted" | "Submitted" | "Approved" | "Rejected" | (string & {});
  reviewId?: string | null;
  rejectReason?: string | null;
};

export type BuildingPage = PageResponse<BuildingSummary>;
export type RevisionPage = PageResponse<BuildingRevision>;
export type ProcessingJobPage = PageResponse<ProcessingJob>;
export type RevisionIssuePage = PageResponse<RevisionIssue>;
export type BimFactPage = PageResponse<BimFact>;
export type RevisionArtifactPage = PageResponse<RevisionArtifact>;
export type ProcessingLogPage = PageResponse<ProcessingLog>;
export type ScenarioVersionPage = PageResponse<ScenarioVersionSummary>;

/** A Building read or write together with its `ETag` (`"<number>"`); PUT/DELETE must send it back as If-Match. */
export type VersionedBuilding<T = Building> = { data: T; etag: string | null };
