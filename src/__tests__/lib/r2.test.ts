const mockSend = jest.fn()
jest.mock('@aws-sdk/client-s3', () => {
  return {
    S3Client: jest.fn().mockImplementation(() => ({
      send: mockSend,
    })),
    PutObjectCommand: jest.fn(),
    GetObjectCommand: jest.fn(),
  }
})

import {
  saveReport,
  getReport,
  saveReportPdf,
  getReportPdf,
  getReportDetailed,
  getReportPdfDetailed,
} from '@/lib/r2'
import type { ReportData } from '@/lib/types'

// Mock environment variables
process.env.R2_ACCOUNT_ID = 'test-account'
process.env.R2_ACCESS_KEY_ID = 'test-key'
process.env.R2_SECRET_ACCESS_KEY = 'test-secret'
process.env.R2_BUCKET_NAME = 'test-bucket'

const MOCK_REPORT: ReportData = {
  summary: 'Test',
  candidates: [
    {
      name: 'Brand0',
      style: 'invented',
      rationale: 'Strategic rationale.',
      trademarkRisk: 'low',
      trademarkNotes: 'No conflicts.',
      domains: { tlds: { com: 'available' }, alternates: [] },
    },
  ],
  topPicks: [{ name: 'Brand0', reasoning: 'Best.', nextSteps: 'File USPTO.' }],
  recommendation: 'Go with Brand0.',
}

describe('saveReport', () => {
  beforeEach(() => {
    mockSend.mockClear()
  })

  it('stores report in R2', async () => {
    await saveReport('abc123', MOCK_REPORT)
    expect(mockSend).toHaveBeenCalled()
  })
})

describe('getReport', () => {
  beforeEach(() => {
    mockSend.mockClear()
  })

  it('returns report when found', async () => {
    mockSend.mockResolvedValueOnce({
      Body: {
        transformToString: jest.fn().mockResolvedValue(JSON.stringify(MOCK_REPORT)),
      },
    })
    const result = await getReport('abc123')
    expect(result?.summary).toBe('Test')
  })

  it('returns null when not found (NoSuchKey)', async () => {
    const error = new Error('Not Found')
    error.name = 'NoSuchKey'
    mockSend.mockRejectedValueOnce(error)
    const result = await getReport('missing')
    expect(result).toBeNull()
  })

  it('returns null when stored data fails schema validation (drift)', async () => {
    mockSend.mockResolvedValueOnce({
      Body: {
        transformToString: jest
          .fn()
          .mockResolvedValue(JSON.stringify({ summary: 'stale', candidates: [] })),
      },
    })
    const result = await getReport('drifted')
    expect(result).toBeNull()
  })
})

describe('saveReportPdf', () => {
  beforeEach(() => {
    mockSend.mockClear()
  })

  it('stores pdf buffer in R2', async () => {
    await saveReportPdf('abc123', Buffer.from('PDF-DATA'))
    expect(mockSend).toHaveBeenCalled()
  })
})

describe('getReportDetailed', () => {
  beforeEach(() => {
    mockSend.mockClear()
  })

  it('returns {status:"found"} with report when valid', async () => {
    mockSend.mockResolvedValueOnce({
      Body: {
        transformToString: jest.fn().mockResolvedValue(JSON.stringify(MOCK_REPORT)),
      },
    })
    const result = await getReportDetailed('abc123')
    expect(result.status).toBe('found')
    if (result.status === 'found') expect(result.report.summary).toBe('Test')
  })

  it('returns {status:"missing"} on NoSuchKey', async () => {
    const error = new Error('Not Found')
    error.name = 'NoSuchKey'
    mockSend.mockRejectedValueOnce(error)
    const result = await getReportDetailed('missing')
    expect(result.status).toBe('missing')
  })

  it('returns {status:"invalid"} when JSON parse fails', async () => {
    mockSend.mockResolvedValueOnce({
      Body: {
        transformToString: jest.fn().mockResolvedValue('not-json{{{'),
      },
    })
    const result = await getReportDetailed('bad-json')
    expect(result.status).toBe('invalid')
    if (result.status === 'invalid') expect(result.error).toBeTruthy()
  })

  it('returns {status:"invalid"} when schema validation fails', async () => {
    mockSend.mockResolvedValueOnce({
      Body: {
        transformToString: jest
          .fn()
          .mockResolvedValue(JSON.stringify({ summary: 'stale', candidates: [] })),
      },
    })
    const result = await getReportDetailed('drifted')
    expect(result.status).toBe('invalid')
  })

  it('returns {status:"storage_error"} on non-NoSuchKey S3 errors', async () => {
    const error = new Error('Connection refused')
    error.name = 'NetworkError'
    mockSend.mockRejectedValueOnce(error)
    const result = await getReportDetailed('conn-err')
    expect(result.status).toBe('storage_error')
    if (result.status === 'storage_error') expect(result.error).toContain('Connection refused')
  })
})

describe('getReportPdfDetailed', () => {
  beforeEach(() => {
    mockSend.mockClear()
  })

  it('returns {status:"found"} with Buffer when PDF exists', async () => {
    mockSend.mockResolvedValueOnce({
      Body: {
        transformToByteArray: jest.fn().mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46])),
      },
    })
    const result = await getReportPdfDetailed('abc123')
    expect(result.status).toBe('found')
    if (result.status === 'found') {
      expect(result.buffer).toBeInstanceOf(Buffer)
      expect(result.buffer.toString()).toBe('%PDF')
    }
  })

  it('returns {status:"missing"} on NoSuchKey', async () => {
    const error = new Error('Not Found')
    error.name = 'NoSuchKey'
    mockSend.mockRejectedValueOnce(error)
    const result = await getReportPdfDetailed('missing')
    expect(result.status).toBe('missing')
  })

  it('returns {status:"storage_error"} on non-NoSuchKey S3 errors', async () => {
    const error = new Error('S3 timeout')
    error.name = 'TimeoutError'
    mockSend.mockRejectedValueOnce(error)
    const result = await getReportPdfDetailed('timeout')
    expect(result.status).toBe('storage_error')
    if (result.status === 'storage_error') expect(result.error).toContain('S3 timeout')
  })
})

describe('getReportPdf', () => {
  beforeEach(() => {
    mockSend.mockClear()
  })

  it('returns Buffer when pdf exists', async () => {
    mockSend.mockResolvedValueOnce({
      Body: {
        transformToByteArray: jest.fn().mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46])), // %PDF
      },
    })
    const result = await getReportPdf('abc123')
    expect(result).toBeInstanceOf(Buffer)
    expect(result?.toString()).toBe('%PDF')
  })

  it('returns null when not found (NoSuchKey)', async () => {
    const error = new Error('Not Found')
    error.name = 'NoSuchKey'
    mockSend.mockRejectedValueOnce(error)
    const result = await getReportPdf('missing')
    expect(result).toBeNull()
  })
})
