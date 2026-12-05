/**
 * Chaldi IPC contract. There is deliberately no provider/key configuration here:
 * every model call is made by the authenticated Chald Friends server, which owns
 * the key, the prompt and the per-account quota.
 */

export type AiRole = 'user' | 'assistant' | 'tool';

export interface AiToolCall {
  id: string;
  name: string;
  arguments: string; // JSON string
}

export interface AiMessage {
  id: string;
  role: AiRole;
  content: string;
  /** tool calls requested by the assistant */
  toolCalls?: AiToolCall[];
  /** for role=tool */
  toolCallId?: string;
  toolName?: string;
  /** unix ms */
  at: number;
}

export interface AiChatRequest {
  messages: {
    role: AiRole;
    content: string;
    toolCalls?: AiToolCall[];
    toolCallId?: string;
    toolName?: string;
  }[];
}

/** A launcher plugin created by Chaldi's create_launcher_plugin tool, installed by the renderer. */
export interface AiPluginCreatedEvent {
  id: string;
  name: string;
  files: Record<string, string>;
}

export interface AiChatStep {
  content: string;
  toolCalls: AiToolCall[];
  toolResults: { toolCallId: string; name: string; result: string }[];
  finalContent?: string;
}

/** A question with clickable answers that the agent puts to the user (tool `ask_user`). */
export interface AiPoll {
  id: string;
  question: string;
  options: string[];
  multiple: boolean;
}

/** Per-account quota as reported by /chaldfriends/v1/ai/status (and every chat reply). */
export interface AiLimit {
  enabled: boolean;
  limit: number;
  remaining: number;
  resetInSec: number;
  /** Moderation block reported by /ai/status. -1 closeRemainingSec = until admin unblocks. */
  sessionClosed?: boolean;
  closeRemainingSec?: number;
  /** Admin granted unlimited Chaldi requests: limit/remaining are -1 and no quota is charged. */
  unlimited?: boolean;
  /** Temporary grant window (epoch seconds). 0/absent = no limit. */
  unlimitedGranted?: boolean;
  unlimitedFrom?: number;
  unlimitedUntil?: number;
  unlimitedPermanent?: boolean;
  /** Special creator status; moderation is disabled for this account. */
  creater?: boolean;
  title?: string;
  /** Chaldi moderation: soft self-correction -> warning feedback -> closed session. */
  warningActive?: boolean;
  warningsCount?: number;
  /** -1 = no automatic expiry; 0 = no active warning. */
  warningExpiresSec?: number;
  selfCorrectionActive?: boolean;
  selfCorrectionsCount?: number;
  selfCorrectionExpiresSec?: number;
  moderationStage?: 'selfCorrection' | 'warning' | 'ban';
  moderationReason?: string;
  moderationDetails?: string;
}

export interface AiChatResponse {
  steps: AiChatStep[];
  reply: string;
  poll?: AiPoll;
  /** server-issued id that binds all tool rounds of this turn to the signed-in account */
  turnId?: string | null;
  limit: number | null;
  remaining: number | null;
  resetInSec: number | null;
  sessionClosed?: boolean;
  closeRemainingSec?: number;
  unlimited?: boolean;
  unlimitedGranted?: boolean;
  unlimitedFrom?: number;
  unlimitedUntil?: number;
  unlimitedPermanent?: boolean;
  creater?: boolean;
  title?: string;
  warningActive?: boolean;
  warningsCount?: number;
  warningExpiresSec?: number;
  selfCorrectionActive?: boolean;
  selfCorrectionsCount?: number;
  selfCorrectionExpiresSec?: number;
  moderationStage?: 'selfCorrection' | 'warning' | 'ban';
  moderationReason?: string;
  moderationDetails?: string;
}

/** Live agent step for the UI (tool start / tool result / streamed text). */
export type AiProgressKind = 'thinking' | 'tool_start' | 'tool_result' | 'text' | 'delta' | 'retract';

export interface AiProgressEvent {
  kind: AiProgressKind;
  /** Russian label for the UI, e.g. «Ищу моды» */
  label?: string;
  toolName?: string;
  toolCallId?: string;
  /** short or full payload (tool args / result / assistant text) */
  detail?: string;
  /** id of the streaming assistant bubble (`delta` / `text` / `retract`) */
  id?: string;
  /** `text` finalizes a bubble that was filled by `delta` events */
  streamed?: boolean;
}

/** Server-planned mod set shown as a live "ambient" card in the chat. */
export interface AiModPlanDependency {
  projectId: string;
  title: string;
  versionId?: string | null;
  source?: 'modrinth' | 'curseforge';
  modId?: string | null;
  fileId?: string | null;
}

export interface AiModPlanItem {
  projectId: string;
  /** Both sources can appear in one plan; Modrinth is the default for old cards. */
  source?: 'modrinth' | 'curseforge';
  /** CurseForge numeric project / file ids, resolved by the planner. */
  modId?: string | null;
  fileId?: string | null;
  slug?: string;
  title: string;
  iconUrl?: string | null;
  iconDataUrl?: string | null;
  /** why the AI picked this mod (falls back to the Modrinth description while planning) */
  reason: string;
  summary?: string;
  versionId?: string | null;
  mcVersion?: string;
  loader?: string;
  /** planned → explained → installing → installed | failed */
  phase: 'planned' | 'explained' | 'installing' | 'installed' | 'failed';
  dependencies: AiModPlanDependency[];
  progressLabel?: string;
  fraction?: number | null;
  files?: string[];
}

export interface AiModPlanCard {
  id: string;
  request: string;
  status: 'planning' | 'ready' | 'installing' | 'installed' | 'error' | 'stopped';
  summary: string;
  statusText: string;
  /** aggregate install progress, emitted by the single `modpack:ai-plan:{instance}` operation */
  installFraction?: number | null;
  mcVersion: string;
  loader: string;
  instanceId?: string | null;
  instanceName?: string | null;
  error?: string;
  items: AiModPlanItem[];
  /** Files removed from the editable card; disabled when applying back to the source instance. */
  removedFiles?: string[];
}

export interface AiModPlanRequest {
  message: string;
  mcVersion?: string | null;
  loader?: string | null;
}

export interface AiModPlanResponse {
  ok: boolean;
  /** id of the live card emitted through `ai:modPlanProgress` */
  id?: string;
  turnId?: string | null;
  message: string;
  mcVersion: string;
  loader: string;
  summary: string;
  /** instance name suggested by Chaldi; the user can edit it in the install dialog */
  instanceName?: string;
  items: AiModPlanItem[];
  limit: number | null;
  remaining: number | null;
  resetInSec: number | null;
  unlimited?: boolean;
  unlimitedGranted?: boolean;
  unlimitedFrom?: number;
  unlimitedUntil?: number;
  unlimitedPermanent?: boolean;
  sessionClosed?: boolean;
  warningActive?: boolean;
  selfCorrectionActive?: boolean;
  selfCorrectionsCount?: number;
  selfCorrectionExpiresSec?: number;
}

/** Live progress of a server-side mod plan; emitted until `done` (or `error`). */
export interface AiModPlanProgress {
  id: string;
  kind: 'status' | 'item' | 'done' | 'error';
  /** original user request, so a card created from SSE has a title even via the tool path */
  request?: string;
  text?: string;
  item?: AiModPlanItem;
  error?: string;
  mcVersion?: string;
  loader?: string;
  summary?: string;
  instanceName?: string;
  instanceId?: string | null;
  items?: AiModPlanItem[];
}
