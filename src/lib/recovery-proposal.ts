import { z } from "zod";
import { askLuna } from "./luna.ts";

const proposal = z.object({
  diagnosis: z.string().min(1).max(700),
  recovery: z.string().min(1).max(700),
  replacement: z.string().min(1).max(12_000).nullable(),
});

export async function generateProposal(instructions: string, input: object) {
  const response = await askLuna({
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
