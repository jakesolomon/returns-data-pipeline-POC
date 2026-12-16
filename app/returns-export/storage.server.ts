import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const LINK_SECONDS = 60;

/** Reads the region and credentials from the AWS_ environment variables. */
function connect() {
  const bucket = process.env.S3_BUCKET;
  if (!bucket) {
    throw new Error("S3_BUCKET isn't set. See the README's S3 bucket section.");
  }
  return { client: new S3Client({}), bucket };
}

export async function uploadJsonl(key: string, body: string): Promise<void> {
  const { client, bucket } = connect();
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: "application/jsonl; charset=utf-8",
    }),
  );
}

/** Returns a link that downloads the file and stops working after a minute. */
export async function downloadLink(key: string): Promise<string> {
  const { client, bucket } = connect();
  const filename = key.split("/").at(-1);
  return getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ResponseContentDisposition: `attachment; filename="${filename}"`,
    }),
    { expiresIn: LINK_SECONDS },
  );
}
