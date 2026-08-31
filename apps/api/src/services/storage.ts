import * as Minio from 'minio'
import { Readable } from 'stream'

const minioClient = new Minio.Client({
  endPoint: process.env.MINIO_ENDPOINT!.split(':')[0],
  port: parseInt(process.env.MINIO_ENDPOINT!.split(':')[1] || '9000'),
  useSSL: process.env.MINIO_USE_SSL === 'true',
  accessKey: process.env.MINIO_ACCESS_KEY!,
  secretKey: process.env.MINIO_SECRET_KEY!,
})

const BUCKET = process.env.MINIO_BUCKET!

export async function ensureBucket() {
  const exists = await minioClient.bucketExists(BUCKET)
  if (!exists) {
    await minioClient.makeBucket(BUCKET)
  }
}

export async function uploadFile(
  path: string,
  buffer: Buffer,
  mimeType: string
) {
  await minioClient.putObject(BUCKET, path, buffer, buffer.length, { 'Content-Type': mimeType })
  return `/${BUCKET}/${path}`
}

export async function downloadFile(path: string): Promise<Buffer> {
  const stream = await minioClient.getObject(BUCKET, path)
  const chunks: Buffer[] = []
  return new Promise((resolve, reject) => {
    stream.on('data', (chunk) => chunks.push(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(Buffer.concat(chunks)))
  })
}

export async function getObjectStream(path: string): Promise<Readable> {
  const stream = await minioClient.getObject(BUCKET, path)
  return stream as unknown as Readable
}

export async function statObject(path: string) {
  return minioClient.statObject(BUCKET, path)
}

export async function composeObjects(destPath: string, partPaths: string[]) {
  const destOpts = new Minio.CopyDestinationOptions({
    Bucket: BUCKET,
    Object: destPath,
  })
  const sourceList = partPaths.map((p) => new Minio.CopySourceOptions({
    Bucket: BUCKET,
    Object: p,
  }))
  return minioClient.composeObject(destOpts, sourceList)
}

export async function deleteFile(path: string) {
  await minioClient.removeObject(BUCKET, path)
}

export async function deletePrefix(prefix: string) {
  const objects: string[] = await new Promise((resolve, reject) => {
    const names: string[] = []
    const stream = minioClient.listObjects(BUCKET, prefix, true)
    stream.on('data', (obj) => {
      if (obj.name) names.push(obj.name)
    })
    stream.on('error', reject)
    stream.on('end', () => resolve(names))
  })

  if (objects.length === 0) return

  await minioClient.removeObjects(BUCKET, objects)
}

export function getFileUrl(path: string): string {
  const endpoint = process.env.MINIO_ENDPOINT || 'localhost:9000'
  const ssl = process.env.MINIO_USE_SSL === 'true'
  const protocol = ssl ? 'https' : 'http'
  return `${protocol}://${endpoint}/${BUCKET}/${path}`
}

export default minioClient
