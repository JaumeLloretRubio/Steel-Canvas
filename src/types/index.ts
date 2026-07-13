export type Node = {
  id: string;
  x: number;
  y: number;
  name: string;
  summary: string;
  type: string;
  filePath?: string; // Absolute path of the local OS file
  folderId?: string;
  radius?: number; // Optional radius for improved arrow intersection math
  tags?: string[];
  color?: string; // Tailwind color class or hex for aesthetic coloring
  isReadonly?: boolean; // Determines if user can rename or edit content
  ownerId?: string; // PeerId of the peer who owns this node (for P2P file sharing)
  notesImported?: boolean; // One-time legacy summary -> block doc migration marker
  notionImported?: boolean; // Legacy name of notesImported, persisted in older .steel files
};

export type StrokeData = {
  id: string;
  type: 'path' | 'line' | 'rect' | 'circle' | 'triangle';
  points?: [number, number][];
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  color: string;
  strokeWidth: number;
  timestamp: number;
};

export type Edge = {
  id: string;
  source: string;
  target: string;
  type?: string;
  color?: string;
  routing?: 'straight' | 'bezier' | 'step';
  stroke?: 'solid' | 'dashed' | 'dotted';
};

export type Folder = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  name: string;
  tags?: string[];
  color?: string;
};

export type Transform = {
  x: number;
  y: number;
  scale: number;
};

export type CommandDefinition = {
  name: string;
  description: string;
  args: string[];
};

export type CliState = {
  history: string[];
  historyIndex: number;
  currentInput: string;
};
