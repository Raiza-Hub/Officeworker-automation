import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

/**
 * Seam: public Convex functions in convex/me.ts — the identity bridge and
 * per-user workspace scoping. Tested with two mocked identities (users A and B).
 */

const aliceIdentity = {
  subject: "better-auth:alice",
  name: "Alice A",
  email: "alice@example.com",
  tokenIdentifier: "better-auth:alice",
};

const bobIdentity = {
  subject: "better-auth:bob",
  name: "Bob B",
  email: "bob@example.com",
  tokenIdentifier: "better-auth:bob",
};

test("unauthenticated caller has no user and no workspace", async () => {
  const t = convexTest(schema, import.meta.glob("./**/*.{js,ts}"));
  const me = await t.query(api.me.getMe, {});
  expect(me).toBeNull();
  const workspace = await t.query(api.me.getMyWorkspace, {});
  expect(workspace).toBeNull();
});

test("signing in syncs the caller's identity into a user record", async () => {
  const t = convexTest(schema, import.meta.glob("./**/*.{js,ts}"));
  const asAlice = t.withIdentity(aliceIdentity);
  const me = await asAlice.mutation(api.me.syncMe, {});
  expect(me.user).toMatchObject({
    subject: "better-auth:alice",
    email: "alice@example.com",
    name: "Alice A",
  });
  expect(me.workspace.ownerSubject).toBe("better-auth:alice");
});

test("syncing again does not duplicate the user or workspace", async () => {
  const t = convexTest(schema, import.meta.glob("./**/*.{js,ts}"));
  const asAlice = t.withIdentity(aliceIdentity);
  const first = await asAlice.mutation(api.me.syncMe, {});
  const second = await asAlice.mutation(api.me.syncMe, {});
  expect(second.user._id).toBe(first.user._id);
  expect(second.workspace._id).toBe(first.workspace._id);
});

test("each account sees only its own workspace", async () => {
  const t = convexTest(schema, import.meta.glob("./**/*.{js,ts}"));
  const asAlice = t.withIdentity(aliceIdentity);
  const asBob = t.withIdentity(bobIdentity);

  const alice = await asAlice.mutation(api.me.syncMe, {});
  const bob = await asBob.mutation(api.me.syncMe, {});

  expect(bob.workspace._id).not.toBe(alice.workspace._id);
  expect(bob.workspace.ownerSubject).toBe("better-auth:bob");

  const bobView = await asBob.query(api.me.getMe, {});
  expect(bobView?.user._id).not.toBe(alice.user._id);
  expect(bobView?.workspace._id).toBe(bob.workspace._id);
});
