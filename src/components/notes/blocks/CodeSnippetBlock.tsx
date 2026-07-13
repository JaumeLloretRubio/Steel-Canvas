import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import Prism from 'prismjs';
import 'prismjs/themes/prism-tomorrow.css';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-markdown';
import 'prismjs/components/prism-rust';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-c';
import 'prismjs/components/prism-cpp';
import 'prismjs/components/prism-csharp';
import 'prismjs/components/prism-go';
import 'prismjs/components/prism-ruby';
import 'prismjs/components/prism-java';
import 'prismjs/components/prism-css';
import 'prismjs/components/prism-markup';
import { useStore } from '../../../store/useStore';
import { FileCode, RefreshCw, ExternalLink } from 'lucide-react';

export const EXT_TO_PRISM: Record<string, string> = {
    ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript',
    json: 'json', rs: 'rust', py: 'python', c: 'c', cpp: 'cpp', cs: 'csharp',
    go: 'go', rb: 'ruby', java: 'java', css: 'css', html: 'html', md: 'markdown',
};

interface CodeSnippetProps {
    filePath: string;
    lang: string;
    fromLine: number;
    toLine: number;
}

/** Read-only snippet of a local source file, with optional line range. */
export const CodeSnippetBlock = ({ filePath, lang, fromLine, toLine }: CodeSnippetProps) => {
    const theme = useStore((s) => s.theme);
    const [code, setCode] = useState('');
    const [error, setError] = useState('');
    const [reloadKey, setReloadKey] = useState(0);

    useEffect(() => {
        let cancelled = false;
        setError('');
        invoke<string>('load_file', { path: filePath })
            .then(content => {
                if (cancelled) return;
                let text = content;
                if (fromLine > 0) {
                    const lines = content.split('\n');
                    const end = toLine >= fromLine ? toLine : lines.length;
                    text = lines.slice(fromLine - 1, end).join('\n');
                }
                setCode(text);
            })
            .catch(e => { if (!cancelled) setError(String(e)); });
        return () => { cancelled = true; };
    }, [filePath, fromLine, toLine, reloadKey]);

    const grammar = Prism.languages[lang] || Prism.languages.javascript;
    const fileName = filePath.split(/[\\/]/).pop() || filePath;

    return (
        <div className={`w-full my-1 rounded-lg border overflow-hidden text-left
            ${theme === 'dark' ? 'border-neutral-800 bg-[#141414]' : 'border-neutral-200 bg-neutral-50'}`}
            contentEditable={false}>
            <div className={`flex items-center gap-2 px-3 py-1.5 text-xs border-b
                ${theme === 'dark' ? 'border-neutral-800 text-neutral-400' : 'border-neutral-200 text-neutral-500'}`}>
                <FileCode className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate" title={filePath}>{fileName}</span>
                {fromLine > 0 && (
                    <span className="opacity-60">L{fromLine}{toLine >= fromLine ? `–${toLine}` : '+'}</span>
                )}
                <span className={`ml-auto px-1.5 rounded ${theme === 'dark' ? 'bg-neutral-800' : 'bg-neutral-200'}`}>{lang}</span>
                <button
                    title="Reload from disk"
                    onClick={() => setReloadKey(k => k + 1)}
                    className="p-0.5 hover:opacity-70"
                >
                    <RefreshCw className="w-3 h-3" />
                </button>
                <button
                    title="Open in IDE"
                    onClick={async () => {
                        try {
                            await invoke('open_in_vscode', { path: filePath });
                        } catch {
                            const { openPath } = await import('@tauri-apps/plugin-opener');
                            await openPath(filePath).catch(() => { });
                        }
                    }}
                    className="p-0.5 hover:opacity-70"
                >
                    <ExternalLink className="w-3 h-3" />
                </button>
            </div>
            {error ? (
                <div className="px-3 py-2 text-xs text-red-400">{error}</div>
            ) : (
                <pre className={`px-3 py-2 text-xs font-mono overflow-x-auto max-h-[400px] overflow-y-auto whitespace-pre
                    ${theme === 'dark' ? 'text-neutral-300' : 'text-neutral-800'}`}>
                    <code dangerouslySetInnerHTML={{ __html: Prism.highlight(code, grammar, lang) }} />
                </pre>
            )}
        </div>
    );
};
