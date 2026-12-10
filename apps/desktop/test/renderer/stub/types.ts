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
  TrustPreview,
  UpdateCheck,
  UpdateInfo,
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
  /** The running version and self-update state (`updates:*`). */
  updateInfo: UpdateInfo;
  /** When set, `updates:install` fails with this error. */
  installError?: StubError | undefined;
  editorError?: StubError | undefined;
  /** What the native folder picker "chooses"; `null` = the user cancels. */
  pickedFolder: string | null;
  /** When set, the matching call fails with this error. */
  listError?: StubError | undefined;
  createError?: StubError | undefined;
  updateError?: StubError | undefined;
  deleteError?: StubError | undefined;
  trustError?: StubError | undefined;
  /** What `projects:trustPreview` answers (default: the same dirs recorded and found). */
  trustPreview?: TrustPreview | undefined;
  /** Makes `projects:trustPreview` fail. */
  trustPreviewError?: StubError | undefined;
  /** Answers of a channel wait for this promise: lets a test look at the pending state. */
  holds?: Partial<Record<IpcChannel, Promise<void>>> | undefined;
  /** Pushes an event to the renderer, as the main process would. */
  emit(event: AppEvent): void;
}

/** What a feature handler gets: the shared state and a counter for new ids. */
export interface StubContext {
  state: StubState;
  nextId(): number;
}

/** Answers one channel. Each feature file exports a map of these; `stubBridge.ts` merges them. */
export type StubChannelHandler = (ctx: StubContext, raw: unknown) => IpcResult<unknown>;

/** What a feature file's map may contain: any channels, each at most once. */
export type StubHandlers = Partial<Record<IpcChannel, StubChannelHandler>>;

export const ok = <T>(data: T): IpcResult<T> => ({ ok: true, data });
export const fail = (error: StubError): IpcResult<never> => ({ ok: false, error });
