import { Canvas } from './components/canvas/Canvas';
import { CliBar } from './components/cli/CliBar';
import { ContextMenu } from './components/ui/ContextMenu';
import { NoteEditor } from './components/ui/NoteEditor';
import { AutosaveManager } from './components/ui/AutosaveManager';
import { TagWheel } from './components/ui/TagWheel';
import { TagSearchModal } from './components/ui/TagSearchModal';
import { ExportModal } from './components/ui/ExportModal';
import { WebNodeModal } from './components/ui/WebNodeModal';
import { useStore } from './store/useStore';
import { check } from '@tauri-apps/plugin-updater';
import { listen } from '@tauri-apps/api/event';
import { useEffect } from 'react';
import { loadStateFromPath } from './lib/persistence';

function App() {
  const theme = useStore((state) => state.theme);

  useEffect(() => {
    const initUpdater = async () => {
      const { autoUpdate, licenseKey, setAutoUpdate, showError } = useStore.getState();
      if (!autoUpdate || !licenseKey) return;

      try {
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
        useStore.getState().showSuccess(`Loaded workspace: ${path.split(/[\\/]/).pop()}`);
      }
    });
    return () => { unlisten.then(fn => fn()); };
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
      <Canvas />
      <CliBar />
      <ContextMenu />
      <NoteEditor />
      <TagWheel />
      <TagSearchModal />
      <ExportModal />
      <WebNodeModal />
      <AutosaveManager />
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
      `}</style>
    </main>
  );
}

export default App;
