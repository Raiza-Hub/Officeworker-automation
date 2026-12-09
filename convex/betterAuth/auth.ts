import { createAuth } from "../auth";

// Export a static instance for Better Auth schema generation.
// This file is only imported by the `auth` CLI, never at runtime.
export const auth = createAuth({} as never);
