"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Copy, Download, X } from "lucide-react";
import { useStore } from "@/lib/store";
import { buildMermaidGantt, exportMermaid } from "@/lib/export";
import { useT } from "@/lib/i18n";

interface Props {
  filename: string;
  onClose: () => void;
}

export default function ExportMermaidDialog({ filename, onClose }: Props) {
  const t = useT();
  const project = useStore((s) => s.project);
  const tasks = useStore((s) => s.tasks);
  const order = useStore((s) => s.order);

  const [includeSections, setIncludeSections] = useState(true);
  const [useAfterDependencies, setUseAfterDependencies] = useState(false);
  const [copied, setCopied] = useState(false);

  const data = useMemo(() => ({ project, tasks, order }), [project, tasks, order]);
  const code = useMemo(
    () => buildMermaidGantt(data, { includeSections, useAfterDependencies }),
    [data, includeSections, useAfterDependencies],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = code;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownload = () => {
    exportMermaid(data, filename, { includeSections, useAfterDependencies });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-paper border border-paper-line rounded-lg shadow-paper overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="mermaid-dialog-title"
      >
        <header className="flex items-center justify-between px-5 py-3 border-b border-paper-line">
          <span
            id="mermaid-dialog-title"
            className="text-[10px] uppercase tracking-[0.18em] text-ink-muted font-mono"
          >
            {t.mermaid_title}
          </span>
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label={t.close}>
            <X size={16} />
          </button>
        </header>

        <div className="p-5 space-y-4">
          <p className="text-sm text-ink-soft">{t.mermaid_hint}</p>

          <div className="flex flex-wrap gap-4 text-sm text-ink-soft">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeSections}
                onChange={(e) => setIncludeSections(e.target.checked)}
                className="accent-ink"
              />
              {t.mermaid_sections}
            </label>
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={useAfterDependencies}
                onChange={(e) => setUseAfterDependencies(e.target.checked)}
                className="accent-ink"
              />
              {t.mermaid_deps}
            </label>
          </div>

          <pre className="w-full max-h-80 overflow-auto gantt-scroll p-3.5 text-xs font-mono leading-relaxed bg-paper-warm/70 border border-paper-line rounded-md text-ink select-all">
            {code}
          </pre>
        </div>

        <footer className="flex items-center justify-end gap-2 px-5 py-3 border-t border-paper-line bg-paper-warm/40">
          <button className="btn" onClick={handleDownload}>
            <Download size={14} />
            {t.download_mmd}
          </button>
          <button className="btn btn-primary" onClick={handleCopy}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? t.copied : t.copy}
          </button>
        </footer>
      </div>
    </div>
  );
}
