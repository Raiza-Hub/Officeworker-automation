import { WorkflowEditor } from "@/components/workflow-editor";

// Root is the draft editor: a blank canvas backed by the user's persisted
// draft. The workflow row is created lazily on first save/run, at which point
// the URL is swapped to /workflows/<id>. Redirect gating lives in src/proxy.ts;
// data protection lives in the Convex functions (identity-validated on every
// call).
export default function HomePage() {
  return <WorkflowEditor />;
}
