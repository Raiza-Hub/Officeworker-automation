// Type shim: `import.meta.glob` is a Vite transform-time API used by the
// convex-test harness; Vite's own types aren't resolvable from this tsconfig.
interface ImportMeta {
  glob(pattern: string): Record<string, () => Promise<unknown>>;
}
