import { AwsClient } from "aws4fetch";

const R2_TLD = "r2.cloudflarestorage.com";

export function r2ConfigFromEnv(env: Record<string, string | undefined>) {
  const { R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY } = env;
  if (!R2_ACCOUNT_ID || !R2_BUCKET || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY) {
    throw new Error("R2 storage is not configured (missing R2_* environment variables)");
  }
  return {
    accountId: R2_ACCOUNT_ID,
    bucket: R2_BUCKET,
    accessKeyId: R2_ACCESS_KEY_ID,
    secretAccessKey: R2_SECRET_ACCESS_KEY,
  };
}

// Keys are scoped by owner → workflow → node → file+version, and every version
// gets a fresh key so objects are append-only (nothing is ever overwritten).
export function r2ObjectKey(parts: {
  ownerSubject: string;
  workflowId: string;
  nodeId: string;
  fileId: string;
  version: number;
  name: string;
}) {
  const safeName = parts.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  return [
    "u",
    parts.ownerSubject,
    "w",
    parts.workflowId,
    "n",
    parts.nodeId,
    `${parts.fileId}-v${parts.version}-${safeName}`,
  ].join("/");
}

export async function presignR2(
  config: ReturnType<typeof r2ConfigFromEnv>,
  opts: { objectKey: string; method: "PUT" | "GET"; mimeType?: string; expiresSeconds?: number },
): Promise<string> {
  const client = new AwsClient({
    service: "s3",
    region: "auto",
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
  });
  const url = new URL(
    `https://${config.bucket}.${config.accountId}.${R2_TLD}/${opts.objectKey}`,
  );
  url.searchParams.set("X-Amz-Expires", String(opts.expiresSeconds ?? 900));
  const headers = opts.mimeType
    ? { "Content-Type": opts.mimeType }
    : undefined;
  const signed = await client.sign(
    new Request(url, { method: opts.method, headers }),
    { aws: { signQuery: true, allHeaders: true } },
  );
  return signed.url;
}

export async function deleteR2Object(
  config: ReturnType<typeof r2ConfigFromEnv>,
  objectKey: string,
): Promise<void> {
  const client = new AwsClient({
    service: "s3",
    region: "auto",
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
  });
  const url = new URL(
    `https://${config.bucket}.${config.accountId}.${R2_TLD}/${objectKey}`,
  );
  const signed = await client.sign(new Request(url, { method: "DELETE" }), {
    aws: { signQuery: false },
  });
  const res = await fetch(signed);
  if (!res.ok && res.status !== 404) {
    throw new Error(`R2 delete failed (${res.status})`);
  }
}

// Copy a chat upload into a File node's own object key. Keeping a distinct
// object means deleting the workflow File node cannot remove the chat upload.
export async function copyR2Object(
  config: ReturnType<typeof r2ConfigFromEnv>,
  args: { sourceObjectKey: string; destinationObjectKey: string },
): Promise<void> {
  const client = new AwsClient({
    service: "s3",
    region: "auto",
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
  });
  const url = new URL(
    `https://${config.bucket}.${config.accountId}.${R2_TLD}/${args.destinationObjectKey}`,
  );
  const encodedSourceKey = args.sourceObjectKey.split("/").map(encodeURIComponent).join("/");
  const request = new Request(url, {
    method: "PUT",
    headers: {
      "x-amz-copy-source": `/${encodeURIComponent(config.bucket)}/${encodedSourceKey}`,
      "x-amz-metadata-directive": "COPY",
    },
  });
  const signed = await client.sign(request, { aws: { signQuery: false, allHeaders: true } });
  const response = await fetch(signed);
  const body = await response.text();
  if (!response.ok || /<Error(?:\s|>)/i.test(body)) {
    const detail = body.slice(0, 240);
    throw new Error(`R2 file copy failed (${response.status})${detail ? `: ${detail}` : ""}`);
  }
}
