import { createClient, type AuthFunctions } from "@convex-dev/better-auth";
import { convex } from "@convex-dev/better-auth/plugins";
import type { GenericCtx } from "@convex-dev/better-auth/utils";
import type { BetterAuthOptions } from "better-auth";
import { betterAuth } from "better-auth";
import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import authConfig from "./auth.config";
import authSchema from "./betterAuth/schema";

// Trigger events are forwarded by these app-level internal mutations so the
// component can run the hooks below in the same transaction.
const authFunctions: AuthFunctions = internal.auth;

// Better Auth component, locally installed: auth tables live in the
// convex/betterAuth component, our app tables live in convex/schema.ts.
export const authComponent = createClient<DataModel, typeof authSchema>(
  components.betterAuth,
  {
    local: { schema: authSchema },
    verbose: false,
    triggers: {
      user: {
        // Keep the app-level user + private workspace in sync in the same
        // transaction as the Better Auth user write.
        onCreate: async (ctx, doc) => {
          const existing = await ctx.db
            .query("users")
            .withIndex("by_subject", (q) => q.eq("subject", doc._id))
            .unique();
          if (!existing) {
            await ctx.db.insert("users", {
              subject: doc._id,
              authId: doc._id,
              email: doc.email,
              name: doc.name,
              imageUrl: doc.image ?? null,
              createdAt: Date.now(),
            });
          }
          const workspace = await ctx.db
            .query("workspaces")
            .withIndex("by_owner", (q) => q.eq("ownerSubject", doc._id))
            .unique();
          if (!workspace) {
            await ctx.db.insert("workspaces", {
              ownerSubject: doc._id,
              name: doc.name ? `${doc.name}'s workspace` : "My workspace",
              createdAt: Date.now(),
            });
          }
        },
        onUpdate: async (ctx, newDoc) => {
          const user = await ctx.db
            .query("users")
            .withIndex("by_authId", (q) => q.eq("authId", newDoc._id))
            .unique();
          if (user) {
            await ctx.db.patch(user._id, {
              email: newDoc.email,
              name: newDoc.name,
              imageUrl: newDoc.image ?? null,
            });
          } else {
            await ctx.db.insert("users", {
              subject: newDoc._id,
              authId: newDoc._id,
              email: newDoc.email,
              name: newDoc.name,
              imageUrl: newDoc.image ?? null,
              createdAt: Date.now(),
            });
          }
        },
      },
    },
    authFunctions,
  },
);

// Generated internal mutations that forward trigger events to the hooks above.
export const { onCreate, onUpdate, onDelete } = authComponent.triggersApi();

// Better Auth options. Google is the only sign-in method in v1.
export const createAuthOptions = (ctx: GenericCtx<DataModel>) => {
  return {
    appName: "Officeworker Automation",
    baseURL: process.env.SITE_URL,
    secret: process.env.BETTER_AUTH_SECRET,
    database: authComponent.adapter(ctx),
    emailAndPassword: {
      enabled: false,
    },
    socialProviders: {
      google: {
        clientId: process.env.GOOGLE_CLIENT_ID as string,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
      },
    },
    plugins: [convex({ authConfig })],
  } satisfies BetterAuthOptions;
};

// Better Auth instance
export const createAuth = (ctx: GenericCtx<DataModel>) => {
  return betterAuth(createAuthOptions(ctx));
};
