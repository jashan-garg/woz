import OpenAI from "openai";
import { agentModel, required } from "./config.ts";

type Request = Pick<OpenAI.Responses.ResponseCreateParamsNonStreaming, "input" | "instructions" | "max_output_tokens" | "text" | "reasoning">;

export function askLuna(request: Request, timeout = 35_000) {
  const client = new OpenAI({ apiKey: required("OPENAI_API_KEY"), timeout, maxRetries: 0 });
  return client.responses.create({
    reasoning: { effort: "medium" },
    ...request,
    model: agentModel,
    store: false,
  });
}
