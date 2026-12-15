export const CURRENT_SCHEMA_VERSION = 2;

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
  Easy = 'آسان',
  Medium = 'متوسط',
  Hard = 'دشوار',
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

export interface KnowledgeQuestion {
  id: string;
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
  category: QuestionCategory;
  questionText: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
  sourceName: string;
  sourceUrl?: string;
  curatedBy?: string;
  difficulty: DifficultyLevel;
  origin?: QuestionOrigin;
}

export interface UserKnowledgeMeta {
  id: 'primary';
  schemaVersion: number;
  deviceId: string;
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
  meta: UserKnowledgeMeta;
  questions: KnowledgeQuestion[];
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
