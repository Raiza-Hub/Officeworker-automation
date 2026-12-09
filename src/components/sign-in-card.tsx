"use client";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { authClient } from "@/lib/auth-client";
import { useRouter } from "next/navigation";

export function SignInCard() {
  const router = useRouter();

  const signInWithGoogle = async () => {
    await authClient.signIn.social({
      provider: "google",
      callbackURL: "/",
    });
    router.refresh();
  };

  return (
    <Card className="w-full max-w-sm">
      <CardHeader className="text-center">
        <CardTitle className="text-xl">Officeworker Automation</CardTitle>
        <CardDescription>
          Sign in to build and run your office-automation workflows.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button onClick={signInWithGoogle} className="w-full">
          Continue with Google
        </Button>
      </CardContent>
    </Card>
  );
}
