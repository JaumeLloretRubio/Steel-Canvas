import React, { Suspense } from 'react';
import { useStore } from '../../../store/useStore';
import { Box } from 'lucide-react';

const LazyModelViewer = React.lazy(() => import('../../ui/ModelViewer').then(m => ({ default: m.ModelViewer })));

/** Embedded 3D model viewer block (obj/stl/fbx/glb/gltf from a local path). */
export const Model3DBlock = ({ filePath }: { filePath: string }) => {
    const theme = useStore(s => s.theme);
    const ext = (filePath.split('.').pop() || '').toLowerCase();
    const name = filePath.split(/[\\/]/).pop() || filePath;

    if (!filePath) {
        return (
            <div className={`flex items-center gap-2 px-3 py-2 rounded-md border text-sm ${theme === 'dark' ? 'border-neutral-800 text-neutral-500' : 'border-neutral-200 text-neutral-400'}`}>
                <Box className="w-4 h-4" /> No model selected
            </div>
        );
    }

    return (
        <div className={`w-full rounded-md overflow-hidden border ${theme === 'dark' ? 'border-neutral-800 bg-[#131313]' : 'border-neutral-200 bg-neutral-50'}`}>
            <div className={`flex items-center gap-2 px-3 py-1.5 text-xs border-b ${theme === 'dark' ? 'text-neutral-400 border-neutral-800' : 'text-neutral-500 border-neutral-200'}`}>
                <Box className="w-3.5 h-3.5" />
                <span className="truncate" title={filePath}>{name}</span>
            </div>
            <div className="w-full h-[380px]">
                <Suspense fallback={
                    <div className={`w-full h-full flex items-center justify-center text-sm ${theme === 'dark' ? 'text-neutral-500' : 'text-neutral-400'}`}>
                        Loading 3D viewer...
                    </div>
                }>
                    <LazyModelViewer filePath={filePath} fileType={ext} theme={theme} />
                </Suspense>
            </div>
        </div>
    );
};
