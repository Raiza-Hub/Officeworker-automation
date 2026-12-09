"use client";

import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@convex/_generated/api";
import { authClient } from "@/lib/auth-client";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function WorkspaceShell() {
  const router = useRouter();
  const syncMe = useMutation(api.me.syncMe);
  const createWorkflow = useMutation(api.workflows.create);
  const me = useQuery(api.me.getMe);
  const workflows = useQuery(api.workflows.listMine);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    void syncMe().catch(() => undefined);
  }, [syncMe]);

  const signOut = async () => {
    await authClient.signOut();
    router.push("/sign-in");
    router.refresh();
  };

  const onCreate = async () => {
    setCreating(true);
    try {
      const id = await createWorkflow({ name: "Untitled workflow" });
      router.push(`/workflows/${id}`);
    } finally {
      setCreating(false);
    }
  };

  if (!me) {
    return (
      <main className="flex min-h-svh items-center justify-center p-6">
        <p className="text-sm text-muted-foreground">Loading workspace…</p>
      </main>
    );
  }

  const initials = me.user.name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

  return (
    <main className="flex min-h-svh flex-col p-6">
      <header className="flex items-center justify-between">
        <span className="text-sm font-semibold">Officeworker Automation</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="h-9 w-9 rounded-full p-0">
              <Avatar className="h-9 w-9">
                {me.user.imageUrl ? (
                  <AvatarImage src={me.user.imageUrl} alt={me.user.name} />
                ) : null}
                <AvatarFallback>{initials || "?"}</AvatarFallback>
              </Avatar>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>
              <div className="text-sm font-medium">{me.user.name}</div>
              <div className="text-xs text-muted-foreground">{me.user.email}</div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => void signOut()}>Sign out</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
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
