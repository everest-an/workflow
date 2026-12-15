export type RecorderSessionStatus = 'recording' | 'stopped' | 'analyzed' | 'error';

export type RecorderEventType =
  | 'session-start'
  | 'session-stop'
  | 'window'
  | 'click'
  | 'scroll'
  | 'key'
  | 'text-input'
  | 'idle'
  | 'active'
  | 'privacy';

export interface RecorderTarget {
  role?: string;
  name?: string;
  automationId?: string;
  bounds?: [number, number, number, number];
  isPassword?: boolean;
}

export interface RecorderEvent {
  ts: string;
  time: number;
  type: RecorderEventType;
  process?: string;
  window?: string;
  title?: string;
  hwnd?: number;
  x?: number;
  y?: number;
  button?: string;
  direction?: 'up' | 'down';
  key?: string;
  modifiers?: string[];
  redacted?: boolean;
  durationMs?: number;
  target?: RecorderTarget;
  screenshot?: string;
  blocked?: boolean;
}

export interface RecorderSession {
  id: string;
  name: string;
  startedAt: string;
  endedAt?: string;
  status: RecorderSessionStatus;
  platform: string;
  eventCount: number;
  screenshotCount: number;
  blocklist: string[];
  error?: string;
}

export interface RecorderStep {
  index: number;
  ts: string;
  action: 'click' | 'key' | 'text' | 'scroll' | 'window';
  description: string;
  app?: string;
  window?: string;
  target?: RecorderTarget;
  value?: string | null;
  screenshot?: string;
}

export interface RecorderEpisode {
  id: string;
  title: string;
  startTs: string;
  endTs: string;
  durationMs: number;
  app?: string;
  window?: string;
  steps: RecorderStep[];
  templateId?: string;
  templateName?: string;
  confidence: number;
  apps: string[];
}

export interface RecorderWorkflowStep {
  action: 'click' | 'key' | 'text' | 'scroll' | 'window' | 'type' | 'wait' | 'verify' | 'branch';
  description?: string;
  app?: string;
  window?: string;
  target?: RecorderTarget;
  key?: string;
  modifiers?: string[];
  value?: string | null;
  humanApproval?: boolean;
  waitMs?: number;
  verifyText?: string | null;
}

export interface RecorderWorkflow {
  version: 1;
  name: string;
  templateId: string;
  goal?: string;
  preconditions?: string[];
  source: {
    sessionId: string;
    episodeId: string;
    recordedAt: string;
    confidence: number;
  };
  steps: RecorderWorkflowStep[];
  decisions?: Array<{ question: string; branches: string[] }>;
  exceptions?: string[];
  acceptance?: string[];
  automation?: {
    preferred: string;
    risk: string;
    variables: string[];
  };
  humanReplacement?: {
    score: number;
    canAutomate: string[];
    needsHuman: string[];
    reason: string;
  };
  distillEngine?: 'deepseek-flash' | 'rules';
  guardrails: {
    humanApproval: boolean;
    redactPasswords: boolean;
    stopOnUnknownWindow: boolean;
  };
}

export interface RecorderArtifacts {
  sessionId: string;
  episodeId: string;
  title: string;
  sopMarkdown: string;
  workflow: RecorderWorkflow;
  skillMarkdown: string;
  skillSlug: string;
  artifactDir: string;
  distillEngine: 'deepseek-flash' | 'rules';
  distillNote?: string;
  humanReplacementScore?: number;
  goal?: string;
  canAutomate?: string[];
  needsHuman?: string[];
  automation?: {
    preferred: string;
    risk: string;
    variables: string[];
  };
}

export interface RecorderStatus {
  recording: boolean;
  session: RecorderSession | null;
  elapsedMs: number;
  eventCount: number;
}

export interface RecorderStartOptions {
  name?: string;
  blocklist?: string[];
}
