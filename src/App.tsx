import { Canvas } from './components/canvas/Canvas';
import { CliBar } from './components/cli/CliBar';
import { ContextMenu } from './components/ui/ContextMenu';
import { NoteEditor } from './components/ui/NoteEditor';
import { AutosaveManager } from './components/ui/AutosaveManager';
import { TagWheel } from './components/ui/TagWheel';
import { TagSearchModal } from './components/ui/TagSearchModal';
import { ExportModal } from './components/ui/ExportModal';
import { WebNodeModal } from './components/ui/WebNodeModal';
import { MobileToolbar } from './components/ui/MobileToolbar';
import { CanvasBrowser } from './components/browser/CanvasBrowser';
import { useStore } from './store/useStore';
import { listen } from '@tauri-apps/api/event';
import { useEffect } from 'react';
import { loadStateFromPath } from './lib/persistence';
import { closeCanvasToMenu } from './lib/canvasLibrary';
import { initMcpBridge } from './lib/mcpBridge';
import { isMobile } from './lib/platform';
import { Home, Network, LayoutList } from 'lucide-react';
import { lazy, Suspense } from 'react';

// BlockNote is heavy — only load it when the Notes view is activated
const NotesView = lazy(() => import('./components/notes/NotesView'));

function App() {
  const theme = useStore((state) => state.theme);
  const view = useStore((state) => state.view);
  const canvasViewMode = useStore((state) => state.canvasViewMode);
  const setCanvasViewMode = useStore((state) => state.setCanvasViewMode);

  useEffect(() => {
    if (isMobile()) return; // plugin-updater no existe en móvil
    const initUpdater = async () => {
      const { autoUpdate, licenseKey, setAutoUpdate, showError } = useStore.getState();
      if (!autoUpdate || !licenseKey) return;

      try {
        const { check } = await import('@tauri-apps/plugin-updater');
        const update = await check();
        if (update) {
          showError(`[SYSTEM] Official Update v${update.version} available. Type /update to install.`);
        }
      } catch (e) {
        console.warn("Update check failed (expected if local DIY build):", e);
        // If we are in DIY mode, checking endpoints will fail, so silently disable auto-update spam
        setAutoUpdate(false);
      }
    };
    // Delay slightly to let the UI render first
    setTimeout(initUpdater, 2000);
  }, []);

  // Show "What's New" node after a successful update
  useEffect(() => {
    const raw = localStorage.getItem('steel_pending_changelog');
    if (!raw) return;
    localStorage.removeItem('steel_pending_changelog');
    try {
      const { version, notes, date } = JSON.parse(raw);
      const { addNode, transform } = useStore.getState();
      const cx = (window.innerWidth / 2 - transform.x) / transform.scale;
      const cy = (window.innerHeight / 2 - transform.y) / transform.scale;
      const pubDate = date ? new Date(date).toLocaleDateString() : '';
      addNode({
        id: `changelog-${version}`,
        name: `What's New in v${version}`,
        type: 'md',
        x: cx - 20,
        y: cy - 20,
        summary: `# Steel v${version}\n\n${notes || 'No release notes available.'}\n\n---\n*${pubDate}*`,
        isReadonly: true,
        color: 'cyan'
      });
    } catch { /* malformed JSON — ignore */ }
  }, []);

  // Listen for .steel file opened via Windows file association
  useEffect(() => {
    const unlisten = listen<string>('open-file', async (event) => {
      const path = event.payload;
      if (path && path.endsWith('.steel')) {
        await loadStateFromPath(path);
        // File association / Explorer double-click skips the browser menu
        useStore.getState().setView('canvas');
        useStore.getState().showSuccess(`Loaded workspace: ${path.split(/[\\/]/).pop()}`);
      }
    });
    return () => { unlisten.then(fn => fn()); };
  }, []);

  // Register the MCP tool-call bridge (the Rust server is started on demand via /mcp)
  useEffect(() => {
    if (!isMobile()) initMcpBridge();
  }, []);

  // Pause CSS animations when tab is hidden to prevent GPU waste
  useEffect(() => {
    const handleVisibility = () => {
      document.body.classList.toggle('animations-paused', document.hidden);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  return (
    <main
      className={`relative w-screen h-screen overflow-hidden font-mono selection:bg-neutral-500/30 transition-colors duration-300 ${theme === 'dark' ? 'bg-[#0f0f0f] text-neutral-200' : 'bg-white text-black selection:bg-neutral-200 light-scrollbar'
        }`}
      onContextMenu={(e) => e.preventDefault()}
    >
      {view === 'browser' ? (
        <CanvasBrowser />
      ) : (
        <>
          {canvasViewMode === 'notes' ? (
            <Suspense fallback={<div className="absolute inset-0 flex items-center justify-center text-neutral-400 text-sm">Loading…</div>}>
              <NotesView />
            </Suspense>
          ) : (
            <Canvas />
          )}
          <button
            onClick={() => closeCanvasToMenu()}
            title="Save & return to library"
            aria-label="Save and return to library"
            className="fixed top-3 left-3 z-[90] border border-neutral-800 bg-[#0f0f0f]/80 backdrop-blur-sm p-2 text-neutral-500 hover:text-white hover:border-neutral-600 transition-colors"
            style={isMobile() ? { top: 'max(env(safe-area-inset-top), 28px)' } : undefined}
          >
            <Home className="w-4 h-4" />
          </button>
          <button
            onClick={() => setCanvasViewMode(canvasViewMode === 'notes' ? 'graph' : 'notes')}
            title={canvasViewMode === 'notes' ? 'Switch to graph canvas' : 'Switch to Notes view'}
            aria-label={canvasViewMode === 'notes' ? 'Switch to graph canvas' : 'Switch to Notes view'}
            className="fixed top-3 left-12 z-[90] border border-neutral-800 bg-[#0f0f0f]/80 backdrop-blur-sm p-2 text-neutral-500 hover:text-white hover:border-neutral-600 transition-colors"
            style={isMobile() ? { top: 'max(env(safe-area-inset-top), 28px)', left: '3.5rem' } : undefined}
          >
            {canvasViewMode === 'notes' ? <Network className="w-4 h-4" /> : <LayoutList className="w-4 h-4" />}
          </button>
          <CliBar />
          {canvasViewMode === 'graph' && <ContextMenu />}
          <NoteEditor />
          <TagWheel />
          <TagSearchModal />
          <ExportModal />
          <WebNodeModal />
          <MobileToolbar />
          <AutosaveManager />
        </>
      )}
      {/* Inline CSS for edge animations — no GPU hints to prevent compositor layer leak */}
      <style>{`
        @keyframes dash {
          from { stroke-dashoffset: 32; }
          to { stroke-dashoffset: 0; }
        }
        .animated-path {
          animation: dash 1s linear infinite;
        }
        .animations-paused .animated-path {
          animation-play-state: paused;
        }
        /* WCAG 2.3.3: respetar la preferencia de movimiento reducido del sistema */
        @media (prefers-reduced-motion: reduce) {
          *, *::before, *::after {
            animation-duration: 0.01ms !important;
            animation-iteration-count: 1 !important;
            transition-duration: 0.01ms !important;
          }
        }
      `}</style>
    </main>
  );
}

export default App;
