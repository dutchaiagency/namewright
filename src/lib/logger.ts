import pino from 'pino'

const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'production' ? 'info' : 'debug'),
  redact: {
    paths: [
      'email',
      'reportEmail',
      'customerEmail',
      'mappingEmail',
      '*.email',
      '*.reportEmail',
      '*.customerEmail',
      '*.mappingEmail',
      'STRIPE_SECRET_KEY',
      'SESSION_SECRET',
      'authorization',
      'headers.authorization',
    ],
    censor: '[redacted]',
  },
  // When connecting Axiom, replace this with pino-axiom transport:
  // transport: { target: 'pino-axiom', options: { ... } }
})

export default logger
