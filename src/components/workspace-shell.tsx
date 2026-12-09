"use client";

import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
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
  const me = useQuery(api.me.getMe);

  // Idempotent fallback: trigger creates the record on sign-up; this covers
  // any case where the trigger didn't run (e.g. existing auth user).
  useEffect(() => {
    void syncMe().catch(() => undefined);
  }, [syncMe]);

  const signOut = async () => {
    await authClient.signOut();
    router.push("/sign-in");
    router.refresh();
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

      <div className="flex flex-1 items-center justify-center">
        <Card className="w-full max-w-md border-dashed">
          <CardHeader className="text-center">
            <CardTitle className="text-lg">{me.workspace.name}</CardTitle>
            <CardDescription>
              Your private workspace. Workflows you build live here — nobody else
              can see or run them.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-center text-sm text-muted-foreground">
            No workflows yet. The workflow canvas is coming in the next release.
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
