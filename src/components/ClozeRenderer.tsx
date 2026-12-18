import { parseClozeSegments } from '@/core/cloze';
import type { CardType } from '@/core/types';

export interface ClozeRendererProps {
  readonly text: string;
  readonly type: CardType;
  readonly clozeIndex?: number;
  readonly revealed: boolean;
  readonly className?: string;
}

export function ClozeRenderer({
  text,
  type,
  clozeIndex = 1,
  revealed,
  className = '',
}: ClozeRendererProps) {
  if (type !== 'cloze') {
    return (
      <div className={`whitespace-pre-wrap leading-relaxed ${className}`}>
        {text}
      </div>
    );
  }

  const segments = parseClozeSegments(text, clozeIndex, revealed);

  return (
    <div className={`whitespace-pre-wrap leading-relaxed ${className}`}>
      {segments.map((seg, idx) => {
        if (seg.kind === 'blank') {
          return (
            <span key={idx} className="anki-cloze-blank" data-cloze-state="blank">
              {seg.text}
            </span>
          );
        }
        if (seg.kind === 'revealed') {
          return (
            <span key={idx} className="anki-cloze-revealed" data-cloze-state="revealed">
              {seg.text}
            </span>
          );
        }
        return <span key={idx}>{seg.text}</span>;
      })}
    </div>
  );
}
