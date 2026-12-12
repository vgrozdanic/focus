import { Streamdown } from "streamdown";

export function Markdown({ text, className = "", streaming = false }: { text: string; className?: string; streaming?: boolean }) {
  return (
    <div className={`prose-sm leading-relaxed ${className}`}>
      <Streamdown parseIncompleteMarkdown={streaming}>{text}</Streamdown>
    </div>
  );
}
