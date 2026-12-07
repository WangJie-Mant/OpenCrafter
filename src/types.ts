export type UiLanguage = 'en' | 'zh-CN';
export type CourseLanguagePreference = 'interface' | UiLanguage;
export type ThemePreference = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';
export type DownloadMethod = 'ssh' | 'https';
export type TranslationMode = 'off' | 'llm' | 'api';
export type TranslationApiKind = 'googleTranslate' | 'youdaoTranslate';
export type LlmProviderKind =
  'openaiCompatible' | 'googleTranslate' | 'youdaoTranslate';

export type TranslatorFn = (
  key: string,
  params?: Record<string, string | number>,
) => string;

export interface CourseLanguage {
  id: string;
  title: string;
  entry: string;
  extension: string;
  runtime: string[];
}

export interface CourseStage {
  slug: string;
  title: string;
}

export interface CourseTrack {
  id: string;
  title: string;
  stages: CourseStage[];
}

export interface Course {
  id: string;
  title: string;
  shortName: string;
  summary?: string;
  aliases?: string[];
  repository: string;
  revision: string;
  tester: string;
  testerRevision: string;
  port?: number | null;
  unavailable?: string[];
  languages: CourseLanguage[];
  tracks: CourseTrack[];
}

export interface CourseCatalogResponse {
  courses: Course[];
  installed?: string[];
  archived?: string[];
  vscode?: string[];
  vscodeCached?: string[];
  root: string;
}

export interface WorkspaceStatus {
  ready: boolean;
  root: string;
  completed: string[];
  files: string[];
}

export interface StageContent {
  title: string;
  markdown: string;
  language: string;
  machineTranslated?: boolean;
  cacheWarning?: string | null;
}

export interface TestRunResult {
  passed: boolean;
  completed: string[];
}

export interface UpstreamCourse {
  id: string;
  title: string;
  shortName: string;
  summary?: string;
  repository: string;
  repositoryUrl?: string;
  tester?: string | null;
  testerUrl?: string | null;
  stars?: number;
  aliases?: string[];
  languages: CourseLanguage[];
}

export interface UpstreamSearchResponse {
  courses: UpstreamCourse[];
  updatedAt?: number;
  warning?: string;
}

export interface ConnectivityResult {
  ok: boolean;
  latencyMs: number;
  detail?: string;
}

export type LlmProtocol = 'openAiChat' | 'googleTranslate' | 'youdaoTranslate';

export interface LlmProviderSummary {
  id: string;
  name: string;
  protocol: LlmProtocol;
  endpoint: string;
  hasSecret: boolean;
  models: string[];
  appId?: string | null;
}

export interface LlmProviderDraft {
  id: string | null;
  name: string;
  protocol: LlmProtocol;
  endpoint: string;
  appId: string | null;
  secret: string | null;
  clearSecret: boolean;
  models: string[];
}

export interface DocumentTranslationSelection {
  providerId: string;
  model: string;
}

export interface LlmSettingsResponse {
  providers: LlmProviderSummary[];
  documentTranslation: DocumentTranslationSelection | null;
}

export interface ToolchainEntry {
  server: string[];
  tools: string[];
  setup?: string;
  extension?: string;
}

export interface LspStatus {
  state: 'starting' | 'ready' | 'unavailable';
  program: string;
  extension: string | null;
}

export interface SetupProgressState {
  step: number;
  percent: number;
  detailKey: string;
  finished: boolean;
}

export interface WorkspaceOption {
  id: string;
  course: Course;
  language: CourseLanguage;
}
