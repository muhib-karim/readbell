export type Severity = 'high' | 'medium' | 'low';
export type Confidence = 'high' | 'medium' | 'low';

export type FindingCategory =
  | 'functional'
  | 'a11y'
  | 'layout'
  | 'i18n-rtl'
  | 'network'
  | 'parity'
  | 'onboarding'
  | 'ux';

export interface Finding {
  id: string;
  surface: string;
  persona: string;
  category: FindingCategory;
  severity: Severity;
  confidence: Confidence;
  title: string;
  detail: string;
  evidence?: string;
  repro?: string;
}

export interface JourneyResult {
  name: string;
  passed: boolean;
  duration_ms: number;
  notes?: string;
}

export interface WebPersonaReport {
  kind: 'web';
  persona_id: string;
  browser: 'chromium' | 'firefox' | 'webkit';
  viewport: { width: number; height: number };
  color_scheme: 'light' | 'dark';
  locale: string;
  dir: 'ltr' | 'rtl';
  text_scale_pct: number;
  reduced_motion: 'reduce' | 'no-preference';
  degraded_network: boolean;
  completed: boolean;
  journeys: JourneyResult[];
  findings: Finding[];
  console_errors: string[];
  page_errors: string[];
  failed_local_requests: string[];
  screenshots: string[];
  duration_ms: number;
}

export interface RuntimeParitySnapshot {
  mcp_tools: string[];
  llms_discoverable: boolean;
  skill_discoverable: boolean;
  gif_status: number;
  gif_bytes_length: number;
  gif_cache_control: string;
  click_redirect_status: number;
  click_redirect_location: string;
  human_only_classifications: string[];
  all_classifications: string[];
  webhook_events_received: string[];
  webhook_signatures_valid: boolean;
  replied_cancelled_timeout: boolean;
  ssrf_blocked_in_prod: boolean;
  error_status_codes: {
    unauthorized_track: number;
    bad_json_track: number;
    bad_telegram_alert: number;
    mcp_parse_error_code: number;
    mcp_unknown_tool_code: number;
  };
}

export interface RuntimeAgentReport {
  kind: 'runtime';
  runtime: string;
  mode?: 'self-hosted' | 'hosted-public';
  base_url: string;
  completed: boolean;
  journeys: JourneyResult[];
  findings: Finding[];
  parity: RuntimeParitySnapshot | null;
  duration_ms: number;
}
