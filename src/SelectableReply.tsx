import { createRef, PureComponent, type ReactNode } from "react";

type Props = { messageId: string; children: ReactNode };
type Point = { node?: Node; offset: number };
type Snapshot = { start: Point; end: Point; backwards: boolean; text: string };

function savePoint(root: HTMLElement, node: Node, offset: number): Point {
  if (!root.contains(node)) return { node, offset }; // a selection spanning messages
  const prefix = root.ownerDocument.createRange();
  prefix.selectNodeContents(root);
  prefix.setEnd(node, offset);
  return { offset: prefix.toString().length };
}

function findPoint(root: HTMLElement, { node, offset }: Point): [Node, number] | null {
  if (node) {
    const length = node instanceof CharacterData ? node.length : node.childNodes.length;
    return node.isConnected && offset <= length ? [node, offset] : null;
  }
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode() as Text | null; text; text = walker.nextNode() as Text | null) {
    if (offset <= text.length) return [text, offset];
    offset -= text.length;
  }
  return null;
}

// React may replace an entire Text value or split it into Markdown nodes
// when a delta arrives. Remember only an actual selection in this reply,
// immediately before that DOM change. No polling or selectionchange listener.
export class SelectableReply extends PureComponent<Props, object, Snapshot | null> {
  private readonly content = createRef<HTMLDivElement>();

  getSnapshotBeforeUpdate(previous: Props): Snapshot | null {
    const root = this.content.current, selection = root?.ownerDocument.getSelection();
    if (!root || previous.messageId !== this.props.messageId || !selection || selection.isCollapsed ||
        selection.rangeCount !== 1 || !(root.contains(selection.anchorNode) || root.contains(selection.focusNode))) return null;
    const range = selection.getRangeAt(0), text = range.toString();
    return text ? {
      start: savePoint(root, range.startContainer, range.startOffset),
      end: savePoint(root, range.endContainer, range.endOffset),
      backwards: selection.anchorNode !== range.startContainer || selection.anchorOffset !== range.startOffset,
      text
    } : null;
  }

  componentDidUpdate(_previous: Props, _state: object, saved: Snapshot | null) {
    if (!saved) return;
    const root = this.content.current!, selection = root.ownerDocument.getSelection();
    if (!selection || (selection.rangeCount && selection.getRangeAt(0).toString() === saved.text)) return;
    const start = findPoint(root, saved.start), end = findPoint(root, saved.end);
    if (!start || !end) return;
    const check = root.ownerDocument.createRange();
    check.setStart(...start); check.setEnd(...end);
    if (check.toString() !== saved.text) return; // the selected passage itself was edited
    const [anchor, focus] = saved.backwards ? [end, start] : [start, end];
    selection.setBaseAndExtent(...anchor, ...focus);
  }

  render() {
    return <div ref={this.content} className="message-content">{this.props.children}</div>;
  }
}
