export type MessageRole = "user" | "assistant";
export type DeliveryStatus = "queued" | "sent";
export type InboxDelivery = "steer" | "queue";

export interface SessionInboxItem {
  id: string;
  sessionId: string;
  payload: Record<string, unknown>;
  delivery: InboxDelivery;
  createdAt: number;
}

export interface TextPart {
  type: "text";
  text: string;
}

export interface ReasoningPart {
  type: "reasoning";
  text: string;
  done?: boolean;
}

export type ToolStatus = "pending" | "running" | "completed" | "error" | "denied";

export interface ToolPart {
  type: "tool";
  callId: string;
  name: string;
  input: unknown;
  status: ToolStatus;
  output?: string;
  error?: string;
  title?: string;
  startedAt?: number;
  endedAt?: number;
  metadata?: Record<string, unknown>;
}

export interface FilePart {
  type: "file";
  path: string;
  content?: string;
  truncated?: boolean;
  lineRange?: { startLine: number; endLine?: number; totalLines?: number };
  error?: string;
}

export interface ImagePart {
  type: "image";
  mediaType: string;
  data: string;
  path?: string;
  bytes?: number;
}

export type Part = TextPart | ReasoningPart | ToolPart | FilePart | ImagePart;

export interface Usage {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
}

export interface PromptMention {
  start: number;
  end: number;
  text: string;
}

export interface SessionFileAttachment {
  uri: string;
  name?: string;
  description?: string;
  source?: { type: "inline" } | { type: "uri"; uri: string };
  mention?: PromptMention;
}

export interface SessionAgentAttachment {
  name: string;
  mention?: PromptMention;
}

export interface SessionSkillAttachment {
  id: string;
  mention?: PromptMention;
}

export interface SessionMessage {
  id: string;
  sessionId: string;
  role: MessageRole;
  agent?: string;
  model?: string;
  parts: Part[];
  text?: string;
  createdAt: number;
  completedAt?: number;
  deliveryStatus?: DeliveryStatus;
  files?: SessionFileAttachment[];
  agents?: SessionAgentAttachment[];
  skills?: SessionSkillAttachment[];
  metadata?: Record<string, unknown>;
  error?: string;
  usage?: Usage;
}

export interface GoalState { objective: string; status: "active" | "paused" | "complete"; reason?: string; createdAt: number; updatedAt: number; }

export type TodoStatus = "pending" | "in_progress" | "completed" | "cancelled";

export interface TodoItem {
  content: string;
  status: TodoStatus;
  priority?: "high" | "medium" | "low";
}

export interface Session {
  id: string;
  parentId?: string;
  title: string;
  directory: string;
  agent?: string;
  model?: string;
  summary?: string;
  todo?: TodoItem[];
  createdAt: number;
  updatedAt: number;
}

export interface SessionListOptions {
  directory?: string;
  allDirectories?: boolean;
  limit?: number;
  search?: string;
}

export function messageText(message: SessionMessage): string {
  return message.parts
    .map((part) => {
      if (part.type === "text") return part.text;
      if (part.type === "reasoning") return part.text;
      return "";
    })
    .join("\n")
    .trim();
}
