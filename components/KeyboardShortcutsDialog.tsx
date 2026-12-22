"use client";

import { useEffect } from "react";
import { X } from "lucide-react";
import { useT } from "@/lib/i18n";

interface Props {
  onClose: () => void;
}

interface ShortcutItem {
  keys: string[];
  label: string;
  joiner?: string;
}

export default function KeyboardShortcutsDialog({ onClose }: Props) {
  const t = useT();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const shortcuts: ShortcutItem[] = [
    { keys: ["↑", "↓"], label: t.shortcut_navigate, joiner: "/" },
    { keys: ["Del", "⌫"], label: t.shortcut_delete, joiner: "/" },
    { keys: ["Esc"], label: t.shortcut_escape },
    { keys: ["/"], label: t.shortcut_search },
    { keys: ["T"], label: t.shortcut_today },
    { keys: ["F"], label: t.shortcut_autofit },
    { keys: ["Ctrl/Cmd", "Z"], label: t.undo, joiner: "+" },
    { keys: ["Ctrl/Cmd", "Shift", "Z"], label: t.redo, joiner: "+" },
    { keys: ["?"], label: t.shortcut_help },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-paper border border-paper-line rounded-lg shadow-paper overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-dialog-title"
      >
        <header className="flex items-center justify-between px-5 py-3 border-b border-paper-line">
          <span
            id="shortcuts-dialog-title"
            className="text-[10px] uppercase tracking-[0.18em] text-ink-muted font-mono"
          >
            {t.shortcuts_title}
          </span>
          <button
            className="btn btn-icon btn-ghost"
            onClick={onClose}
            aria-label={t.close}
          >
            <X size={16} />
          </button>
        </header>

        <div className="p-5">
          <ul className="divide-y divide-paper-line/70">
            {shortcuts.map((item) => (
              <li
                key={item.label}
                className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0"
              >
                <span className="text-sm text-ink-soft">{item.label}</span>
                <span className="flex items-center gap-1 shrink-0">
                  {item.keys.map((k, i) => (
                    <span key={k} className="inline-flex items-center gap-1">
                      {i > 0 && item.joiner && (
                        <span className="text-[10px] font-mono text-ink-muted">
                          {item.joiner}
                        </span>
                      )}
                      <kbd className="inline-flex items-center justify-center min-w-[24px] px-1.5 py-0.5 text-[11px] font-mono font-medium text-ink bg-paper-warm border border-paper-line rounded shadow-[0_1px_0_rgba(0,0,0,0.06)]">
                        {k}
                      </kbd>
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-4 pt-3 border-t border-paper-line/70 text-[11px] text-ink-muted">
            {t.shortcuts_note}
          </p>
        </div>

        <footer className="flex items-center justify-end px-5 py-3 border-t border-paper-line bg-paper-warm/40">
          <button className="btn" onClick={onClose}>
            {t.close}
          </button>
        </footer>
      </div>
    </div>
  );
}
