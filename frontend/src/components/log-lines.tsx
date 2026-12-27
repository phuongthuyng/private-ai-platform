import { clock, dateTime } from "@/lib/format";
import { LOG_TONE } from "@/lib/incidents";
import type { LogLine } from "@/lib/types";
import { Badge } from "./ui";

export function LogLines({ lines }: { lines: LogLine[] }) {
  return (
    <ol
      tabIndex={0}
      aria-label="Các dòng nhật ký"
      className="max-h-120 divide-y overflow-y-auto rounded-lg border bg-surface font-mono text-xs"
    >
      {lines.map((line, i) => (
        <li key={i} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-2 sm:flex-nowrap">
          <time dateTime={line.at} title={dateTime(line.at)} className="shrink-0 text-tertiary">
            {clock(line.at)}
          </time>
          <span className="w-20 shrink-0 font-medium">{line.service}</span>
          <span className="w-20 shrink-0">
            <Badge tone={LOG_TONE[line.level]}>{line.level}</Badge>
          </span>
          <span className="min-w-0 basis-full break-words whitespace-pre-wrap sm:basis-auto">
            {line.text}
          </span>
        </li>
      ))}
    </ol>
  );
}
