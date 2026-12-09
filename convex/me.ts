import { v } from "convex/values";
import type { DataModel, Doc } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import type { GenericDatabaseReader } from "convex/server";

// Identity bridge + per-user workspace scoping.
//
// Every function here derives the caller strictly from the Convex identity
// (JWT issued by Better Auth and validated by convex/auth.config.ts) and takes
// no user argument — cross-account access is impossible by construction.

type DB = GenericDatabaseReader<DataModel>;

async function getUserBySubject(db: DB, subject: string) {
  return await db
    .query("users")
    .withIndex("by_subject", (q) => q.eq("subject", subject))
    .unique();
}

async function getWorkspaceByOwner(db: DB, ownerSubject: string) {
  return await db
    .query("workspaces")
    .withIndex("by_owner", (q) => q.eq("ownerSubject", ownerSubject))
    .unique();
}

export const syncMe = mutation({
  returns: v.object({
    user: v.object({
      _id: v.id("users"),
      subject: v.string(),
      email: v.string(),
      name: v.string(),
      imageUrl: v.union(v.null(), v.string()),
    }),
    workspace: v.object({
      _id: v.id("workspaces"),
      ownerSubject: v.string(),
      name: v.string(),
    }),
  }),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      throw new Error("Unauthenticated");
    }
    const subject = identity.subject;

    let user: Doc<"users"> | null = await getUserBySubject(ctx.db, subject);
    if (!user) {
      const userId = await ctx.db.insert("users", {
        subject,
        authId: subject,
        email: identity.email ?? "",
        name: identity.name ?? identity.email ?? "Anonymous",
        imageUrl: identity.pictureUrl ?? null,
        createdAt: Date.now(),
      });
      user = await ctx.db.get(userId);
      if (!user) {
        throw new Error("User sync failed");
      }
    }

    let workspace: Doc<"workspaces"> | null = await getWorkspaceByOwner(
      ctx.db,
      subject,
    );
    if (!workspace) {
      const workspaceId = await ctx.db.insert("workspaces", {
        ownerSubject: subject,
        name: user.name ? `${user.name}'s workspace` : "My workspace",
        createdAt: Date.now(),
      });
      workspace = await ctx.db.get(workspaceId);
      if (!workspace) {
        throw new Error("Workspace creation failed");
      }
    }

    return {
      user: {
        _id: user._id,
        subject: user.subject,
        email: user.email,
        name: user.name,
        imageUrl: user.imageUrl,
      },
      workspace: {
        _id: workspace._id,
        ownerSubject: workspace.ownerSubject,
        name: workspace.name,
      },
    };
  },
});

export const getMe = query({
  returns: v.union(
    v.null(),
    v.object({
      user: v.object({
        _id: v.id("users"),
        subject: v.string(),
        email: v.string(),
        name: v.string(),
        imageUrl: v.union(v.null(), v.string()),
      }),
      workspace: v.object({
        _id: v.id("workspaces"),
        ownerSubject: v.string(),
        name: v.string(),
      }),
    }),
  ),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      return null;
    }
    const user = await getUserBySubject(ctx.db, identity.subject);
    if (!user) {
      return null;
    }
    const workspace = await getWorkspaceByOwner(ctx.db, identity.subject);
    if (!workspace) {
      return null;
    }
    return {
      user: {
        _id: user._id,
        subject: user.subject,
        email: user.email,
        name: user.name,
        imageUrl: user.imageUrl,
      },
      workspace: {
        _id: workspace._id,
        ownerSubject: workspace.ownerSubject,
        name: workspace.name,
      },
    };
  },
});

export const getMyWorkspace = query({
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("workspaces"),
      ownerSubject: v.string(),
      name: v.string(),
    }),
  ),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      return null;
    }
    return await getWorkspaceByOwner(ctx.db, identity.subject);
  },
});
