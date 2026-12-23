import {
  AnswerRecord,
  KnowledgeBackupPayload,
  KnowledgeQuestion,
  LocalBackupSnapshot,
  NewQuestionInput,
  SyncExchangeResponse,
  SyncNodeInfo,
  UserKnowledgeMeta,
} from '../types/knowledge';

/**
 * Abstract repository contract for DanaNama persistence.
 * Decouples UI/domain workflows from the underlying storage engine (IndexedDB, SQLite, REST, etc.),
 * enabling seamless future system upgrades and networked drivers.
 */
export interface IKnowledgeRepository {
  initialize(): Promise<{questions: KnowledgeQuestion[]; meta: UserKnowledgeMeta}>;
  getActiveQuestions(): Promise<KnowledgeQuestion[]>;
  getAllQuestionsForSync(): Promise<KnowledgeQuestion[]>;
  getMeta(): Promise<UserKnowledgeMeta>;
  updateMeta(patch: Partial<UserKnowledgeMeta>): Promise<UserKnowledgeMeta>;
  incrementShown(questionId: string): Promise<KnowledgeQuestion | null>;
  recordAnswer(
    questionId: string,
    selectedIndex: number
  ): Promise<{question: KnowledgeQuestion; meta: UserKnowledgeMeta; answerRecord: AnswerRecord}>;
  addQuestions(
    inputs: NewQuestionInput[],
    options?: {skipSimilar?: boolean}
  ): Promise<{added: KnowledgeQuestion[]; skippedDuplicates: number; skippedSimilar?: number}>;
  correctQuestion(
    updated: KnowledgeQuestion,
    recalculatePastAnswers?: boolean
  ): Promise<{question: KnowledgeQuestion; meta: UserKnowledgeMeta}>;
  mergeDuplicateQuestions(
    keepId: string,
    duplicateIds: string[]
  ): Promise<{kept: KnowledgeQuestion; removedCount: number}>;
  softDeleteQuestion(questionId: string): Promise<void>;
  exportBackup(): Promise<KnowledgeBackupPayload>;
  restoreBackup(
    payload: KnowledgeBackupPayload,
    strategy: 'merge' | 'replace'
  ): Promise<{added: number; merged: number; total: number; safetySnapshotId?: string}>;
  listLocalSnapshots(): Promise<LocalBackupSnapshot[]>;
  createLocalSnapshot(
    label?: string,
    reason?: 'manual' | 'auto-pre-restore'
  ): Promise<LocalBackupSnapshot>;
  deleteLocalSnapshot(snapshotId: string): Promise<void>;
}

/**
 * Abstract network synchronization contract for client-server or LAN multi-device sync.
 */
export interface INetworkSyncTransport {
  ping(baseUrl?: string): Promise<SyncNodeInfo>;
  exchange(
    params: {
      deviceId: string;
      since: string | null;
      changes: KnowledgeQuestion[];
    },
    baseUrl?: string
  ): Promise<SyncExchangeResponse>;
}
