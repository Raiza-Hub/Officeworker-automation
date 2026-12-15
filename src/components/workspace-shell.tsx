"use client";

import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@convex/_generated/api";
import { authClient } from "@/lib/auth-client";
import { syncDraftSubject, useWorkflowDraft } from "@/lib/workflow-draft-store";
import { Button } from "@/components/ui/button";
import { UserProfileMenu } from "@/components/user-profile-menu";
import { Wave } from "@/components/ui/wave";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export function WorkspaceShell() {
  const router = useRouter();
  const syncMe = useMutation(api.me.syncMe);
  const me = useQuery(api.me.getMe);
  const workflows = useQuery(api.workflows.listMine);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    void syncMe().catch(() => undefined);
  }, [syncMe]);

  useEffect(() => {
    if (!me) return;
    syncDraftSubject(me.user.subject);
  }, [me]);

  const signOut = async () => {
    await authClient.signOut();
    router.push("/sign-in");
    router.refresh();
  };

  // A new workflow is just a cleared draft: `/` opens the blank editor and the
  // workflow row is created lazily on the first save/run.
  const onCreate = () => {
    setCreating(true);
    useWorkflowDraft.getState().reset();
    router.push("/");
  };

  if (!me) {
    return (
      <main className="flex min-h-svh items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-muted-foreground">
          <Wave className="h-4 w-8 text-foreground/70" />
          <p className="text-sm">Loading workspace…</p>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-svh flex-col p-6">
      <header className="flex items-center justify-between">
        <span className="text-sm font-semibold">Officeworker Automation</span>
        <UserProfileMenu
          name={me.user.name}
          email={me.user.email}
          imageUrl={me.user.imageUrl}
          onSignOut={() => void signOut()}
        />
      </header>

      <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 py-10">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{me.workspace.name}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Your private workspace. Workflows you build live here.
            </p>
          </div>
          <Button onClick={() => void onCreate()} disabled={creating}>
            {creating ? "Creating…" : "New workflow"}
          </Button>
        </div>

        {workflows && workflows.length > 0 ? (
          <div className="grid gap-3">
            {workflows.map((workflow) => (
              <button
                key={workflow._id}
                type="button"
                onClick={() => router.push(`/workflows/${workflow._id}`)}
                className="rounded-lg border bg-card p-4 text-left transition-colors hover:bg-accent"
              >
                <div className="font-medium">{workflow.name}</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {workflow.graph.nodes.length} nodes · Updated{" "}
                  {new Date(workflow.updatedAt).toLocaleString()}
                </div>
              </button>
            ))}
          </div>
        ) : (
          <Card className="border-dashed">
            <CardHeader className="text-center">
              <CardTitle className="text-lg">No workflows yet</CardTitle>
              <CardDescription>
                Create a workflow to start building an automation graph.
              </CardDescription>
            </CardHeader>
            <CardContent className="text-center">
              <Button onClick={() => void onCreate()} disabled={creating}>
                {creating ? "Creating…" : "Create workflow"}
              </Button>
            </CardContent>
          </Card>
        )}
      </div>
    </main>
  );
}
