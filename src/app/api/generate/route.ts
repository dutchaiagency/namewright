import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { validateGenerationEnv } from '@/lib/env'
import { verifyTurnstile } from '@/lib/turnstile'
import { inngest } from '@/inngest/client'
import { setJobStatus, checkAndIncrementDailyQuota } from '@/lib/kv'
import { prisma } from '@/lib/db'
import logger from '@/lib/logger'
import {
  SUPPORTED_TLDS,
  DEFAULT_TLDS,
  PERSONALITY_VALUES,
  GEOGRAPHY_VALUES,
  NAME_TYPE_VALUES,
  CANDIDATE_NAME_MAX_COUNT,
  validateCandidateNameEntry,
  type Personality,
  type Geography,
  type NameType,
} from '@/lib/types'
import type { GenerateRequest } from '@/lib/types'

export async function POST(req: Request) {
  validateGenerationEnv()
  const requestId = randomUUID()
  const startedAt = Date.now()
  const log = logger.child({ requestId, route: 'generate' })

  let body: Partial<GenerateRequest>
  try {
    body = (await req.json()) as Partial<GenerateRequest>
  } catch {
    log.warn({ event: 'validation_failed', reason: 'invalid_json' }, 'request rejected')
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  if (!body.description || !body.personality || !body.geography) {
    log.warn({ event: 'validation_failed', reason: 'missing_required' }, 'request rejected')
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
  }

  if (body.description.length > 1000) {
    log.warn({ event: 'validation_failed', reason: 'description_too_long' }, 'request rejected')
    return NextResponse.json(
      { error: 'description must be 1000 characters or fewer' },
      { status: 400 }
    )
  }
  if (body.personality.length > 100) {
    log.warn({ event: 'validation_failed', reason: 'personality_too_long' }, 'request rejected')
    return NextResponse.json(
      { error: 'personality must be 100 characters or fewer' },
      { status: 400 }
    )
  }
  if (body.geography.length > 100) {
    log.warn({ event: 'validation_failed', reason: 'geography_too_long' }, 'request rejected')
    return NextResponse.json(
      { error: 'geography must be 100 characters or fewer' },
      { status: 400 }
    )
  }
  if (!(PERSONALITY_VALUES as readonly string[]).includes(body.personality)) {
    log.warn(
      { event: 'validation_failed', reason: 'personality_not_in_allowlist' },
      'request rejected'
    )
    return NextResponse.json(
      { error: `Invalid personality. Must be one of: ${PERSONALITY_VALUES.join(', ')}` },
      { status: 400 }
    )
  }
  if (!(GEOGRAPHY_VALUES as readonly string[]).includes(body.geography)) {
    log.warn(
      { event: 'validation_failed', reason: 'geography_not_in_allowlist' },
      'request rejected'
    )
    return NextResponse.json(
      { error: `Invalid geography. Must be one of: ${GEOGRAPHY_VALUES.join(', ')}` },
      { status: 400 }
    )
  }
  // nameType — defaults to 'company' for clients sending pre-nameType payloads
  // (e.g. older clients or external API consumers). Explicit invalid values
  // still 400. Validate against the allowlist before narrowing the type, to
  // mirror the personality / geography pattern above.
  const nameTypeRaw = body.nameType ?? 'company'
  if (!(NAME_TYPE_VALUES as readonly string[]).includes(nameTypeRaw)) {
    log.warn(
      { event: 'validation_failed', reason: 'nametype_not_in_allowlist' },
      'request rejected'
    )
    return NextResponse.json(
      { error: `Invalid nameType. Must be one of: ${NAME_TYPE_VALUES.join(', ')}` },
      { status: 400 }
    )
  }
  const nameType = nameTypeRaw as NameType
  if (body.constraints && body.constraints.length > 500) {
    log.warn({ event: 'validation_failed', reason: 'constraints_too_long' }, 'request rejected')
    return NextResponse.json(
      { error: 'constraints must be 500 characters or fewer' },
      { status: 400 }
    )
  }

  const tlds = Array.isArray(body.tlds) && body.tlds.length > 0 ? body.tlds : DEFAULT_TLDS
  if (tlds.length > 5) {
    log.warn({ event: 'validation_failed', reason: 'too_many_tlds' }, 'request rejected')
    return NextResponse.json({ error: 'Maximum 5 domain extensions allowed' }, { status: 400 })
  }
  const invalidTld = tlds.find(
    (t) => !SUPPORTED_TLDS.includes(t as (typeof SUPPORTED_TLDS)[number])
  )
  if (invalidTld) {
    log.warn(
      { event: 'validation_failed', reason: 'tld_not_supported', tld: invalidTld },
      'request rejected'
    )
    return NextResponse.json(
      { error: `Unsupported domain extension: .${invalidTld}` },
      { status: 400 }
    )
  }

  // candidateNames — optional array of founder-provided name ideas
  let candidateNames: string[] | undefined
  if (body.candidateNames !== undefined) {
    if (!Array.isArray(body.candidateNames)) {
      log.warn(
        { event: 'validation_failed', reason: 'candidatenames_not_array' },
        'request rejected'
      )
      return NextResponse.json({ error: 'candidateNames must be an array' }, { status: 400 })
    }
    const entries = body.candidateNames as unknown[]
    const nonString = entries.find((n) => typeof n !== 'string')
    if (nonString !== undefined) {
      log.warn(
        { event: 'validation_failed', reason: 'candidatename_not_string', value: nonString },
        'request rejected'
      )
      return NextResponse.json(
        { error: 'Each candidateNames entry must be a string.' },
        { status: 400 }
      )
    }
    const raw = entries as string[]
    if (raw.length > CANDIDATE_NAME_MAX_COUNT) {
      log.warn(
        { event: 'validation_failed', reason: 'candidatenames_too_many' },
        'request rejected'
      )
      return NextResponse.json(
        { error: `Please enter at most ${CANDIDATE_NAME_MAX_COUNT} candidate names.` },
        { status: 400 }
      )
    }
    for (const name of raw) {
      const err = validateCandidateNameEntry(name.trim())
      if (err) {
        log.warn(
          { event: 'validation_failed', reason: 'candidatename_invalid', name },
          'request rejected'
        )
        return NextResponse.json({ error: err }, { status: 400 })
      }
    }
    const trimmed = raw.map((n) => n.trim()).filter(Boolean)
    if (trimmed.length > 0) candidateNames = trimmed
  }

  // avoidNames — optional array of founder-provided competitors or names to avoid
  let avoidNames: string[] | undefined
  if (body.avoidNames !== undefined) {
    if (!Array.isArray(body.avoidNames)) {
      log.warn({ event: 'validation_failed', reason: 'avoidnames_not_array' }, 'request rejected')
      return NextResponse.json({ error: 'avoidNames must be an array' }, { status: 400 })
    }
    const entries = body.avoidNames as unknown[]
    const nonString = entries.find((n) => typeof n !== 'string')
    if (nonString !== undefined) {
      log.warn(
        { event: 'validation_failed', reason: 'avoidname_not_string', value: nonString },
        'request rejected'
      )
      return NextResponse.json(
        { error: 'Each avoidNames entry must be a string.' },
        { status: 400 }
      )
    }
    const raw = entries as string[]
    if (raw.length > CANDIDATE_NAME_MAX_COUNT) {
      log.warn({ event: 'validation_failed', reason: 'avoidnames_too_many' }, 'request rejected')
      return NextResponse.json(
        { error: `Please enter at most ${CANDIDATE_NAME_MAX_COUNT} avoid names.` },
        { status: 400 }
      )
    }
    for (const name of raw) {
      const err = validateCandidateNameEntry(name.trim())
      if (err) {
        log.warn(
          { event: 'validation_failed', reason: 'avoidname_invalid', name },
          'request rejected'
        )
        return NextResponse.json({ error: err }, { status: 400 })
      }
    }
    const trimmed = raw.map((n) => n.trim()).filter(Boolean)
    if (trimmed.length > 0) avoidNames = trimmed
  }

  // Turnstile bot protection — fail open in non-production if key absent (see turnstile.ts)
  const turnstileToken = body.turnstileToken ?? ''
  const ip =
    req.headers.get('cf-connecting-ip') ??
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    'unknown'
  const turnstileOk = await verifyTurnstile(turnstileToken, ip)
  if (!turnstileOk) {
    log.warn({ event: 'turnstile_failed', ip }, 'request rejected by bot check')
    return NextResponse.json(
      { error: 'Bot protection check failed. Please try again.' },
      { status: 403 }
    )
  }

  // Per-IP daily quota — prevents a single actor from exhausting generation budget.
  // Fail closed in production: a KV outage returns 503 rather than allowing unbounded generation.
  let withinQuota: boolean
  try {
    withinQuota = await checkAndIncrementDailyQuota(ip)
  } catch (err) {
    log.warn(
      { err: err instanceof Error ? err.message : String(err), ip, event: 'quota_check_failed' },
      'daily generation quota check failed'
    )
    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { error: 'Generation is temporarily unavailable. Please try again shortly.' },
        { status: 503 }
      )
    }
    withinQuota = true
  }
  if (!withinQuota) {
    log.warn({ event: 'quota_exceeded', ip }, 'request rejected by daily quota')
    return NextResponse.json({ error: 'Daily limit reached. Try again tomorrow.' }, { status: 429 })
  }

  // Dev-only header — lets the IntakeForm toggle override DEV_MOCK_PIPELINE per-request.
  // Ignored entirely outside local development so it cannot be sent in production builds.
  const allowDevMockHeader =
    process.env.NODE_ENV === 'development' && process.env.VERCEL_ENV !== 'production'
  const devMockHeader = allowDevMockHeader ? req.headers.get('x-dev-mock-pipeline') : null
  const mockPipeline = devMockHeader === '1' ? true : devMockHeader === '0' ? false : undefined

  log.info('report generation started')

  const jobId = randomUUID()
  const reportId = randomUUID()

  try {
    // Initial status set in Redis so the frontend can immediately start polling.
    // startedAt is set here (not in the Inngest worker) so the timeout clock
    // begins even if the worker never picks up the job.
    await setJobStatus(jobId, { status: 'pending', startedAt })

    await prisma.reportRecord.create({ data: { id: reportId } })

    await inngest.send({
      name: 'report.generate',
      data: {
        body: {
          description: body.description,
          personality: body.personality as Personality,
          geography: body.geography as Geography,
          constraints: body.constraints,
          tlds,
          nameType,
          candidateNames,
          avoidNames,
        },
        requestId,
        jobId,
        reportId,
        mockPipeline,
      },
    })
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err)

    // Pre-handoff failure: API route owns cleanup since Inngest never accepted the job.
    // Tolerant of the case where the record doesn't yet exist (setJobStatus/create failed
    // before reaching inngest.send) — `.catch` swallows the resulting P2025.
    await prisma.reportRecord
      .update({
        where: { id: reportId },
        data: { status: 'FAILED', errorReason: `Dispatch failed: ${errMsg}` },
      })
      .catch((dbErr: unknown) => {
        log.warn(
          { err: dbErr instanceof Error ? dbErr.message : String(dbErr), reportId },
          'failed to mark report FAILED after dispatch failure'
        )
      })

    log.error({ err: errMsg, reportId, jobId }, 'Inngest job dispatch failed')
    return NextResponse.json(
      { error: 'Failed to start generation. Please try again.' },
      { status: 503 }
    )
  }

  log.info(
    {
      jobId,
      reportId,
      durationMs: Date.now() - startedAt,
      event: 'request_completed',
    },
    'report generation job dispatched'
  )

  return NextResponse.json({
    jobId,
    reportId,
  })
}
