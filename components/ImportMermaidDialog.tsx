"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Upload, X } from "lucide-react";
import { useStore } from "@/lib/store";
import { parseMermaidGantt } from "@/lib/import-mermaid";
import { useT } from "@/lib/i18n";

interface Props {
  onClose: () => void;
}

const PLACEHOLDER = `gantt
    title My Project
    dateFormat YYYY-MM-DD
    section Phase 1
    Design :done, d1, 2026-01-01, 3d
    Build  :active, b1, after d1, 5d
    Launch :milestone, m1, after b1, 0d`;

export default function ImportMermaidDialog({ onClose }: Props) {
  const t = useT();
  const project = useStore((s) => s.project);
  const loadData = useStore((s) => s.loadData);

  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [uploadedName, setUploadedName] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const trimmed = text.trim();
  const parsed = useMemo(() => {
    if (!trimmed) return null;
    return parseMermaidGantt(text, uploadedName || project.name);
  }, [text, trimmed, uploadedName, project.name]);

  const counts = useMemo(() => {
    if (!parsed || !parsed.ok) return null;
    const parentIds = new Set(
      parsed.data.tasks
        .map((task) => task.parentId)
        .filter((id): id is string => id !== null),
    );
    const groups = parentIds.size;
    const leaves = parsed.data.tasks.length - groups;
    return { leaves, groups };
  }, [parsed]);

  const handleUploadClick = () => fileRef.current?.click();

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      setReadError(null);
      setUploadedName(file.name.replace(/\.(mmd|mermaid|txt)$/i, "").trim() || null);
      setText(content);
    } catch {
      setReadError(t.cant_read_file);
    } finally {
      e.target.value = "";
    }
  };

  const handleImport = () => {
    if (!parsed || !parsed.ok) return;
    loadData(parsed.data);
    onClose();
  };

  const errorMessage = readError ?? (parsed && !parsed.ok ? parsed.error : null);
  const canImport = Boolean(parsed && parsed.ok);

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
        aria-labelledby="import-mermaid-dialog-title"
      >
        <header className="flex items-center justify-between px-5 py-3 border-b border-paper-line">
          <span
            id="import-mermaid-dialog-title"
            className="text-[10px] uppercase tracking-[0.18em] text-ink-muted font-mono"
          >
            {t.import_mermaid_title}
          </span>
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label={t.close}>
            <X size={16} />
          </button>
        </header>

        <div className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <p className="text-sm text-ink-soft">{t.import_mermaid_hint}</p>
            <button type="button" className="btn shrink-0" onClick={handleUploadClick}>
              <Upload size={14} />
              {t.import_mermaid_upload}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".mmd,.mermaid,.txt,text/plain"
              className="hidden"
              onChange={handleFileChange}
            />
          </div>

          <textarea
            value={text}
            onChange={(e) => {
              setReadError(null);
              setText(e.target.value);
            }}
            placeholder={PLACEHOLDER}
            aria-label={t.import_mermaid_label}
            aria-invalid={Boolean(errorMessage)}
            spellCheck={false}
            rows={10}
            className="w-full p-3.5 text-xs font-mono leading-relaxed bg-paper-warm/70 border border-paper-line rounded-md text-ink placeholder:text-ink-muted/60 focus:outline-none focus:ring-2 focus:ring-ink/15 focus:border-ink/30 resize-y gantt-scroll"
          />

          {errorMessage && (
            <div
              role="alert"
              className="px-3 py-2 rounded-md bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2"
            >
              <AlertTriangle size={14} className="shrink-0 mt-0.5" />
              <span>
                <strong className="font-medium">{t.invalid_mermaid}:</strong>{" "}
                {errorMessage}
              </span>
            </div>
          )}

          {counts && (
            <div
              role="status"
              className="px-3 py-2 rounded-md bg-moss-soft/50 border border-moss/30 text-ink-soft text-xs flex items-center gap-2"
            >
              <CheckCircle2 size={14} className="text-moss shrink-0" />
              <span>{t.import_mermaid_ready(counts.leaves, counts.groups)}</span>
            </div>
          )}
        </div>

        <footer className="flex items-center justify-end gap-2 px-5 py-3 border-t border-paper-line bg-paper-warm/40">
          <button type="button" className="btn" onClick={onClose}>
            {t.cancel}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleImport}
            disabled={!canImport}
          >
            {t.import_mermaid_submit}
          </button>
        </footer>
      </div>
    </div>
  );
}
