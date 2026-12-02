import React, { useMemo } from "react";
import { fromMarkdown } from "mdast-util-from-markdown";

import { gfm } from "micromark-extension-gfm";
import { gfmFromMarkdown } from "mdast-util-gfm";

const options = { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] };

// React escapes text; raw HTML is never inserted into the document.
function safeUrl(value, baseUrl) {
  try {
    const url = new URL(value, baseUrl);
    return ["https:", "http:", "mailto:"].includes(url.protocol)
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

export default function Markdown({ children = "", baseUrl }) {
  const tree = useMemo(() => fromMarkdown(children, options), [children]);
  const definitions = new Map();
  function collect(node) {
    if (node.type === "definition" && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node);
    }
    node.children?.forEach(collect);
  }
  collect(tree);
  function render(node, key) {
    const content = node.children?.map((child, index) => render(child, index));
    const props = { key };
    switch (node.type) {
      case "root":
        return content;
      case "text":
        return node.value;
      case "paragraph":
        return <p {...props}>{content}</p>;
      case "heading":
        return React.createElement(`h${node.depth}`, props, content);
      case "footnoteReference":
        return <sup {...props}>[{node.label ?? node.identifier}]</sup>;
      case "footnoteDefinition":
        return (
          <aside {...props}>
            <strong>[{node.label ?? node.identifier}]</strong>
            {content}
          </aside>
        );
      case "delete":
        return <del {...props}>{content}</del>;
      case "table": {
        const rows = node.children.map((row, rowIndex) => {
          const Cell = rowIndex === 0 ? "th" : "td";
          return (
            <tr key={rowIndex}>
              {node.align.map((align, i) => (
                <Cell key={i} style={{ textAlign: align || undefined }}>
                  {row.children[i]?.children.map(render)}
                </Cell>
              ))}
            </tr>
          );
        });
        return (
          <div {...props} className="pr-markdown-table">
            <table>
              <thead>{rows[0]}</thead>
              <tbody>{rows.slice(1)}</tbody>
            </table>
          </div>
        );
      }
      case "strong":
        return <strong {...props}>{content}</strong>;
      case "emphasis":
        return <em {...props}>{content}</em>;
      case "inlineCode":
        return <code {...props}>{node.value}</code>;
      case "code":
        return (
          <pre {...props}>
            <code>{node.value}</code>
          </pre>
        );
      case "blockquote":
        return <blockquote {...props}>{content}</blockquote>;
      case "list":
        return node.ordered ? (
          <ol {...props} start={node.start}>
            {content}
          </ol>
        ) : (
          <ul {...props}>{content}</ul>
        );
      case "listItem":
        return (
          <li {...props}>
            {typeof node.checked === "boolean" && (
              <input
                type="checkbox"
                checked={node.checked}
                disabled
                aria-label={node.checked ? "完了" : "未完了"}
              />
            )}
            {content}
          </li>
        );
      case "break":
        return <br {...props} />;
      case "thematicBreak":
        return <hr {...props} />;
      case "link":
      case "linkReference": {
        const target =
          node.type === "link" ? node : definitions.get(node.identifier);
        const href = safeUrl(target?.url, baseUrl);
        return href ? (
          <a
            {...props}
            href={href}
            title={target?.title}
            target="_blank"
            rel="noreferrer"
          >
            {content}
          </a>
        ) : (
          <span {...props}>{content}</span>
        );
      }
      case "image":
      case "imageReference":
        return <span {...props}>{node.alt}</span>;
      case "html":
        return node.value.startsWith("<!--") ? null : node.value;
      case "definition":
        return null;
      default:
        return content || node.value || null;
    }
  }
  return <div className="pr-markdown">{render(tree)}</div>;
}
