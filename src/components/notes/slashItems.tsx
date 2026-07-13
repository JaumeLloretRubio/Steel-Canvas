import { insertOrUpdateBlockForSlashMenu } from '@blocknote/core';
import { getDefaultReactSlashMenuItems, DefaultReactSuggestionItem } from '@blocknote/react';
import { open } from '@tauri-apps/plugin-dialog';
import { convertFileSrc } from '@tauri-apps/api/core';
import { FileCode, Paperclip, Image, Video, Music, AtSign, Box } from 'lucide-react';
import { isMobile } from '../../lib/platform';
import { useStore } from '../../store/useStore';
import { nodeTypeIcon } from './shared';
import { EXT_TO_PRISM } from './blocks/CodeSnippetBlock';

const pickFile = async (name: string, extensions?: string[]): Promise<string | null> => {
    const file = await open({ multiple: false, filters: extensions ? [{ name, extensions }] : undefined });
    if (!file) return null;
    return Array.isArray(file) ? file[0] : (file as string);
};

const fileExt = (path: string): string => (path.split('.').pop() || '').toLowerCase();

/** Steel-specific slash menu items appended to the BlockNote defaults. */
export const getSteelSlashMenuItems = (editor: any): DefaultReactSuggestionItem[] => {
    const items: DefaultReactSuggestionItem[] = [...getDefaultReactSlashMenuItems(editor)];

    // Native file dialogs are desktop-only
    if (!isMobile()) {
        items.push(
            {
                title: 'Code Snippet',
                subtext: 'Embed code from a local source file',
                aliases: ['code', 'snippet', 'file'],
                group: 'Steel',
                icon: <FileCode className="w-4 h-4" />,
                onItemClick: async () => {
                    const path = await pickFile('Source file');
                    if (!path) return;
                    insertOrUpdateBlockForSlashMenu(editor, {
                        type: 'codeSnippet',
                        props: { filePath: path, lang: EXT_TO_PRISM[fileExt(path)] || 'javascript' },
                    } as any);
                },
            },
            {
                title: 'File Reference',
                subtext: 'Link to a local file',
                aliases: ['ref', 'attach', 'file'],
                group: 'Steel',
                icon: <Paperclip className="w-4 h-4" />,
                onItemClick: async () => {
                    const path = await pickFile('Any file');
                    if (!path) return;
                    insertOrUpdateBlockForSlashMenu(editor, {
                        type: 'fileRef',
                        props: { filePath: path },
                    } as any);
                },
            },
            {
                title: 'Local Image',
                subtext: 'Embed an image from disk',
                aliases: ['image', 'img', 'picture', 'media'],
                group: 'Steel',
                icon: <Image className="w-4 h-4" />,
                onItemClick: async () => {
                    const path = await pickFile('Image', ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico']);
                    if (!path) return;
                    // Blob URLs are blocked in Tauri's webview — use the asset protocol
                    insertOrUpdateBlockForSlashMenu(editor, {
                        type: 'image',
                        props: { url: convertFileSrc(path), name: path.split(/[\\/]/).pop() },
                    } as any);
                },
            },
            {
                title: 'Local Video',
                subtext: 'Embed a video from disk',
                aliases: ['video', 'movie', 'media'],
                group: 'Steel',
                icon: <Video className="w-4 h-4" />,
                onItemClick: async () => {
                    const path = await pickFile('Video', ['mp4', 'webm']);
                    if (!path) return;
                    insertOrUpdateBlockForSlashMenu(editor, {
                        type: 'video',
                        props: { url: convertFileSrc(path), name: path.split(/[\\/]/).pop() },
                    } as any);
                },
            },
            {
                title: 'Local 3D Model',
                subtext: 'Embed a 3D model from disk (obj, stl, glb…)',
                aliases: ['3d', 'model', 'obj', 'stl', 'glb', 'media'],
                group: 'Steel',
                icon: <Box className="w-4 h-4" />,
                onItemClick: async () => {
                    const path = await pickFile('3D model', ['obj', 'stl', 'fbx', 'glb', 'gltf']);
                    if (!path) return;
                    insertOrUpdateBlockForSlashMenu(editor, {
                        type: 'model3d',
                        props: { filePath: path },
                    } as any);
                },
            },
            {
                title: 'Local Audio',
                subtext: 'Embed an audio file from disk',
                aliases: ['audio', 'sound', 'music', 'media'],
                group: 'Steel',
                icon: <Music className="w-4 h-4" />,
                onItemClick: async () => {
                    const path = await pickFile('Audio', ['mp3', 'wav', 'flac', 'ogg', 'aac', 'm4a']);
                    if (!path) return;
                    insertOrUpdateBlockForSlashMenu(editor, {
                        type: 'audio',
                        props: { url: convertFileSrc(path), name: path.split(/[\\/]/).pop() },
                    } as any);
                },
            },
        );
    }

    items.push({
        title: 'Node Reference',
        subtext: 'Mention another node (creates an arrow)',
        aliases: ['node', 'mention', 'link', 'arrow', 'edge'],
        group: 'Steel',
        icon: <AtSign className="w-4 h-4" />,
        onItemClick: () => {
            // Hand off to the @ mention menu
            editor.getExtension?.('suggestionMenu')?.openSuggestionMenu('@');
        },
    });

    return items;
};

/** Items for the @ mention menu: one entry per node in the canvas. */
export const getNodeMentionItems = (editor: any, currentNodeId: string): DefaultReactSuggestionItem[] => {
    const nodes = useStore.getState().nodes
        .filter(n => n.id !== currentNodeId)
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

    return nodes.map(node => {
        const Icon = nodeTypeIcon(node.type);
        return {
            title: node.name || 'Unnamed',
            subtext: node.summary ? node.summary.slice(0, 60) : undefined,
            group: 'Nodes',
            icon: <Icon className="w-4 h-4" />,
            onItemClick: () => {
                editor.insertInlineContent([
                    { type: 'nodeRef', props: { targetNodeId: node.id } },
                    ' ',
                ]);
            },
        };
    });
};
