import OpenAI from "openai";
import { z } from "zod";
import { agentModel, required } from "./config.ts";

const proposal = z.object({
  diagnosis: z.string().min(1).max(700),
  recovery: z.string().min(1).max(700),
  replacement: z.string().min(1).max(12_000).nullable(),
});

export async function generateProposal(instructions: string, input: object) {
  const client = new OpenAI({ apiKey: required("OPENAI_API_KEY"), timeout: 35_000, maxRetries: 0 });
  const response = await client.responses.create({
    model: agentModel,
    reasoning: { effort: "medium" },
    store: false,
    max_output_tokens: 3200,
    instructions,
    input: JSON.stringify(input),
    text: { format: {
      type: "json_schema", name: "incident_recovery_proposal", strict: true,
      schema: {
        type: "object", additionalProperties: false, required: ["diagnosis", "recovery", "replacement"],
        properties: {
          diagnosis: { type: "string" }, recovery: { type: "string" }, replacement: { type: ["string", "null"] },
        },
      },
    } },
  });
  return proposal.parse(JSON.parse(response.output_text));
}
