import { WorkspaceShell } from "@/components/workspace-shell";

// Redirect gating lives in src/proxy.ts; data protection lives in the Convex
// functions (identity-validated on every call).
export default function HomePage() {
  return <WorkspaceShell />;
}
