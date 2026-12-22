import { useEffect, useState } from 'react';
import { X, Download, Printer, Presentation, FileText, Loader2 } from 'lucide-react';
import PptxGenJS from 'pptxgenjs';
import { apiFetch } from '../lib/api';

interface Slide {
  title: string;
  bullets: string[];
  note?: string;
}

interface ReportSection {
  heading: string;
  body: string;
}

interface ArtifactData {
  id: string;
  title: string;
  artifact_type: string;
  summary: string;
  content: string;
  created_at: string;
}

interface Props {
  artifactId: string;
  onClose: () => void;
}

export function ArtifactViewerModal({ artifactId, onClose }: Props) {
  const [art, setArt] = useState<ArtifactData | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    apiFetch<{ artifact: ArtifactData }>(`/api/artifacts/${artifactId}`)
      .then((res) => setArt(res.artifact))
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [artifactId]);

  let parsed: { title?: string; subtitle?: string; slides?: Slide[]; sections?: ReportSection[] } = {};
  if (art?.content) {
    try {
      parsed = JSON.parse(art.content);
    } catch {
      parsed = { title: art.title, sections: [{ heading: 'Contenido', body: art.content }] };
    }
  }

  const isPresentation = art?.artifact_type === 'PRESENTATION' && Array.isArray(parsed.slides);

  async function downloadPptx() {
    if (!isPresentation || !parsed.slides) return;
    setExporting(true);
    try {
      const pptx = new PptxGenJS();
      pptx.layout = 'LAYOUT_16x9';
      pptx.author = 'Harmon · Orquesta';
      pptx.title = parsed.title || art?.title || 'Presentacion';

      // Title Slide (Apple/Linear Obsidian + Champagne Gold)
      const cover = pptx.addSlide();
      cover.background = { color: '09090B' };
      cover.addShape(pptx.ShapeType.line, { x: 0.8, y: 1.5, w: 1.2, h: 0, line: { color: 'D4AF37', width: 2.5 } });
      cover.addText(parsed.title || art?.title || 'Presentación', {
        x: 0.8,
        y: 1.8,
        w: 8.4,
        h: 1.6,
        fontSize: 34,
        bold: true,
        color: 'FFFFFF',
        fontFace: 'Helvetica Neue',
      });
      cover.addText(parsed.subtitle || 'Preparado por Harmon · Orquesta', {
        x: 0.8,
        y: 3.6,
        w: 8.4,
        h: 0.8,
        fontSize: 16,
        color: 'A1A1AA',
        fontFace: 'Helvetica Neue',
      });

      // Content Slides
      parsed.slides.forEach((s, idx) => {
        const slide = pptx.addSlide();
        slide.background = { color: '09090B' };
        slide.addText(`${String(idx + 1).padStart(2, '0')} / ${String(parsed.slides!.length).padStart(2, '0')}`, {
          x: 0.8,
          y: 0.45,
          w: 2,
          h: 0.3,
          fontSize: 10,
          color: 'D4AF37',
          bold: true,
        });
        slide.addText(s.title, {
          x: 0.8,
          y: 0.85,
          w: 8.4,
          h: 0.8,
          fontSize: 24,
          bold: true,
          color: 'FFFFFF',
          fontFace: 'Helvetica Neue',
        });
        slide.addShape(pptx.ShapeType.line, { x: 0.8, y: 1.7, w: 8.4, h: 0, line: { color: '27272A', width: 1 } });

        const bulletItems = (s.bullets || []).map((b) => ({
          text: b,
          options: { bullet: { code: '2022', color: 'D4AF37' }, paraSpaceAfter: 10 },
        }));
        slide.addText(bulletItems, {
          x: 0.8,
          y: 1.95,
          w: 8.4,
          h: 3.1,
          fontSize: 15,
          color: 'E4E4E7',
          fontFace: 'Helvetica Neue',
          valign: 'top',
        });

        if (s.note) {
          slide.addNotes(s.note);
        }
      });

      const safeName = (parsed.title || 'orquesta-presentacion')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .slice(0, 50);
      await pptx.writeFile({ fileName: `${safeName}.pptx` });
    } finally {
      setExporting(false);
    }
  }

  function exportPdfPrint() {
    const win = window.open('', '_blank', 'width=960,height=720');
    if (!win) return;
    const bodyHtml = isPresentation
      ? (parsed.slides || [])
          .map(
            (s, i) => `
          <section class="card">
            <div class="num">DIAPOSITIVA ${i + 1}</div>
            <h2>${s.title}</h2>
            <ul>${(s.bullets || []).map((b) => `<li>${b}</li>`).join('')}</ul>
            ${s.note ? `<p class="note">Nota: ${s.note}</p>` : ''}
          </section>`
          )
          .join('')
      : (parsed.sections || [])
          .map(
            (sec) => `
          <section class="card">
            <h2>${sec.heading}</h2>
            <p>${sec.body.replace(/\n/g, '<br/>')}</p>
          </section>`
          )
          .join('');

    win.document.write(`<!doctype html><html><head><meta charset="utf-8"/><title>${parsed.title || art?.title}</title>
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif; color: #111827; max-width: 820px; margin: 40px auto; padding: 0 24px; line-height: 1.6; }
        header { border-bottom: 2px solid #111827; padding-bottom: 16px; margin-bottom: 28px; }
        .brand { font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: #92711f; font-weight: 700; }
        h1 { margin: 8px 0 4px; font-size: 28px; }
        .sub { color: #52525b; font-size: 14px; }
        .card { margin-bottom: 24px; page-break-inside: avoid; }
        .num { font-size: 10px; font-weight: 700; color: #92711f; letter-spacing: 0.08em; }
        h2 { font-size: 18px; margin: 4px 0 8px; }
        ul { padding-left: 20px; }
        li { margin-bottom: 6px; }
        .note { font-size: 12px; color: #71717a; font-style: italic; }
      </style></head><body>
      <header><div class="brand">ORQUESTA · HARMON</div><h1>${parsed.title || art?.title}</h1><div class="sub">${parsed.subtitle || ''}</div></header>
      ${bodyHtml}
      <script>setTimeout(() => window.print(), 250);</script></body></html>`);
    win.document.close();
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[88vh] glass-card rounded-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {isPresentation ? (
              <Presentation className="w-5 h-5 text-amber-400 shrink-0" />
            ) : (
              <FileText className="w-5 h-5 text-indigo-400 shrink-0" />
            )}
            <div className="truncate">
              <div className="text-sm font-semibold text-white truncate">{parsed.title || art?.title || 'Documento'}</div>
              <div className="text-[11px] text-zinc-400 truncate">{parsed.subtitle || art?.summary}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {isPresentation && (
              <button
                onClick={downloadPptx}
                disabled={exporting}
                className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-semibold flex items-center gap-1.5"
              >
                {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                Descargar .PPTX
              </button>
            )}
            <button
              onClick={exportPdfPrint}
              className="px-3 py-1.5 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              Guardar PDF
            </button>
            <button onClick={onClose} className="p-1.5 text-zinc-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {loading ? (
            <div className="py-12 text-center text-xs text-zinc-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Cargando documento...
            </div>
          ) : isPresentation ? (
            (parsed.slides || []).map((s, idx) => (
              <div key={idx} className="p-5 rounded-xl bg-zinc-950 border border-white/[0.08] space-y-2.5">
                <div className="text-[10px] font-semibold uppercase tracking-widest text-amber-400">
                  Diapositiva {idx + 1} / {parsed.slides!.length}
                </div>
                <h3 className="text-base font-semibold text-white">{s.title}</h3>
                <ul className="space-y-1.5 text-xs text-zinc-300 list-disc pl-5">
                  {(s.bullets || []).map((b, j) => (
                    <li key={j}>{b}</li>
                  ))}
                </ul>
                {s.note && <p className="text-[11px] text-zinc-500 italic pt-1">Nota del orador: {s.note}</p>}
              </div>
            ))
          ) : (
            (parsed.sections || []).map((sec, idx) => (
              <div key={idx} className="p-5 rounded-xl bg-zinc-950 border border-white/[0.08] space-y-2">
                <h3 className="text-sm font-semibold text-white">{sec.heading}</h3>
                <p className="text-xs text-zinc-300 whitespace-pre-wrap leading-relaxed">{sec.body}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
