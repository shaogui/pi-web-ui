import type { CanvasRunInput } from "../protocol.js";

export function formatCanvasRunInput(input: CanvasRunInput | undefined): string {
	if (!input) return "";
	const lines = ["[Trigger input]", `Source: ${input.source}`];
	if (input.triggerId) lines.push(`Trigger: ${input.triggerId}`);
	if (input.eventId) lines.push(`Event: ${input.eventId}`);
	if (input.text) lines.push(input.text);
	if (input.data && Object.keys(input.data).length > 0) lines.push(`Data: ${JSON.stringify(input.data)}`);
	if (input.files?.length) lines.push(`Files:\n${input.files.map((file) => `- ${file.path}`).join("\n")}`);
	return lines.join("\n");
}
