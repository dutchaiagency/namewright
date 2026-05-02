import { S3Client, PutObjectCommand, GetObjectCommand, HeadBucketCommand } from '@aws-sdk/client-s3'
import logger from './logger'
import type { ReportData } from './types'
import { validateReportData } from './anthropic'

// Lazy singleton initialization to ensure env vars are checked at runtime
let _s3: S3Client | null = null
function s3(): S3Client {
  if (!_s3) {
    if (!process.env.R2_ENDPOINT_URL && !process.env.R2_ACCOUNT_ID) {
      throw new Error('Either R2_ENDPOINT_URL or R2_ACCOUNT_ID must be provided')
    }
    if (!process.env.R2_ACCESS_KEY_ID) throw new Error('R2_ACCESS_KEY_ID is missing')
    if (!process.env.R2_SECRET_ACCESS_KEY) throw new Error('R2_SECRET_ACCESS_KEY is missing')
    if (!process.env.R2_BUCKET_NAME) throw new Error('R2_BUCKET_NAME is missing')

    _s3 = new S3Client({
      region: 'auto',
      endpoint:
        process.env.R2_ENDPOINT_URL ||
        `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      forcePathStyle: !!process.env.R2_ENDPOINT_URL, // Required for Minio
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
      },
    })
  }
  return _s3
}

export async function saveReport(reportId: string, report: ReportData): Promise<void> {
  const key = `reports/${reportId}.json`
  const bucket = process.env.R2_BUCKET_NAME

  await s3().send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: JSON.stringify(report),
      ContentType: 'application/json',
    })
  )

  logger.info({ key, reportId, event: 'r2_save' }, 'report saved to R2')
}

export async function saveReportPdf(reportId: string, pdf: Buffer): Promise<void> {
  const key = `reports/${reportId}.pdf`
  const bucket = process.env.R2_BUCKET_NAME

  await s3().send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: pdf,
      ContentType: 'application/pdf',
    })
  )

  logger.info({ key, reportId, bytes: pdf.length, event: 'r2_save_pdf' }, 'pdf saved to R2')
}

export async function getReportPdf(reportId: string): Promise<Buffer | null> {
  const key = `reports/${reportId}.pdf`
  const bucket = process.env.R2_BUCKET_NAME

  try {
    const response = await s3().send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
      })
    )

    if (!response.Body) return null

    const bytes = await response.Body.transformToByteArray()
    return Buffer.from(bytes)
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'NoSuchKey') {
      return null
    }
    logger.warn(
      { reportId, err: err instanceof Error ? err.message : String(err) },
      'R2 pdf retrieval failed'
    )
    return null
  }
}

export async function getReport(reportId: string): Promise<ReportData | null> {
  const key = `reports/${reportId}.json`
  const bucket = process.env.R2_BUCKET_NAME

  try {
    const response = await s3().send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
      })
    )

    if (!response.Body) return null

    const rawString = await response.Body.transformToString()
    const raw = JSON.parse(rawString)

    return validateReportData(raw)
  } catch (err: unknown) {
    // NoSuchKey means the report doesn't exist
    if (err instanceof Error && err.name === 'NoSuchKey') {
      return null
    }

    logger.warn(
      { reportId, err: err instanceof Error ? err.message : String(err) },
      'R2 report retrieval or validation failed'
    )
    return null
  }
}

const R2_PING_TIMEOUT_MS = 1500

export type GetReportResult =
  | { status: 'found'; report: ReportData }
  | { status: 'missing' }
  | { status: 'invalid'; error: string }
  | { status: 'storage_error'; error: string }

export async function getReportDetailed(reportId: string): Promise<GetReportResult> {
  const key = `reports/${reportId}.json`
  const bucket = process.env.R2_BUCKET_NAME

  let rawString: string
  try {
    const response = await s3().send(new GetObjectCommand({ Bucket: bucket, Key: key }))
    if (!response.Body) return { status: 'missing' }
    rawString = await response.Body.transformToString()
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'NoSuchKey') return { status: 'missing' }
    const error = err instanceof Error ? err.message : String(err)
    logger.warn({ reportId, err: error }, 'R2 report retrieval failed')
    return { status: 'storage_error', error }
  }

  let raw: unknown
  try {
    raw = JSON.parse(rawString)
  } catch (err: unknown) {
    const error = err instanceof Error ? err.message : String(err)
    logger.warn({ reportId, err: error }, 'R2 report JSON parse failed')
    return { status: 'invalid', error }
  }

  try {
    const report = validateReportData(raw)
    return { status: 'found', report }
  } catch (err: unknown) {
    const error = err instanceof Error ? err.message : String(err)
    logger.warn({ reportId, err: error }, 'R2 report schema validation failed')
    return { status: 'invalid', error }
  }
}

export type GetPdfResult =
  | { status: 'found'; buffer: Buffer }
  | { status: 'missing' }
  | { status: 'storage_error'; error: string }

export async function getReportPdfDetailed(reportId: string): Promise<GetPdfResult> {
  const key = `reports/${reportId}.pdf`
  const bucket = process.env.R2_BUCKET_NAME

  try {
    const response = await s3().send(new GetObjectCommand({ Bucket: bucket, Key: key }))
    if (!response.Body) return { status: 'missing' }
    const bytes = await response.Body.transformToByteArray()
    return { status: 'found', buffer: Buffer.from(bytes) }
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'NoSuchKey') return { status: 'missing' }
    const error = err instanceof Error ? err.message : String(err)
    logger.warn({ reportId, err: error }, 'R2 pdf retrieval failed')
    return { status: 'storage_error', error }
  }
}

export async function pingR2(): Promise<
  { ok: true; latencyMs: number } | { ok: false; error: string }
> {
  const start = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      s3().send(new HeadBucketCommand({ Bucket: process.env.R2_BUCKET_NAME! })),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('R2 ping timeout')), R2_PING_TIMEOUT_MS)
      }),
    ])
    return { ok: true, latencyMs: Date.now() - start }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    if (timer) clearTimeout(timer)
  }
}
