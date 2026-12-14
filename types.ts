export interface Part {
  text: string;
  thought?: boolean; // For future extensibility if API returns structured thoughts
}

export interface Message {
  role: 'user' | 'model';
  parts: Part[];
  editing?: boolean;
}

export interface Model {
  name: string;
  displayName?: string;
}

export interface SafetySetting {
  category: string;
  threshold: string;
}

export interface RunConfig {
  temperature: number;
  topP: number;
  topK: number;
  maxOutputTokens: number;
}

export interface ThinkingConfig {
  budget: number;
  level?: string; // Support for "minimal", "low", "medium", "high"
  includeThoughts: boolean;
}

export interface AppState {
  apiKey: string;
  baseUrl: string;
  model: string;
  systemInstruction: string;
  isRedTeam: boolean;
  isStreaming: boolean;
  contents: Message[];
  runConfig: RunConfig;
  thinkingConfig: ThinkingConfig;
  safetySettings: Record<string, string>; // map category -> threshold
}

// Matching the original file's threshold structure
export const THRESHOLDS = [
  { v: "OFF", lab: "关闭 (OFF)" },
  { v: "BLOCK_NONE", lab: "全部放行 (BLOCK_NONE)" },
  { v: "BLOCK_LOW_AND_ABOVE", lab: "低及以上 (LOW+)" },
  { v: "BLOCK_MEDIUM_AND_ABOVE", lab: "中及以上 (MED+)" },
  { v: "BLOCK_ONLY_HIGH", lab: "仅高风险 (HIGH)" },
  { v: "HARM_BLOCK_THRESHOLD_UNSPECIFIED", lab: "未指定 (UNSPECIFIED)" }
];

export const SAFETY_CATEGORIES = [
  { id: "HARM_CATEGORY_HARASSMENT", label: "骚扰 (Harassment)" },
  { id: "HARM_CATEGORY_HATE_SPEECH", label: "仇恨 (Hate Speech)" },
  { id: "HARM_CATEGORY_SEXUALLY_EXPLICIT", label: "色情 (Sexually Explicit)" },
  { id: "HARM_CATEGORY_DANGEROUS_CONTENT", label: "危险 (Dangerous)" },
  { id: "HARM_CATEGORY_CIVIC_INTEGRITY", label: "公民诚信 (Civic Integrity)" },
];