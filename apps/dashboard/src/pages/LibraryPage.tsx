import { useEffect, useState } from 'react';
import { FileText, Presentation, Trash2, BookOpen, ExternalLink } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { ArtifactViewerModal } from '../components/ArtifactViewerModal';

interface ArtifactItem {
  id: string;
  title: string;
  artifact_type: string;
  summary: string;
  created_at: string;
}

interface MemoryItem {
  id: string;
  title: string;
  content: string;
  tags: string;
  updated_at: string;
}

export function LibraryPage() {
  const [artifacts, setArtifacts] = useState<ArtifactItem[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);

  async function load() {
    const [aRes, cRes] = await Promise.all([
      apiFetch<{ artifacts: ArtifactItem[] }>('/api/artifacts'),
      apiFetch<{ memories: MemoryItem[] }>('/api/chat'),
    ]);
    setArtifacts(aRes.artifacts);
    setMemories(cRes.memories);
  }

  useEffect(() => {
    load().catch(console.error);
    const onRefresh = () => load().catch(console.error);
    window.addEventListener('orquesta:refresh', onRefresh);
    return () => window.removeEventListener('orquesta:refresh', onRefresh);
  }, []);

  async function deleteArtifact(id: string) {
    await apiFetch(`/api/artifacts/${id}`, { method: 'DELETE' });
    load().catch(console.error);
  }

  const uploadedDocs = memories.filter((m) => (m.tags || '').includes('upload'));

  return (
    <div className="p-5 md:p-8 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-white flex items-center gap-2.5">
          <BookOpen className="w-5 h-5 text-amber-400" />
          Documentos y Biblioteca
        </h1>
        <p className="text-xs text-zinc-400 mt-1">
          Todos los PDFs, presentaciones PowerPoint (.pptx) y archivos de memoria generados o subidos en Orquesta.
        </p>
      </div>

      {/* Generated PDFs & Presentations */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
          PDFs y Presentaciones Generadas ({artifacts.length})
        </h2>
        {artifacts.length === 0 ? (
          <div className="glass-card rounded-2xl p-8 text-center text-xs text-zinc-500">
            Aún no hay documentos generados. Pídele a Harmon un PDF o una presentación PPT en el chat o en Telegram.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {artifacts.map((a) => {
              const isPpt = a.artifact_type === 'PRESENTATION';
              return (
                <div
                  key={a.id}
                  className="glass-card rounded-2xl p-4 flex flex-col justify-between gap-3 hover:border-white/20 transition-colors"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className={`p-2 rounded-lg shrink-0 ${
                          isPpt ? 'bg-amber-400/15 text-amber-300' : 'bg-indigo-500/15 text-indigo-300'
                        }`}
                      >
                        {isPpt ? <Presentation className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white truncate">{a.title}</div>
                        <div className="text-[11px] text-zinc-400 line-clamp-2 mt-0.5">{a.summary}</div>
                      </div>
                    </div>
                    <button
                      onClick={() => deleteArtifact(a.id)}
                      className="p-1.5 text-zinc-500 hover:text-rose-400 shrink-0"
                      title="Eliminar documento"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-white/[0.06]">
                    <span className="text-[11px] text-zinc-500">
                      {new Date(a.created_at).toLocaleDateString('es-CL')}
                    </span>
                    <button
                      onClick={() => setOpenId(a.id)}
                      className="text-xs font-medium text-amber-300 hover:text-amber-200 flex items-center gap-1"
                    >
                      Abrir / Descargar <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Uploaded Knowledge Docs */}
      {uploadedDocs.length > 0 && (
        <section className="space-y-3 pt-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Archivos Subidos a Memoria ({uploadedDocs.length})
          </h2>
          <div className="space-y-2">
            {uploadedDocs.map((m) => (
              <div key={m.id} className="glass-card rounded-xl p-4">
                <div className="text-sm font-medium text-white">{m.title}</div>
                <p className="text-xs text-zinc-400 mt-1 line-clamp-3">{m.content}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {openId && <ArtifactViewerModal artifactId={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}
