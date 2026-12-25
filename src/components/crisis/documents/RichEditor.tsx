"use client";

/** Tiptap limited to the closed set of nodes the server accepts. Anything else pasted in is dropped. */
import { Extension, Mark, Node } from "@tiptap/core";
import { history, redo, undo } from "@tiptap/pm/history";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { useEffect, useRef } from "react";
import type { RichText } from "@/lib/crisis/richtext";
import { Button } from "../../ui";

const DocumentNode = Node.create({ name: "doc", topNode: true, content: "block+" });
const Text = Node.create({ name: "text", group: "inline" });
const Paragraph = Node.create({ name: "paragraph", group: "block", content: "text*", priority: 1000, parseHTML: () => [{ tag: "p" }], renderHTML: () => ["p", 0] });
const Heading = Node.create({ name: "heading", group: "block", content: "text*", defining: true, parseHTML: () => [{ tag: "h1" }, { tag: "h2" }, { tag: "h3" }], renderHTML: () => ["h4", 0] });
const ListItem = Node.create({
  name: "listItem",
  content: "paragraph (paragraph | bulletList | orderedList)*",
  defining: true,
  parseHTML: () => [{ tag: "li" }],
  renderHTML: () => ["li", 0],
  addKeyboardShortcuts() {
    return {
      Enter: () => this.editor.commands.splitListItem(this.name),
      Tab: () => this.editor.commands.sinkListItem(this.name),
      "Shift-Tab": () => this.editor.commands.liftListItem(this.name),
    };
  },
});
const BulletList = Node.create({ name: "bulletList", group: "block", content: "listItem+", parseHTML: () => [{ tag: "ul" }], renderHTML: () => ["ul", 0] });
const OrderedList = Node.create({ name: "orderedList", group: "block", content: "listItem+", parseHTML: () => [{ tag: "ol" }], renderHTML: () => ["ol", 0] });
const Bold = Mark.create({
  name: "bold",
  parseHTML: () => [{ tag: "strong" }, { tag: "b" }],
  renderHTML: () => ["strong", 0],
  addKeyboardShortcuts() {
    return { "Mod-b": () => this.editor.commands.toggleMark(this.name) };
  },
});
const Italic = Mark.create({
  name: "italic",
  parseHTML: () => [{ tag: "em" }, { tag: "i" }],
  renderHTML: () => ["em", 0],
  addKeyboardShortcuts() {
    return { "Mod-i": () => this.editor.commands.toggleMark(this.name) };
  },
});
const History = Extension.create({
  name: "history",
  addProseMirrorPlugins: () => [history()],
  addKeyboardShortcuts() {
    const run = (command: typeof undo) => () => command(this.editor.state, this.editor.view.dispatch);
    return { "Mod-z": run(undo), "Mod-Shift-z": run(redo), "Mod-y": run(redo) };
  },
});

/** Mounted afresh for each document: the content is read once. */
export function RichEditor({ initial, onChange }: { initial: RichText; onChange: (value: RichText) => void }) {
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [DocumentNode, Paragraph, Heading, ListItem, BulletList, OrderedList, Text, Bold, Italic, History],
    content: initial,
    editorProps: { attributes: { class: "rich-editor rich", role: "textbox", "aria-multiline": "true", "aria-label": "Text of the document" } },
    onUpdate: ({ editor }) => latest.current(editor.getJSON() as RichText),
  });
  const on = useEditorState({
    editor,
    selector: ({ editor }) => ({
      bold: editor?.isActive("bold") ?? false,
      italic: editor?.isActive("italic") ?? false,
      heading: editor?.isActive("heading") ?? false,
      bulletList: editor?.isActive("bulletList") ?? false,
      orderedList: editor?.isActive("orderedList") ?? false,
    }),
  });
  const tool = (label: string, active: boolean | undefined, act: () => void) => (
    <Button variant="quiet" aria-pressed={active ?? false} onMouseDown={(e) => e.preventDefault()} onClick={act}>
      {label}
    </Button>
  );
  return (
    <div>
      <div className="row" role="toolbar" aria-label="Formatting">
        {tool("Bold", on?.bold, () => editor?.chain().focus().toggleMark("bold").run())}
        {tool("Italic", on?.italic, () => editor?.chain().focus().toggleMark("italic").run())}
        {tool("Heading", on?.heading, () => editor?.chain().focus().toggleNode("heading", "paragraph").run())}
        {tool("Bullets", on?.bulletList, () => editor?.chain().focus().toggleList("bulletList", "listItem").run())}
        {tool("Numbers", on?.orderedList, () => editor?.chain().focus().toggleList("orderedList", "listItem").run())}
      </div>
      <EditorContent editor={editor} />
    </div>
  );
}
