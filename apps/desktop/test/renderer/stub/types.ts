import type {
  ActivityItem,
  AppErrorCode,
  AppEvent,
  AppSettings,
  ChangeSet,
  ClaudeCatalog,
  FileDiff,
  Finding,
  IpcChannel,
  IpcInput,
  IpcResult,
  PendingApproval,
  PostPreview,
  PostReviewRequest,
  PrConversation,
  Project,
  Review,
  SearchResults,
  SecurityScan,
  StoredEntry,
  UpdateCheck,
} from "@problem/shared";

export interface StubCall {
  channel: IpcChannel;
  input: unknown;
}

export interface StubError {
  code: AppErrorCode;
  message: string;
}

export interface StubState {
  projects: Project[];
  reviews: Review[];
  branches: string[];
  /** Note returned when a review is closed. */
  closeNote: string | null;
  createReviewError?: StubError | undefined;
  closeReviewError?: StubError | undefined;
  calls: StubCall[];
  /** Stored conversations by review id. */
  entries: Record<string, StoredEntry[]>;
  catalog: ClaudeCatalog;
  sendError?: StubError | undefined;
  approvals: PendingApproval[];
  /** Changed files by review id, and diffs by path. */
  changes: Record<string, ChangeSet>;
  diffs: Record<string, FileDiff>;
  /** What "check for new commits" answers; default: up to date. */
  updateCheck?: UpdateCheck | undefined;
  refreshError?: StubError | undefined;
  /** GitHub: the discussion and posting preview by review id; posted requests; opened links. */
  conversations: Record<string, PrConversation>;
  previews: Record<string, PostPreview>;
  posts: PostReviewRequest[];
  postError?: StubError | undefined;
  opened: string[];
  /** What `search:query` returns (whatever the text). */
  searchResults: SearchResults;
  /** Crashes the window reported (`app:reportError`). */
  errors: IpcInput<"app:reportError">[];
  /** Findings by review id. */
  findings: Record<string, Finding[]>;
  /** Security scans by review id (none = not scanned yet). */
  securityScans: Record<string, SecurityScan>;
  /** The Activity feed, newest first. */
  activity: ActivityItem[];
  settings: AppSettings;
  editorError?: StubError | undefined;
  /** What the native folder picker "chooses"; `null` = the user cancels. */
  pickedFolder: string | null;
  /** When set, the matching call fails with this error. */
  listError?: StubError | undefined;
  createError?: StubError | undefined;
  updateError?: StubError | undefined;
  deleteError?: StubError | undefined;
  /** Pushes an event to the renderer, as the main process would. */
  emit(event: AppEvent): void;
}

/** What a feature handler gets: the shared state and a counter for new ids. */
export interface StubContext {
  state: StubState;
  nextId(): number;
}

/** A feature's handler answers its own channels and returns `undefined` for any other. */
export type StubHandler = (
  ctx: StubContext,
  channel: IpcChannel,
  raw: unknown,
) => IpcResult<unknown> | undefined;

export const ok = <T>(data: T): IpcResult<T> => ({ ok: true, data });
export const fail = (error: StubError): IpcResult<never> => ({ ok: false, error });
