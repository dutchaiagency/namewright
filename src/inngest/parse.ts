import {
  CANDIDATE_NAME_MAX_COUNT,
  DEFAULT_TLDS,
  GEOGRAPHY_VALUES,
  NAME_TYPE_VALUES,
  PERSONALITY_VALUES,
  SUPPORTED_TLDS,
  validateCandidateNameEntry,
  type Geography,
  type NameType,
  type Personality,
  type SupportedTld,
} from '@/lib/types'
import { isValidUUID } from '@/lib/validation'

export interface GenerateEventData {
  body: {
    description: string
    personality: Personality
    geography: Geography
    constraints?: string
    tlds: SupportedTld[]
    nameType: NameType
    candidateNames?: string[]
    avoidNames?: string[]
  }
  requestId: string
  jobId: string
  reportId: string
  mockPipeline?: boolean
}

export type ParseResult =
  | { ok: true; data: GenerateEventData }
  | { ok: false; reason: string; field?: string }

function fail(reason: string, field?: string): ParseResult {
  return { ok: false, reason, field }
}

function parseOptionalNameList(
  value: unknown,
  fieldPath: string
): ParseResult | { names: string[] | undefined } {
  if (value === undefined) return { names: undefined }
  if (value === null) return fail(`${fieldPath} must be an array or omitted`, fieldPath)
  if (!Array.isArray(value)) return fail(`${fieldPath} must be an array`, fieldPath)
  if (value.length > CANDIDATE_NAME_MAX_COUNT) {
    return fail(`Please enter at most ${CANDIDATE_NAME_MAX_COUNT} names.`, fieldPath)
  }
  for (let i = 0; i < value.length; i++) {
    const n = value[i]
    if (typeof n !== 'string') return fail(`Each ${fieldPath} entry must be a string.`, fieldPath)
    const err = validateCandidateNameEntry(n.trim())
    if (err) return fail(err, fieldPath)
  }
  const trimmed = (value as string[]).map((n) => n.trim()).filter(Boolean)
  return { names: trimmed.length > 0 ? trimmed : undefined }
}

export function parseGenerateEventData(input: unknown): ParseResult {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail('event.data must be a non-null object')
  }

  const d = input as Record<string, unknown>

  const requestId = d.requestId
  if (typeof requestId !== 'string' || requestId.trim().length === 0) {
    return fail('requestId must be a non-empty string', 'requestId')
  }

  const jobId = d.jobId
  if (typeof jobId !== 'string' || !isValidUUID(jobId)) {
    return fail('jobId must be a valid UUID', 'jobId')
  }

  const reportId = d.reportId
  if (typeof reportId !== 'string' || !isValidUUID(reportId)) {
    return fail('reportId must be a valid UUID', 'reportId')
  }

  if ('mockPipeline' in d && d.mockPipeline !== undefined && typeof d.mockPipeline !== 'boolean') {
    return fail('mockPipeline must be a boolean when present', 'mockPipeline')
  }
  const mockPipeline = d.mockPipeline === undefined ? undefined : (d.mockPipeline as boolean)

  const rawBody = d.body
  if (rawBody === null || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return fail('body must be a non-null object', 'body')
  }
  const b = rawBody as Record<string, unknown>

  const description = b.description
  if (typeof description !== 'string')
    return fail('description must be a string', 'body.description')
  if (description.length === 0 || description.length > 1000) {
    return fail('description must be 1–1000 characters', 'body.description')
  }

  const personality = b.personality
  if (typeof personality !== 'string' || personality.length > 100) {
    return fail('personality must be a string of at most 100 characters', 'body.personality')
  }
  if (!(PERSONALITY_VALUES as readonly string[]).includes(personality)) {
    return fail('personality is not in the allowlist', 'body.personality')
  }

  const geography = b.geography
  if (typeof geography !== 'string' || geography.length > 100) {
    return fail('geography must be a string of at most 100 characters', 'body.geography')
  }
  if (!(GEOGRAPHY_VALUES as readonly string[]).includes(geography)) {
    return fail('geography is not in the allowlist', 'body.geography')
  }

  if ('constraints' in b && b.constraints !== undefined) {
    if (typeof b.constraints !== 'string' || b.constraints.length > 500) {
      return fail('constraints must be a string of at most 500 characters', 'body.constraints')
    }
  }
  const constraints =
    b.constraints === undefined || b.constraints === null || b.constraints === ''
      ? undefined
      : (b.constraints as string)

  let tlds: SupportedTld[]
  const rawTlds = b.tlds
  if (
    rawTlds === undefined ||
    rawTlds === null ||
    (Array.isArray(rawTlds) && rawTlds.length === 0)
  ) {
    tlds = [...DEFAULT_TLDS]
  } else {
    if (!Array.isArray(rawTlds)) return fail('tlds must be an array', 'body.tlds')
    if (rawTlds.length > 5) return fail('Maximum 5 domain extensions allowed', 'body.tlds')
    const out: SupportedTld[] = []
    for (const t of rawTlds) {
      if (typeof t !== 'string' || !(SUPPORTED_TLDS as readonly string[]).includes(t)) {
        return fail(`Unsupported or invalid TLD: ${String(t)}`, 'body.tlds')
      }
      out.push(t as SupportedTld)
    }
    tlds = out
  }

  const nameTypeRaw = b.nameType === undefined || b.nameType === null ? 'company' : b.nameType
  if (
    typeof nameTypeRaw !== 'string' ||
    !(NAME_TYPE_VALUES as readonly string[]).includes(nameTypeRaw)
  ) {
    return fail('nameType must be company or product', 'body.nameType')
  }
  const nameType = nameTypeRaw as NameType

  const cand = parseOptionalNameList(b.candidateNames, 'body.candidateNames')
  if (!('names' in cand)) return cand
  const avoid = parseOptionalNameList(b.avoidNames, 'body.avoidNames')
  if (!('names' in avoid)) return avoid

  const data: GenerateEventData = {
    body: {
      description,
      personality: personality as Personality,
      geography: geography as Geography,
      constraints,
      tlds,
      nameType,
      candidateNames: cand.names,
      avoidNames: avoid.names,
    },
    requestId: requestId.trim(),
    jobId,
    reportId,
    mockPipeline,
  }

  return { ok: true, data }
}
