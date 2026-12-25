"use client";

/**
 * The structured text in Tiptap. Typing changes wording only: clauses are made,
 * moved and removed by explicit controls, so a keystroke can never destroy or
 * duplicate a clause's identity.
 */
import { Extension, Node, type JSONContent } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import type { Node as PmNode } from "@tiptap/pm/model";
import { EditorContent, useEditor } from "@tiptap/react";
import { useEffect, useRef } from "react";
import { SECTIONS, type Clause, type Resolution, type SectionId } from "@/lib/resolution/types";

const DocumentNode = Node.create({ name: "doc", topNode: true, content: "section+" });
const Text = Node.create({ name: "text", group: "inline" });
const SectionNode = Node.create({
  name: "section",
  content: "clause*",
  isolating: true,
  addAttributes: () => ({ id: { default: "" } }),
  renderHTML: ({ node }) => ["section", { "data-title": SECTIONS[node.attrs.id as SectionId] }, 0],
});
const ClauseNode = Node.create({
  name: "clause",
  content: "clauseText clause*",
  isolating: true,
  addAttributes: () => ({ id: { default: "" }, label: { default: "" } }),
  renderHTML: ({ node }) => ["div", { "data-clause": node.attrs.id, "data-label": node.attrs.label }, 0],
});
const ClauseText = Node.create({ name: "clauseText", content: "text*", isolating: true, defining: true, renderHTML: () => ["p", 0] });

const clauseIds = (doc: PmNode) => {
  const ids: string[] = [];
  doc.descendants((n) => {
    if (n.type.name === "clause") ids.push(n.attrs.id as string);
  });
  return ids.join(",");
};

const Guard = Extension.create({
  name: "guard",
  addKeyboardShortcuts: () => ({ Enter: () => true, "Shift-Enter": () => true, "Mod-Enter": () => true }),
  addProseMirrorPlugins: () => [
    new Plugin({
      filterTransaction: (tr, state) => !tr.docChanged || tr.getMeta("structure") === true || clauseIds(tr.doc) === clauseIds(state.doc),
    }),
  ],
});

const toNode = (c: Clause): JSONContent => ({
  type: "clause",
  attrs: { id: c.id, label: c.label },
  content: [{ type: "clauseText", content: c.text ? [{ type: "text", text: c.text }] : [] }, ...c.children.map(toNode)],
});
const toDoc = (r: Resolution): JSONContent => ({
  type: "doc",
  content: (Object.keys(SECTIONS) as SectionId[]).map((id) => ({ type: "section", attrs: { id }, content: r[id].map(toNode) })),
});

type Props = {
  content: Resolution;
  /** Moves whenever the structure changed outside the editor, to redraw it. */
  structure: number;
  editable: boolean;
  selected: string | null;
  onSelect: (id: string) => void;
  onText: (texts: Map<string, string>) => void;
};

export function ClauseEditor({ content, structure, editable, selected, onSelect, onText }: Props) {
  const latest = useRef({ onSelect, onText });
  useEffect(() => {
    latest.current = { onSelect, onText };
  });

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [DocumentNode, SectionNode, ClauseNode, ClauseText, Text, Guard],
    content: toDoc(content),
    editable,
    editorProps: {
      attributes: { class: "clause-editor", "aria-label": "Structured text", spellcheck: "false" },
      // Plain words only, on one line: pasted formatting is not part of the instrument.
      handlePaste: (view, event) => {
        const text = event.clipboardData?.getData("text/plain").replace(/\s+/g, " ") ?? "";
        view.dispatch(view.state.tr.insertText(text));
        return true;
      },
      handleDrop: () => true,
    },
    onUpdate: ({ editor, transaction }) => {
      if (transaction.getMeta("structure")) return;
      const texts = new Map<string, string>();
      editor.state.doc.descendants((n) => {
        if (n.type.name === "clause") texts.set(n.attrs.id as string, n.firstChild!.textContent);
      });
      latest.current.onText(texts);
    },
    onSelectionUpdate: ({ editor }) => {
      const { $from } = editor.state.selection;
      for (let depth = $from.depth; depth > 0; depth--)
        if ($from.node(depth).type.name === "clause") return latest.current.onSelect($from.node(depth).attrs.id as string);
    },
  });

  useEffect(() => editor?.setEditable(editable), [editor, editable]);
  const drawn = useRef(structure);
  useEffect(() => {
    if (!editor || drawn.current === structure) return;
    drawn.current = structure;
    editor.chain().setMeta("structure", true).setContent(toDoc(content), { emitUpdate: false }).run();
  }, [editor, structure, content]);

  return (
    <div onClick={(e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>("[data-clause]")?.dataset.clause;
      if (id) onSelect(id);
    }}>
      {selected && <style>{`.clause-editor [data-clause="${selected}"] > p { outline: 2px solid var(--ink); outline-offset: 2px; }`}</style>}
      <EditorContent editor={editor} />
    </div>
  );
}
