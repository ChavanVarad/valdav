import React from "react";

interface MarkdownPreviewProps {
  markdown: string;
  compact?: boolean;
  className?: string;
}

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const regex =
    /(\*\*[^*]+\*\*|~~[^~]+~~|`[^`]+`|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={key++} className="font-semibold text-ink">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      nodes.push(
        <del key={key++} className="text-ink-faint">
          {token.slice(2, -2)}
        </del>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={key++}
          className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[0.85em] text-ink"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={key++} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith("[")) {
      const m = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (m) {
        nodes.push(
          <a
            key={key++}
            href={m[2]}
            target="_blank"
            rel="noreferrer"
            className="text-accent underline underline-offset-2"
            onClick={(e) => e.stopPropagation()}
          >
            {m[1]}
          </a>
        );
      } else {
        nodes.push(token);
      }
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export function MarkdownPreview({
  markdown,
  compact = false,
  className = "",
}: MarkdownPreviewProps) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const visibleLines = compact ? lines.slice(0, 6) : lines;

  let inCode = false;
  const elements: React.ReactNode[] = [];
  let codeBuffer: string[] = [];

  visibleLines.forEach((line, idx) => {
    if (line.trim().startsWith("```")) {
      if (inCode) {
        elements.push(
          <pre
            key={`code-${idx}`}
            className="my-2 overflow-x-auto rounded-lg border border-border bg-surface-2 p-3 font-mono text-xs text-ink"
          >
            {codeBuffer.join("\n")}
          </pre>
        );
        codeBuffer = [];
        inCode = false;
      } else {
        inCode = true;
      }
      return;
    }

    if (inCode) {
      codeBuffer.push(line);
      return;
    }

    if (!line.trim()) {
      elements.push(<div key={idx} className={compact ? "h-1.5" : "h-3"} />);
      return;
    }

    const hMatch = line.match(/^(#{1,4})\s+(.*)$/);
    if (hMatch) {
      const lvl = hMatch[1].length;
      const cls =
        lvl === 1
          ? compact
            ? "text-base font-bold text-ink"
            : "mt-4 mb-1.5 text-2xl font-bold tracking-tight text-ink"
          : lvl === 2
            ? compact
              ? "text-sm font-semibold text-ink"
              : "mt-3.5 mb-1 text-xl font-semibold text-ink"
            : "mt-2.5 mb-1 text-base font-semibold text-ink";
      elements.push(
        <div key={idx} className={cls}>
          {renderInline(hMatch[2])}
        </div>
      );
      return;
    }

    const taskMatch = line.match(/^\s*[-*+]\s+\[([ xX])\]\s*(.*)$/);
    if (taskMatch) {
      const done = taskMatch[1].toLowerCase() === "x";
      elements.push(
        <div key={idx} className="flex items-start gap-2 py-0.5 text-sm">
          <span
            className={`mt-1 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border text-[10px] ${
              done
                ? "border-todo bg-todo text-white"
                : "border-border-strong bg-surface"
            }`}
          >
            {done ? "✓" : ""}
          </span>
          <span className={done ? "text-ink-faint line-through" : "text-ink"}>
            {renderInline(taskMatch[2])}
          </span>
        </div>
      );
      return;
    }

    const bulletMatch = line.match(/^\s*[-*+]\s+(.*)$/);
    if (bulletMatch) {
      elements.push(
        <div key={idx} className="flex items-start gap-2 py-0.5 text-sm text-ink">
          <span className="mt-0.5 text-ink-faint">•</span>
          <span>{renderInline(bulletMatch[1])}</span>
        </div>
      );
      return;
    }

    const quoteMatch = line.match(/^\s*>\s?(.*)$/);
    if (quoteMatch) {
      elements.push(
        <blockquote
          key={idx}
          className="my-1 border-l-2 border-journal pl-3 text-sm italic text-ink-muted"
        >
          {renderInline(quoteMatch[1])}
        </blockquote>
      );
      return;
    }

    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      elements.push(<hr key={idx} className="my-3 border-border" />);
      return;
    }

    elements.push(
      <p key={idx} className="text-sm leading-relaxed text-ink">
        {renderInline(line)}
      </p>
    );
  });

  if (inCode && codeBuffer.length > 0) {
    elements.push(
      <pre
        key="code-tail"
        className="my-2 overflow-x-auto rounded-lg border border-border bg-surface-2 p-3 font-mono text-xs text-ink"
      >
        {codeBuffer.join("\n")}
      </pre>
    );
  }

  return <div className={className}>{elements}</div>;
}
