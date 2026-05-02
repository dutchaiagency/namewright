import { NextRequest, NextResponse } from 'next/server'
import { serve } from 'inngest/next'
import { inngest } from '@/inngest/client'
import { generateReportJob } from '@/inngest/functions'
import { validateProductionOpsEnv } from '@/lib/env'
import logger from '@/lib/logger'

const handlers = serve({
  client: inngest,
  functions: [generateReportJob],
})

function guarded(method: 'GET' | 'POST' | 'PUT') {
  const handler = handlers[method]
  return async (req: NextRequest, ctx: unknown) => {
    try {
      validateProductionOpsEnv()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      logger.error(
        { event: 'prod_ops_env_missing', method, err: message },
        'Inngest route blocked: production ops env missing'
      )
      return NextResponse.json({ error: 'production_ops_env_missing' }, { status: 503 })
    }
    return handler(req, ctx)
  }
}

export const GET = guarded('GET')
export const POST = guarded('POST')
export const PUT = guarded('PUT')
