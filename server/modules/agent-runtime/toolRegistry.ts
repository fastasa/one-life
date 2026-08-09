import type { z } from "zod";

export type AgentToolExecutionContext = {
  lifeId: string;
  turnId: string;
};

export type AgentToolExecutionResult = {
  status: "success" | "error";
  content: string;
  details: Record<string, unknown>;
};

export type AgentToolDefinition<TArgs> = {
  name: string;
  brief: string;
  inputSchema: z.ZodType<TArgs>;
  jsonSchema: Record<string, unknown>;
  execute: (args: TArgs, context: AgentToolExecutionContext) => Promise<AgentToolExecutionResult>;
};

export class AgentToolRegistry {
  private readonly definitions = new Map<string, AgentToolDefinition<unknown>>();

  public register<TArgs>(definition: AgentToolDefinition<TArgs>) {
    const name = definition.name.trim();
    if (!name) throw new Error("Agent 工具必须有非空名称");
    if (this.definitions.has(name)) throw new Error(`Agent 工具 ${name} 重复注册`);
    this.definitions.set(name, { ...definition, name } as AgentToolDefinition<unknown>);
  }

  public has(name: string) {
    return this.definitions.has(name.trim());
  }

  public get(name: string) {
    return this.definitions.get(name.trim()) ?? null;
  }

  public list() {
    return [...this.definitions.values()].map((definition) => ({
      name: definition.name,
      brief: definition.brief,
      jsonSchema: definition.jsonSchema,
    }));
  }

  public async execute(name: string, rawArgs: unknown, context: AgentToolExecutionContext) {
    const definition = this.definitions.get(name.trim());
    if (!definition) throw new Error(`Agent 工具 ${name} 没有注册`);
    return definition.execute(definition.inputSchema.parse(rawArgs), context);
  }
}
