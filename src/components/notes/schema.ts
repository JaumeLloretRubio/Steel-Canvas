import { BlockNoteSchema, defaultBlockSpecs, defaultInlineContentSpecs } from '@blocknote/core';
import { createReactBlockSpec, createReactInlineContentSpec } from '@blocknote/react';
import { createElement } from 'react';
import { CodeSnippetBlock } from './blocks/CodeSnippetBlock';
import { FileRefBlock } from './blocks/FileRefBlock';
import { Model3DBlock } from './blocks/Model3DBlock';
import { NodeRefChip } from './blocks/NodeRefChip';

/** Read-only code snippet sourced from a local file (optionally a line range). */
const codeSnippetSpec = createReactBlockSpec(
    {
        type: 'codeSnippet' as const,
        propSchema: {
            filePath: { default: '' },
            lang: { default: 'javascript' },
            fromLine: { default: 0 },
            toLine: { default: 0 },
        },
        content: 'none' as const,
    },
    {
        render: (props: any) => createElement(CodeSnippetBlock, {
            filePath: props.block.props.filePath,
            lang: props.block.props.lang,
            fromLine: props.block.props.fromLine,
            toLine: props.block.props.toLine,
        }),
    }
);

/** Reference chip to a local file (navigates to its node or opens it). */
const fileRefSpec = createReactBlockSpec(
    {
        type: 'fileRef' as const,
        propSchema: {
            filePath: { default: '' },
        },
        content: 'none' as const,
    },
    {
        render: (props: any) => createElement(FileRefBlock, {
            filePath: props.block.props.filePath,
        }),
    }
);

/** Embedded 3D model viewer (obj/stl/fbx/glb/gltf) — paridad con los nodos multimedia. */
const model3dSpec = createReactBlockSpec(
    {
        type: 'model3d' as const,
        propSchema: {
            filePath: { default: '' },
        },
        content: 'none' as const,
    },
    {
        render: (props: any) => createElement(Model3DBlock, {
            filePath: props.block.props.filePath,
        }),
    }
);

/** Inline mention of another node — mirrored as a real graph edge. */
const nodeRefSpec = createReactInlineContentSpec(
    {
        type: 'nodeRef' as const,
        propSchema: {
            targetNodeId: { default: '' },
        },
        content: 'none' as const,
    },
    {
        render: (props: any) => createElement(NodeRefChip, {
            targetNodeId: props.inlineContent.props.targetNodeId,
        }),
    }
);

export const steelSchema = BlockNoteSchema.create({
    blockSpecs: {
        ...defaultBlockSpecs,
        codeSnippet: codeSnippetSpec(),
        fileRef: fileRefSpec(),
        model3d: model3dSpec(),
    },
    inlineContentSpecs: {
        ...defaultInlineContentSpecs,
        nodeRef: nodeRefSpec,
    },
});

export type SteelEditor = typeof steelSchema.BlockNoteEditor;
