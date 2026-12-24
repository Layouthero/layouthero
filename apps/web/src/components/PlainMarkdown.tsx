import * as React from "react";

/** `code` and **bold** inside a line; everything else is plain text (React escapes it). */
function inline(text: string): React.ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part, index) =>
    part.startsWith("`") && part.length > 2 ? <code key={index}>{part.slice(1, -1)}</code>
    : part.startsWith("**") && part.length > 4 ? <strong key={index}>{part.slice(2, -2)}</strong>
    : part,
  );
}

const cells = (row: string) => row.split("|").slice(1, -1).map((cell) => cell.trim());

/**
 * The small Markdown subset of our own bundled texts: headings, paragraphs, lists and tables.
 * Not for user or imported content. Headings start at `headingLevel`.
 */
export function PlainMarkdown({ text, headingLevel = 3 }: { text: string; headingLevel?: number }) {
  return (
    <>
      {text.trim().split(/\n{2,}/).map((block, index) => {
        const lines = block.split("\n");
        const first = lines[0] ?? "";
        const heading = /^(#+) (.*)$/.exec(first);
        if (heading) {
          return React.createElement(`h${Math.min(6, headingLevel + heading[1]!.length - 1)}`, { key: index }, inline(heading[2]!));
        }
        if (/^- /.test(first)) {
          return <ul key={index}>{lines.map((line, i) => <li key={i}>{inline(line.replace(/^- /, ""))}</li>)}</ul>;
        }
        if (/^\d+\. /.test(first)) {
          return <ol key={index}>{lines.map((line, i) => <li key={i}>{inline(line.replace(/^\d+\. /, ""))}</li>)}</ol>;
        }
        if (first.startsWith("|")) {
          return (
            <table key={index} className="lh-doc-table">
              <thead><tr>{cells(first).map((cell, i) => <th key={i} scope="col">{inline(cell)}</th>)}</tr></thead>
              <tbody>
                {lines.slice(2).map((row, r) => <tr key={r}>{cells(row).map((cell, i) => <td key={i}>{inline(cell)}</td>)}</tr>)}
              </tbody>
            </table>
          );
        }
        return <p key={index}>{inline(lines.join(" "))}</p>;
      })}
    </>
  );
}
