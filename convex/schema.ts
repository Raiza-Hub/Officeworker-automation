import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// App-level schema. Better Auth tables live in the locally installed
// convex/betterAuth component (convex/betterAuth/schema.ts).
export default defineSchema({
  // App-level user record, synced from the authenticated identity on first
  // sign-in (and kept fresh by Better Auth triggers).
  users: defineTable({
    subject: v.string(),
    authId: v.optional(v.string()),
    email: v.string(),
    name: v.string(),
    imageUrl: v.union(v.null(), v.string()),
    createdAt: v.number(),
  })
    .index("by_subject", ["subject"])
    .index("by_authId", ["authId"]),

  // Per-user workspace root. All workflows/runs/files are scoped through it.
  workspaces: defineTable({
    ownerSubject: v.string(),
    name: v.string(),
    createdAt: v.number(),
  }).index("by_owner", ["ownerSubject"]),
});
