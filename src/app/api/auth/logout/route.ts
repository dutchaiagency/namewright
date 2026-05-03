import { NextResponse } from 'next/server'
import { sessionCookieOptions } from '@/lib/session-cookie'

export async function POST() {
  const response = NextResponse.json({ success: true })
  response.cookies.set({
    ...sessionCookieOptions(0),
    value: '',
  })
  return response
}
