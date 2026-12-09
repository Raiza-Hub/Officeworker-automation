import { SignInCard } from "@/components/sign-in-card";

// Redirect gating lives in src/proxy.ts; data protection lives in the Convex
// functions (identity-validated on every call).
export default function SignInPage() {
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <SignInCard />
    </main>
  );
}
