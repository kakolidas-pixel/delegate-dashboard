/**
 * The one rich-text format of crisis documents: a small, closed set of nodes.
 * No HTML, links, images or styles exist in it, so what is stored can be drawn
 * without trusting whoever wrote it.
 */
import { z } from "zod";

export const MAX_TEXT = 20_000;

const Text = z.strictObject({
  type: z.literal("text"),
  text: z.string().min(1).max(MAX_TEXT),
  marks: z.array(z.strictObject({ type: z.enum(["bold", "italic"]) })).max(2).optional(),
});
const inline = z.array(Text).max(2000).optional();
const Paragraph = z.strictObject({ type: z.literal("paragraph"), content: inline });
const Heading = z.strictObject({ type: z.literal("heading"), content: inline });

export type List = { type: "bulletList" | "orderedList"; content: { type: "listItem"; content: (z.output<typeof Paragraph> | List)[] }[] };
const listAt = (depth: number): z.ZodType<List> =>
  z.strictObject({
    type: z.enum(["bulletList", "orderedList"]),
    content: z
      .array(z.strictObject({ type: z.literal("listItem"), content: z.array(depth > 1 ? z.union([Paragraph, listAt(depth - 1)]) : Paragraph).min(1).max(50) }))
      .min(1)
      .max(200),
  });

export const RichText = z.strictObject({ type: z.literal("doc"), content: z.array(z.union([Paragraph, Heading, listAt(4)])).max(1000) });
export type RichText = z.output<typeof RichText>;
export type Block = RichText["content"][number];

export const emptyText = (): RichText => ({ type: "doc", content: [{ type: "paragraph" }] });

/** The words alone, one block to a line. */
export function plainText(value: RichText): string {
  const lines: string[] = [];
  const walk = (block: Block, lead: string) => {
    if (block.type === "paragraph" || block.type === "heading") return void lines.push(lead + (block.content ?? []).map((t) => t.text).join(""));
    block.content.forEach((item, i) => {
      const mark = block.type === "orderedList" ? `${i + 1}. ` : "- ";
      item.content.forEach((child, n) => walk(child, n === 0 && child.type === "paragraph" ? lead + mark : `${lead}  `));
    });
  };
  for (const block of value.content) walk(block, "");
  return lines.join("\n").trim();
}
