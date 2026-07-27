import { useRef, useState, type ReactNode } from 'react';

/** Pulls an image file out of a paste event, if there is one. */
export function imageFromClipboard(e: ClipboardEvent): File | null {
  const items = Array.from(e.clipboardData?.items ?? []);
  const hit = items.find((i) => i.kind === 'file' && i.type.startsWith('image/'));
  return hit?.getAsFile() ?? null;
}

export interface FaceDropProps {
  onFile: (file: File) => void;
  children: ReactNode;
  className?: string;
  title?: string;
}

/**
 * A slot you can click, drag a file onto, or paste into. The file input is
 * reset after every pick so choosing the same screenshot twice still fires.
 */
export function FaceDrop({ onFile, children, className = '', title }: FaceDropProps) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  return (
    <div
      title={title}
      className={`facedrop ${over ? 'facedrop--over' : ''} ${className}`}
      onClick={(e) => { e.stopPropagation(); input.current?.click(); }}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragEnter={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const file = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/'));
        if (file) onFile(file);
      }}
    >
      {children}
      <input
        ref={input}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onFile(file);
        }}
      />
    </div>
  );
}
