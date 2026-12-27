export const CURRENT_SCHEMA_VERSION = 4;

export enum QuestionCategory {
  History = 'تاریخ و تمدن',
  ScienceTech = 'علوم و فناوری',
  Geography = 'جغرافیا و ملل',
  LiteratureArt = 'ادبیات و هنر',
  Astronomy = 'نجوم و فضا',
  NatureBiology = 'طبیعت و زیست‌شناسی',
  EconomySociety = 'اقتصاد و جامعه',
  SportsCulture = 'ورزش و فرهنگ عمومی',
  PhysicsChemistry = 'فیزیک و شیمی',
  MedicineHealth = 'پزشکی و سلامت',
  MathLogic = 'ریاضیات و منطق',
  DigitalAI = 'فناوری اطلاعات و هوش مصنوعی',
  CinemaMusic = 'سینما و موسیقی',
  ArchitectureHeritage = 'معماری و آثار تاریخی',
  PhilosophyThought = 'فلسفه و اندیشه',
  IranianStudies = 'ایران‌شناسی و تمدن ایرانی',
}

export enum DifficultyLevel {
  Level1 = 'سطح ۱',
  Level2 = 'سطح ۲',
  Level3 = 'سطح ۳',
  Level4 = 'سطح ۴',
  Level5 = 'سطح ۵',
  Level6 = 'سطح ۶',
  Level7 = 'سطح ۷',
  Level8 = 'سطح ۸',
  Level9 = 'سطح ۹',
  Level10 = 'سطح ۱۰',
}

export enum QuestionOrigin {
  Seed = 'seed',
  AutoWeb = 'auto-web',
  Manual = 'manual',
  Import = 'import',
}

export enum QuizSelectionMode {
  Random = 'random',
  UnseenFirst = 'unseen-first',
  ReviewMistakes = 'review-mistakes',
  SmartReview = 'smart-review',
}

export enum CurationMethod {
  TurboBulk = 'turbo-bulk',
  MultiModelAuto = 'auto-smart',
  GeminiHydrogenSearch = 'gemini-hydrogen-search',
  GeminiFlashLite = 'gemini-flash-lite',
  WikipediaFa = 'wikipedia-fa',
  GlobalTrivia = 'global-trivia',
}

export interface AnswerRecord {
  id: string;
  answeredAt: string;
  selectedIndex: number;
  correctIndex: number;
  isCorrect: boolean;
  pointsEarned: number;
  deviceId?: string;
}

export type QuestionChartType = 'bar' | 'line' | 'pie' | 'function';

export interface QuestionChartPoint {
  label: string;
  value: number;
}

export interface QuestionChartSpec {
  type: QuestionChartType;
  title?: string;
  xLabel?: string;
  yLabel?: string;
  points?: QuestionChartPoint[];
  expression?: string;
  xMin?: number;
  xMax?: number;
}

export interface QuestionMedia {
  formulaLatex?: string;
  imageUrl?: string;
  imageCaption?: string;
  chart?: QuestionChartSpec;
}

export interface OptionBreakdownItem {
  index: number;
  reason: string;
}

export interface StudyGuideCache {
  hint?: string;
  deepNote?: string;
  memoryTip?: string;
  optionReasons?: OptionBreakdownItem[];
  updatedAt: string;
}

export interface KnowledgeQuestion {
  id: string;
  code: string;
  legacyCodes?: string[];
  hash: string;
  category: QuestionCategory;
  questionText: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
  sourceName: string;
  sourceUrl?: string;
  curatedBy?: string;
  difficulty: DifficultyLevel;
  media?: QuestionMedia;
  studyGuide?: StudyGuideCache;
  shownCount: number;
  lastShownAt: string | null;
  answerHistory: AnswerRecord[];
  createdAt: string;
  updatedAt: string;
  revision: number;
  originDeviceId: string;
  deletedAt: string | null;
  origin: QuestionOrigin;
}

export interface NewQuestionInput {
  code?: string;
  category: QuestionCategory;
  questionText: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
  sourceName: string;
  sourceUrl?: string;
  curatedBy?: string;
  difficulty: DifficultyLevel;
  media?: QuestionMedia;
  origin?: QuestionOrigin;
}

export interface UserKnowledgeMeta {
  id: 'primary';
  schemaVersion: number;
  deviceId: string;
  nextQuestionNumber: number;
  totalScore: number;
  currentStreak: number;
  bestStreak: number;
  totalAnswered: number;
  totalCorrect: number;
  dailyGoal: number;
  autoCurateEnabled: boolean;
  autoCurateIntervalHours: number;
  lastAutoCurateAt: string | null;
  preferredMode: QuizSelectionMode;
  networkSyncUrl: string;
  autoNetworkSync: boolean;
  lastSyncedAt: string | null;
}

export interface KnowledgeBackupPayload {
  schemaVersion: number;
  exportedAt: string;
  appName: string;
  deviceId?: string;
  source?: 'client' | 'server' | 'snapshot';
  checksum?: string;
  meta: UserKnowledgeMeta;
  questions: KnowledgeQuestion[];
  profiles?: LocalUserProfile[];
  profileHistory?: ProfileAnswerHistoryEntry[];
  examSessions?: ExamSessionRecord[];
  reviewStates?: ReviewStateRecord[];
  studyCollections?: StudyCollectionRecord[];
  bookmarks?: BookmarkRecord[];
  questionNotes?: QuestionNoteRecord[];
}

export interface LocalBackupSnapshot {
  id: string;
  label: string;
  reason: 'manual' | 'auto-pre-restore';
  createdAt: string;
  schemaVersion: number;
  activeQuestions: number;
  totalQuestions: number;
  sizeBytes: number;
  payload: KnowledgeBackupPayload;
}

export interface ServerBackupSnapshotInfo {
  id: string;
  filename: string;
  label: string;
  reason: 'manual' | 'auto-pre-restore';
  createdAt: string;
  schemaVersion: number;
  activeQuestions: number;
  totalQuestions: number;
  sizeBytes: number;
}

export interface SyncNodeInfo {
  serverNodeId: string;
  schemaVersion: number;
  totalQuestions: number;
  activeQuestions: number;
  lastUpdatedAt: string | null;
}

export interface SyncExchangeResponse {
  serverNodeId: string;
  serverTime: string;
  schemaVersion: number;
  remoteChanges: KnowledgeQuestion[];
  stats: {
    receivedFromClient: number;
    acceptedOnServer: number;
    mergedOnServer: number;
    sentToClient: number;
    serverTotalQuestions: number;
  };
}

export const PROFILE_AVATAR_COLORS = [
  '#0369A1', // ocean blue
  '#0F766E', // deep teal
  '#15803D', // forest green
  '#B45309', // warm amber
  '#B91C1C', // crimson
  '#4338CA', // indigo
  '#334155', // slate
  '#9D174D', // berry
] as const;

export type ProfileAvatarColor = (typeof PROFILE_AVATAR_COLORS)[number];

export interface LocalUserProfile {
  id: string;
  displayName: string;
  username: string;
  avatarColor: string;
  pinHash: string | null;
  pinSalt: string | null;
  dailyGoal: number;
  totalScore: number;
  totalAnswered: number;
  totalCorrect: number;
  currentStreak: number;
  bestStreak: number;
  createdAt: string;
  lastActiveAt: string;
}

export interface ProfileAnswerHistoryEntry {
  id: string;
  profileId: string;
  questionId: string;
  questionCode: string;
  questionText: string;
  category: QuestionCategory;
  difficulty: DifficultyLevel;
  selectedIndex: number;
  selectedOptionText: string;
  correctIndex: number;
  correctOptionText: string;
  isCorrect: boolean;
  pointsEarned: number;
  negativeMarking?: boolean;
  penaltyPoints?: number;
  answeredAt: string;
}

export interface CreateProfileInput {
  displayName: string;
  username?: string;
  avatarColor?: string;
  dailyGoal?: number;
  pin?: string;
  importLegacyDeviceHistory?: boolean;
}

export interface UpdateProfileInput {
  displayName?: string;
  username?: string;
  avatarColor?: string;
  dailyGoal?: number;
  currentPin?: string;
  newPin?: string | null; // undefined = keep, null or '' = remove, non-empty = set/change
}

export type ExamModeType =
  | 'timed-standard'
  | 'speed-blitz'
  | 'survival'
  | 'formal-negative'
  | 'adaptive-ladder'
  | 'weakness-review'
  | 'custom';

export type ExamTimingMode = 'total' | 'per-question' | 'untimed';

export type ExamFeedbackMode = 'instant' | 'end';

export type ExamCompletionReason = 'completed' | 'timeout' | 'out-of-lives' | 'ended-early';

export interface ExamConfig {
  mode: ExamModeType;
  title: string;
  questionCount: number;
  categories: QuestionCategory[];
  minDifficulty: number; // 1..10
  maxDifficulty: number; // 1..10
  timingMode: ExamTimingMode;
  totalDurationSec: number; // used when timingMode === 'total'
  perQuestionSec: number; // used when timingMode === 'per-question'
  negativeMarking: boolean; // standard 3 wrong = -1 right (1/3 penalty)
  lives: number; // used when mode === 'survival'
  feedbackMode: ExamFeedbackMode;
  allowSkipAndReturn: boolean;
  shuffleOptions: boolean;
  sourceQuestionIds?: string[]; // optional fixed pool (e.g. retry wrong questions)
}

export interface ExamItemResult {
  questionId: string;
  questionCode: string;
  questionText: string;
  category: QuestionCategory;
  difficulty: DifficultyLevel;
  options: [string, string, string, string];
  correctIndex: number;
  selectedIndex: number | null; // null = blank / skipped / timed out
  isCorrect: boolean;
  isFlagged: boolean;
  timedOut: boolean;
  pointsEarned: number;
  timeSpentSec: number;
  explanation: string;
}

export interface ExamSessionRecord {
  id: string;
  profileId: string;
  mode: ExamModeType;
  title: string;
  startedAt: string;
  completedAt: string;
  completionReason: ExamCompletionReason;
  configSnapshot: {
    questionCount: number;
    timingMode: ExamTimingMode;
    totalDurationSec: number;
    perQuestionSec: number;
    negativeMarking: boolean;
    lives: number;
    feedbackMode: ExamFeedbackMode;
    minDifficulty: number;
    maxDifficulty: number;
    categories: QuestionCategory[];
  };
  totalQuestions: number;
  answeredCount: number;
  correctCount: number;
  wrongCount: number;
  blankCount: number;
  flaggedCount: number;
  rawAccuracyPercent: number; // correct / total * 100
  netPercent: number; // negative-adjusted percentage (clamped -33.33..100)
  totalPointsEarned: number;
  rawPointsEarned?: number;
  negativePenaltyPoints?: number;
  elapsedSec: number;
  livesRemaining?: number;
  peakDifficultyLevel?: number;
  items: ExamItemResult[];
}

export type LeitnerBox = 1 | 2 | 3 | 4 | 5;
export type ReviewQuality = 1 | 2 | 3 | 4; // 1=Again, 2=Hard, 3=Good, 4=Easy

export interface ReviewStateRecord {
  id: string; // `${profileId}::${questionId}`
  profileId: string;
  questionId: string;
  box: LeitnerBox;
  easeFactor: number;
  intervalDays: number;
  repetitions: number;
  lapses: number;
  lastQuality: ReviewQuality | null;
  lastReviewedAt: string | null;
  nextReviewAt: string;
  updatedAt: string;
  revision: number;
  deletedAt: string | null;
}

export interface StudyCollectionRecord {
  id: string;
  profileId: string;
  name: string;
  description: string;
  color: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
  deletedAt: string | null;
}

export interface BookmarkRecord {
  id: string; // `${profileId}::${questionId}`
  profileId: string;
  questionId: string;
  collectionIds: string[];
  createdAt: string;
  updatedAt: string;
  revision: number;
  deletedAt: string | null;
}

export interface QuestionNoteRecord {
  id: string; // `${profileId}::${questionId}`
  profileId: string;
  questionId: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
  deletedAt: string | null;
}

export interface LearningSyncBundle {
  reviewStates: ReviewStateRecord[];
  studyCollections: StudyCollectionRecord[];
  bookmarks: BookmarkRecord[];
  questionNotes: QuestionNoteRecord[];
}

export interface LearningSyncExchangeResponse {
  serverNodeId: string;
  serverTime: string;
  remoteChanges: LearningSyncBundle;
  stats: {
    receivedCount: number;
    acceptedOnServer: number;
    sentToClient: number;
  };
}

