import * as Minio from 'minio'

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

export async function deleteFile(path: string) {
  await minioClient.removeObject(BUCKET, path)
}

export async function deletePrefix(prefix: string) {
  return new Promise((resolve, reject) => {
    const objects = minioClient.listObjects(BUCKET, prefix, true)
    const objectsStream = objects.on('data', (obj) => {
      if (obj.name) {
        minioClient.removeObject(BUCKET, obj.name).catch(reject)
      }
    })
    objectsStream.on('error', reject)
    objectsStream.on('end', resolve)
  })
}

export function getFileUrl(path: string): string {
  const endpoint = process.env.MINIO_ENDPOINT || 'localhost:9000'
  const ssl = process.env.MINIO_USE_SSL === 'true'
  const protocol = ssl ? 'https' : 'http'
  return `${protocol}://${endpoint}/${BUCKET}/${path}`
}

export default minioClient
