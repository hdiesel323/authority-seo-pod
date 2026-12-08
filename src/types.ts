export interface PodConfig {
  id: string;
  name: string;
  role: string;
  lob: string;
  capabilities: string[];
  hubUrl: string;
  /** Bearer credential for the Factory Hub gate (FACTORY_HUB_TOKEN). */
  hubToken?: string;
  apiKey?: string;
  port?: number;
  /** Orrery base URL (ORRERY_URL); a service binding is preferred when present. */
  orreryUrl?: string;
  /**
   * Extra hosts (ORRERY_ALLOWED_HOSTS; "*.example.com" allowed) trusted to receive
   * the hub bearer over HTTPS when ORRERY_URL is used instead of the binding.
   */
  orreryAllowedHosts?: string[];
}

export type TaskStatus = "pending" | "running" | "completed" | "failed";

export interface TaskRecord<TSpec = any, TResult = any> {
  id: number;
  taskId: string;
  topic: string;
  source: string;
  spec: TSpec;
  status: TaskStatus;
  result?: TResult;
  errorMessage?: string;
  createdAt: number;
  updatedAt: number;
}

export interface HandlerContext {
  podConfig: PodConfig;
  now: number;
  publishEvent: (topic: string, toPod: string, payload: any) => Promise<void>;
  /** Cloudflare service binding to Orrery (env.ORRERY), when deployed as a Worker. */
  orreryBinding?: { fetch: typeof fetch };
  /** Worker env, for secrets such as SERPER_API_KEY, EXA_API_KEY, INDEXNOW_KEY. */
  env?: Record<string, any>;
}

export interface TaskHandler<TSpec = any, TResult = any> {
  name: string;
  canHandle(topic: string, spec: TSpec): boolean;
  handle(task: TaskRecord<TSpec>, context: HandlerContext): Promise<TResult>;
}

export interface TincanEnvelope<T = any> {
  id: string;
  topic: string;
  fromPod: string;
  toPod: string;
  payload: T;
  status: "pending" | "delivered" | "acknowledged";
  createdAt: number;
  deliveredAt?: number;
}
