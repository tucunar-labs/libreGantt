"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Check, Copy, ExternalLink, X } from "lucide-react";
import { useStore } from "@/lib/store";
import { buildShareUrl, encodeSharePayload } from "@/lib/share";
import { useT } from "@/lib/i18n";

interface Props {
  onClose: () => void;
}

const WARN_URL_LEN = 8000;

export default function ShareDialog({ onClose }: Props) {
  const t = useT();
  const project = useStore((s) => s.project);
  const tasks = useStore((s) => s.tasks);
  const order = useStore((s) => s.order);

  const [url, setUrl] = useState<string>("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    encodeSharePayload({ project, tasks, order }).then((encoded) => {
      if (!active) return;
      setUrl(buildShareUrl(window.location.href, encoded));
    });
    return () => {
      active = false;
    };
  }, [project, tasks, order]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleCopy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = url;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleOpenPreview = () => {
    if (!url) return;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const isLong = url.length > WARN_URL_LEN;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-paper border border-paper-line rounded-lg shadow-paper overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-dialog-title"
      >
        <header className="flex items-center justify-between px-5 py-3 border-b border-paper-line">
          <span
            id="share-dialog-title"
            className="text-[10px] uppercase tracking-[0.18em] text-ink-muted font-mono"
          >
            {t.share_title}
          </span>
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label={t.close}>
            <X size={16} />
          </button>
        </header>

        <div className="p-5 space-y-4">
          <p className="text-sm text-ink-soft">{t.share_hint}</p>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="field-label mb-0">URL</label>
              {url && (
                <span className="text-[10px] font-mono text-ink-muted tabular-nums">
                  {t.share_size}: {url.length.toLocaleString()} chars
                </span>
              )}
            </div>
            <input
              type="text"
              readOnly
              value={url}
              onFocus={(e) => e.currentTarget.select()}
              className="field text-xs bg-paper-warm/60"
            />
          </div>

          {isLong && (
            <div className="flex gap-2.5 items-start p-3 rounded-md bg-accent/10 border border-accent/30">
              <AlertTriangle size={16} className="text-accent shrink-0 mt-0.5" />
              <p className="text-xs text-ink-soft">{t.share_warning_long}</p>
            </div>
          )}
        </div>

        <footer className="flex items-center justify-end gap-2 px-5 py-3 border-t border-paper-line bg-paper-warm/40">
          <button className="btn" onClick={handleOpenPreview} disabled={!url}>
            <ExternalLink size={14} />
            {t.share_open}
          </button>
          <button className="btn btn-primary" onClick={handleCopy} disabled={!url}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? t.copied : t.share_copy}
          </button>
        </footer>
      </div>
    </div>
  );
}
