export enum QuestionCategory {
  History = 'تاریخ و تمدن',
  ScienceTech = 'علوم و فناوری',
  Geography = 'جغرافیا و ملل',
  LiteratureArt = 'ادبیات و هنر',
  Astronomy = 'نجوم و فضا',
  NatureBiology = 'طبیعت و زیست‌شناسی',
  EconomySociety = 'اقتصاد و جامعه',
  SportsCulture = 'ورزش و فرهنگ عمومی',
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
}

export enum CurationMethod {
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
  totalScore: number;
  currentStreak: number;
  bestStreak: number;
  totalAnswered: number;
  totalCorrect: number;
  autoCurateEnabled: boolean;
  autoCurateIntervalHours: number;
  lastAutoCurateAt: string | null;
  preferredMode: QuizSelectionMode;
}

export interface KnowledgeBackupPayload {
  schemaVersion: number;
  exportedAt: string;
  appName: string;
  meta: UserKnowledgeMeta;
  questions: KnowledgeQuestion[];
}
