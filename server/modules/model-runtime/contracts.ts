import type { ModelPipeline, ModelUsage } from "../../../shared/contracts/conversation";

export type ModelPromptMessage = {
  role: "user" | "assistant";
  content: string;
};

export type ModelCompletionRequest = {
  pipeline: ModelPipeline;
  continuityKey: string;
  system: string;
  stableCharacterContext: Record<string, unknown>;
  history: ModelPromptMessage[];
  tailContext: Record<string, unknown>;
  outputContract: Record<string, unknown>;
  temperature: number;
  maxTokens: number;
};

export type ModelCompletionResult = {
  content: string;
  usage: ModelUsage;
};

export type ModelGatewayDescription = {
  available: boolean;
  provider: string;
  model: string;
};

export type ModelCompletionOptions = {
  signal?: AbortSignal;
  onTextDelta?: (delta: string, accumulated: string) => void;
};

export interface ModelGateway {
  describe(pipeline?: ModelPipeline): ModelGatewayDescription;
  complete(request: ModelCompletionRequest, options?: ModelCompletionOptions): Promise<ModelCompletionResult>;
}

export class ModelGatewayError extends Error {
  public constructor(public readonly code: string, message: string) {
    super(message);
    this.name = "ModelGatewayError";
  }
}
