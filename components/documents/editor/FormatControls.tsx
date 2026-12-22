'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronDown,
  Highlighter,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Italic,
  List,
  ListOrdered,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Subscript,
  Superscript,
  Table2,
  Underline,
  Undo2,
} from 'lucide-react';

import {
  FONTS,
  HEADING_STYLES,
  HIGHLIGHTS,
  LINE_SPACINGS,
  normalizeLineHeight,
  preventToolbarMouseDown,
  SIZES,
  TEXT_COLORS,
  type FormatMarks,
  type HeadingLevel,
} from './format';

export function ToolButton({
  label,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      className="inline-flex h-7 min-w-7 items-center justify-center rounded border px-0.5 disabled:cursor-default disabled:opacity-40"
      onMouseDown={preventToolbarMouseDown}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export function SwatchMenu({
  label,
  open,
  onToggle,
  onClose,
  colors,
  current,
  automatic,
  none,
  icon,
  onPick,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  colors: readonly string[] | readonly { name: string; value: string }[];
  current: string;
  automatic?: string;
  none?: boolean;
  icon: ReactNode;
  onPick: (color: string) => void;
}) {
  const entries = colors.map((color) => (typeof color === 'string' ? { name: color, value: color } : color));
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        aria-label={label}
        title={label}
        className="inline-flex h-7 w-7 flex-col items-center justify-center rounded-l border px-0.5"
        onMouseDown={preventToolbarMouseDown}
        onClick={() => onPick(current)}
      >
        {icon}
        <span className="mt-0.5 block h-1 w-4 border border-[#d4d4d4]" style={{ backgroundColor: current === 'transparent' ? '#ffff00' : current }} />
      </button>
      <button
        type="button"
        aria-label={`${label} colors`}
        title={`${label} colors`}
        className="inline-flex h-7 w-3.5 items-center justify-center rounded-r border border-l-0"
        onMouseDown={preventToolbarMouseDown}
        onClick={onToggle}
      >
        <ChevronDown className="size-3" />
      </button>
      {open ? (
        <div className="absolute left-0 top-full z-50 mt-1 w-[9.5rem] rounded border border-[#d4d4d4] bg-white p-2 shadow-lg" onMouseDown={preventToolbarMouseDown}>
          <div className="grid grid-cols-5 gap-1">
            {entries.map((color) => (
              <button
                key={color.value}
                type="button"
                title={color.name}
                aria-label={color.name}
                className="quotation-swatch size-5 rounded-sm border"
                style={{ '--swatch': color.value } as CSSProperties}
                onClick={() => {
                  onPick(color.value);
                  onClose();
                }}
              />
            ))}
          </div>
          {automatic ? (
            <button type="button" className="mt-2 w-full rounded border px-2 py-1 text-left text-xs" onClick={() => { onPick(automatic); onClose(); }}>
              Automatic
            </button>
          ) : null}
          {none ? (
            <button type="button" className="mt-1 w-full rounded border px-2 py-1 text-left text-xs" onClick={() => { onPick('transparent'); onClose(); }}>
              No Color
            </button>
          ) : null}
        </div>
      ) : null}
    </span>
  );
}

export function TableMenu({ disabled, onInsert }: { disabled: boolean; onInsert: (rows: number, cols: number) => void }) {
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState({ rows: 1, cols: 1 });
  const rootRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    function close(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    window.document.addEventListener('mousedown', close);
    return () => window.document.removeEventListener('mousedown', close);
  }, [open]);

  return (
    <span ref={rootRef} className="relative">
      <ToolButton label={disabled ? 'Click in the description, then insert a table' : 'Insert table'} onClick={() => { if (!disabled) setOpen((current) => !current); }}>
        <Table2 className={`size-3.5 ${disabled ? 'opacity-40' : ''}`} />
      </ToolButton>
      {open ? (
        <div className="absolute left-0 top-full z-50 mt-1 rounded border border-[#d4d4d4] bg-white p-2 shadow-lg" onMouseDown={preventToolbarMouseDown}>
          <div className="grid grid-cols-5 gap-0.5">
            {Array.from({ length: 25 }, (_, index) => {
              const row = Math.floor(index / 5) + 1;
              const col = (index % 5) + 1;
              const active = row <= hover.rows && col <= hover.cols;
              return (
                <button
                  key={`${row}-${col}`}
                  type="button"
                  aria-label={`${row} by ${col} table`}
                  className={`size-4 border ${active ? 'border-[#7eb4ea] bg-[#cce4f7]' : 'border-[#d4d4d4] bg-white'}`}
                  onMouseEnter={() => setHover({ rows: row, cols: col })}
                  onClick={() => {
                    onInsert(row, col);
                    setOpen(false);
                  }}
                />
              );
            })}
          </div>
          <p className="mt-1 text-center text-[10px] text-slate-600">{hover.rows} × {hover.cols}</p>
        </div>
      ) : null}
    </span>
  );
}

export function LineSpacingMenu({
  value,
  onPrepare,
  onApply,
}: {
  value: string;
  onPrepare: () => void;
  onApply: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(value);
  const rootRef = useRef<HTMLSpanElement>(null);
  const preset = LINE_SPACINGS.find((item) => item.value === value);
  const label = preset?.label ?? value;

  useEffect(() => {
    if (!open) return;
    setCustom(value);
    function close(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    window.document.addEventListener('mousedown', close);
    return () => window.document.removeEventListener('mousedown', close);
  }, [open, value]);

  function apply(next: string) {
    const spacing = normalizeLineHeight(next);
    if (!spacing) return;
    onApply(spacing);
    setOpen(false);
  }

  return (
    <span ref={rootRef} className="relative">
      <button
        type="button"
        aria-label="Line spacing"
        title="Line spacing"
        aria-pressed={open}
        className="inline-flex h-7 items-center gap-0.5 rounded border px-1 text-[11px] tabular-nums"
        onMouseDown={preventToolbarMouseDown}
        onClick={() => setOpen((current) => !current)}
      >
        {label}
        <ChevronDown className="size-3" />
      </button>
      {open ? (
        <div
          className="absolute left-0 top-full z-50 mt-1 w-40 rounded border border-[#d4d4d4] p-1 shadow-lg"
          style={{ backgroundColor: '#ffffff', color: '#111111' }}
          onMouseDown={(event) => {
            const target = event.target;
            if (target instanceof Element && target.closest('input, textarea')) return;
            preventToolbarMouseDown(event);
          }}
        >
          {LINE_SPACINGS.map((item) => (
            <button
              key={item.value}
              type="button"
              className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs ${item.value === value ? 'bg-[#cce4f7]' : 'hover:bg-[#f3f3f3]'}`}
              onClick={() => apply(item.value)}
            >
              <span className="tabular-nums">{item.label}</span>
              {item.hint ? <span className="text-[10px] text-[#666666]">{item.hint}</span> : null}
            </button>
          ))}
          <form
            className="mt-1 flex items-center gap-1 border-t border-[#d4d4d4] px-1 pt-1"
            onSubmit={(event) => {
              event.preventDefault();
              apply(custom);
            }}
          >
            <input
              aria-label="Custom line spacing"
              title="Custom line spacing"
              type="number"
              min={0.5}
              max={5}
              step={0.05}
              value={custom}
              onMouseDown={onPrepare}
              onChange={(event) => setCustom(event.target.value)}
              className="h-7 w-full rounded border border-[#d4d4d4] bg-white px-1 text-xs text-[#111111]"
            />
            <button type="submit" className="h-7 shrink-0 rounded border border-[#d4d4d4] px-2 text-xs">
              Set
            </button>
          </form>
        </div>
      ) : null}
    </span>
  );
}

export function FormatControls({
  variant,
  marks,
  highlight,
  fontColor,
  onFormat,
  onPrepare,
  canUndo,
  canRedo,
  tableReady,
  onInsertTable,
  pictureReady,
  onInsertPicture,
}: {
  variant: 'full' | 'compact';
  marks: FormatMarks;
  highlight: string;
  fontColor: string;
  onFormat: (command: string, value?: string) => void;
  onPrepare: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  tableReady?: boolean;
  onInsertTable?: (rows: number, cols: number) => void;
  pictureReady?: boolean;
  onInsertPicture?: (file: File) => void;
}) {
  const [open, setOpen] = useState<'highlight' | 'color' | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const pictureInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    function close(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(null);
    }
    window.document.addEventListener('mousedown', close);
    return () => window.document.removeEventListener('mousedown', close);
  }, [open]);

  return (
    <div ref={rootRef} className="flex flex-wrap items-center gap-0.5">
      {variant === 'full' ? (
        <>
          <ToolButton label="Undo" disabled={!canUndo} onClick={() => onFormat('undo')}><Undo2 className="size-3.5" /></ToolButton>
          <ToolButton label="Redo" disabled={!canRedo} onClick={() => onFormat('redo')}><Redo2 className="size-3.5" /></ToolButton>
          <span className="mx-0.5 h-4 w-px bg-[#d4d4d4]" />
        </>
      ) : null}
      <select
        aria-label="Heading"
        title="Heading"
        value={marks.heading}
        onMouseDown={onPrepare}
        onChange={(event) => onFormat('heading', event.target.value)}
        className="h-7 max-w-[6.75rem] rounded border px-1 text-xs"
      >
        {(Object.keys(HEADING_STYLES) as HeadingLevel[]).map((level) => (
          <option key={level} value={level}>{HEADING_STYLES[level].label}</option>
        ))}
      </select>
      <span className="mx-0.5 h-4 w-px bg-[#d4d4d4]" />
      <select
        aria-label="Font"
        title="Font"
        value={marks.fontFamily}
        onMouseDown={onPrepare}
        onChange={(event) => onFormat('fontName', event.target.value)}
        className="h-7 w-[8.25rem] rounded border px-1 text-xs"
        style={{ fontFamily: marks.fontFamily }}
      >
        {FONTS.map((family) => (
          <option key={family} value={family} style={{ fontFamily: family }}>{family}</option>
        ))}
      </select>
      <select
        aria-label="Font size"
        title="Font size"
        value={marks.fontSize}
        onMouseDown={onPrepare}
        onChange={(event) => onFormat('fontSize', event.target.value)}
        className="h-7 w-12 rounded border px-0.5 text-xs"
      >
        {SIZES.map((size) => (
          <option key={size} value={size}>{size}</option>
        ))}
      </select>
      <LineSpacingMenu value={marks.lineHeight} onPrepare={onPrepare} onApply={(spacing) => onFormat('lineHeight', spacing)} />
      <span className="mx-0.5 h-4 w-px bg-[#d4d4d4]" />
      <ToolButton label="Bold (Ctrl+B)" pressed={marks.bold} onClick={() => onFormat('bold')}><Bold className="size-3.5" /></ToolButton>
      <ToolButton label="Italic (Ctrl+I)" pressed={marks.italic} onClick={() => onFormat('italic')}><Italic className="size-3.5" /></ToolButton>
      <ToolButton label="Underline (Ctrl+U)" pressed={marks.underline} onClick={() => onFormat('underline')}><Underline className="size-3.5" /></ToolButton>
      <SwatchMenu
        label="Font color"
        open={open === 'color'}
        onToggle={() => setOpen((current) => (current === 'color' ? null : 'color'))}
        onClose={() => setOpen(null)}
        colors={TEXT_COLORS}
        current={fontColor}
        automatic="#111111"
        icon={<span className="text-xs font-semibold leading-none">A</span>}
        onPick={(color) => onFormat('foreColor', color)}
      />
      <SwatchMenu
        label="Text highlight"
        open={open === 'highlight'}
        onToggle={() => setOpen((current) => (current === 'highlight' ? null : 'highlight'))}
        onClose={() => setOpen(null)}
        colors={HIGHLIGHTS}
        current={highlight}
        none
        icon={<Highlighter className="size-3" />}
        onPick={(color) => onFormat('hiliteColor', color)}
      />
      {variant === 'full' ? (
        <>
          <ToolButton label="Strikethrough (Ctrl+Shift+X)" pressed={marks.strike} onClick={() => onFormat('strikeThrough')}><Strikethrough className="size-3.5" /></ToolButton>
          <ToolButton label="Superscript (Ctrl+Shift+=)" pressed={marks.superscript} onClick={() => onFormat('superscript')}><Superscript className="size-3.5" /></ToolButton>
          <ToolButton label="Subscript (Ctrl+=)" pressed={marks.subscript} onClick={() => onFormat('subscript')}><Subscript className="size-3.5" /></ToolButton>
          <ToolButton label="Clear formatting (Ctrl+Space)" onClick={() => onFormat('removeFormat')}><RemoveFormatting className="size-3.5" /></ToolButton>
          <span className="mx-0.5 h-4 w-px bg-[#d4d4d4]" />
          <ToolButton label="Align left (Ctrl+L)" pressed={marks.align === 'left'} onClick={() => onFormat('justifyLeft')}><AlignLeft className="size-3.5" /></ToolButton>
          <ToolButton label="Align center (Ctrl+E)" pressed={marks.align === 'center'} onClick={() => onFormat('justifyCenter')}><AlignCenter className="size-3.5" /></ToolButton>
          <ToolButton label="Align right (Ctrl+R)" pressed={marks.align === 'right'} onClick={() => onFormat('justifyRight')}><AlignRight className="size-3.5" /></ToolButton>
          <ToolButton label="Justify (Ctrl+J)" pressed={marks.align === 'justify'} onClick={() => onFormat('justifyFull')}><AlignJustify className="size-3.5" /></ToolButton>
          <ToolButton label="Bullets (Ctrl+Shift+L)" onClick={() => onFormat('insertUnorderedList')}><List className="size-3.5" /></ToolButton>
          <ToolButton label="Numbering" onClick={() => onFormat('insertOrderedList')}><ListOrdered className="size-3.5" /></ToolButton>
          <ToolButton label="Decrease indent (Shift+Tab)" onClick={() => onFormat('outdent')}><IndentDecrease className="size-3.5" /></ToolButton>
          <ToolButton label="Increase indent (Tab)" onClick={() => onFormat('indent')}><IndentIncrease className="size-3.5" /></ToolButton>
          {onInsertTable ? <TableMenu disabled={!tableReady} onInsert={onInsertTable} /> : null}
          {onInsertPicture ? (
            <>
              <button
                type="button"
                aria-label="Insert picture"
                title={pictureReady ? 'Insert picture' : 'Click in the text, then insert a picture'}
                disabled={!pictureReady}
                className="inline-flex h-7 min-w-7 items-center justify-center rounded border px-0.5 disabled:cursor-not-allowed disabled:opacity-40"
                onMouseDown={(event) => {
                  onPrepare();
                  event.preventDefault();
                }}
                onClick={() => pictureInputRef.current?.click()}
              >
                <ImagePlus className="size-3.5" />
              </button>
              <input
                ref={pictureInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) onInsertPicture(file);
                }}
              />
            </>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
