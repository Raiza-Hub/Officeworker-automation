"use client";

import type { Edge, Node } from "@xyflow/react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  createUserScopedStorage,
  type KeyValueStorage,
} from "./workflow-draft-storage";
import type { WorkflowNodeData, WorkflowNodeType } from "./workflow-graph";

export type DraftNode = Node<WorkflowNodeData, WorkflowNodeType>;

export type WorkflowDraft = {
  workflowId: string | null;
  ownerSubject: string | null;
  name: string;
  nodes: DraftNode[];
  edges: Edge[];
  // Local edit clock used to decide whether the draft or the server graph is
  // newer when a saved workflow page loads.
  graphUpdatedAt: number;
  // Last server `updatedAt` this draft was reconciled/saved against.
  savedAt: number | null;
};

// Transient state for a saved workflow opened at /workflows/<id>. It is never
// persisted, so opening an existing workflow never overwrites the `/` draft.
type EditorState = {
  workflowId: string | null;
  name: string;
  nodes: DraftNode[];
  edges: Edge[];
};

type DraftActions = {
  // Persisted `/` draft actions.
  setName: (name: string) => void;
  setNodes: (nodes: DraftNode[]) => void;
  setEdges: (edges: Edge[]) => void;
  bindWorkflow: (workflowId: string, ownerSubject: string) => void;
  reset: () => void;
  hydrateDraft: (draft: WorkflowDraft) => void;
  // Transient saved-workflow editor actions.
  setEditorName: (name: string) => void;
  setEditorNodes: (nodes: DraftNode[]) => void;
  setEditorEdges: (edges: Edge[]) => void;
  hydrateEditor: (editor: EditorState) => void;
};

export type WorkflowDraftState = {
  draft: WorkflowDraft;
  editor: EditorState;
} & DraftActions;

const STORE_NAME = "draft";

const noopStorage: KeyValueStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

const baseStorage: KeyValueStorage =
  typeof window !== "undefined" ? window.localStorage : noopStorage;

let currentSubject: string | null = null;
let hydratedSubject: string | null | undefined = undefined;

const userStorage = createUserScopedStorage(() => currentSubject, baseStorage);

export function emptyDraft(): WorkflowDraft {
  return {
    workflowId: null,
    ownerSubject: null,
    name: "",
    nodes: [],
    edges: [],
    graphUpdatedAt: 0,
    savedAt: null,
  };
}

export function emptyEditor(): EditorState {
  return { workflowId: null, name: "", nodes: [], edges: [] };
}

export const useWorkflowDraft = create<WorkflowDraftState>()(
  persist(
    (set) => ({
      draft: emptyDraft(),
      editor: emptyEditor(),
      setName: (name) =>
        set((state) => ({ draft: { ...state.draft, name, graphUpdatedAt: Date.now() } })),
      setNodes: (nodes) =>
        set((state) => ({ draft: { ...state.draft, nodes, graphUpdatedAt: Date.now() } })),
      setEdges: (edges) =>
        set((state) => ({ draft: { ...state.draft, edges, graphUpdatedAt: Date.now() } })),
      bindWorkflow: (workflowId, ownerSubject) =>
        set((state) => ({
          draft: {
            ...state.draft,
            workflowId,
            ownerSubject,
            // Bump the edit clock so an unsaved draft beats the freshly created
            // row (whose `updatedAt` is "now") after a refresh.
            graphUpdatedAt: Math.max(state.draft.graphUpdatedAt, Date.now()),
          },
        })),
      reset: () => set({ draft: emptyDraft() }),
      hydrateDraft: (draft) => set({ draft }),
      setEditorName: (name) => set((state) => ({ editor: { ...state.editor, name } })),
      setEditorNodes: (nodes) => set((state) => ({ editor: { ...state.editor, nodes } })),
      setEditorEdges: (edges) => set((state) => ({ editor: { ...state.editor, edges } })),
      hydrateEditor: (editor) => set({ editor }),
    }),
    {
      name: STORE_NAME,
      storage: createJSONStorage(() => userStorage),
      skipHydration: true,
      partialize: (state) => ({ draft: state.draft }),
    },
  ),
);

// Point the persisted draft at the signed-in user. In-memory state is cleared
// while the storage subject is null, so switching accounts never writes one
// user's blank draft over another user's saved draft. Then rehydrate from the
// new subject's localStorage key (if any).
export function syncDraftSubject(subject: string | null): void {
  if (subject === hydratedSubject) return;
  currentSubject = null;
  useWorkflowDraft.setState({ draft: emptyDraft(), editor: emptyEditor() });
  currentSubject = subject;
  hydratedSubject = subject;
  if (subject) {
    void useWorkflowDraft.persist.rehydrate();
  }
}
