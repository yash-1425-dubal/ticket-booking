const dotenv = require('dotenv');
dotenv.config();

const env = {
  PORT: parseInt(process.env.PORT, 10) || 4000,
  DATABASE_URL: process.env.DATABASE_URL,
  JWT_SECRET: process.env.JWT_SECRET || '',
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET || '',
  FRONTEND_URL: process.env.FRONTEND_URL || 'http://localhost:3000',
  REDIS_URL: process.env.REDIS_URL || 'redis://localhost:6379',
  SMTP_HOST: process.env.SMTP_HOST || 'smtp.gmail.com',
  SMTP_PORT: parseInt(process.env.SMTP_PORT, 10) || 587,
  SMTP_USER: process.env.SMTP_USER || '',
  SMTP_PASS: process.env.SMTP_PASS || '',
  EMAIL_FROM: process.env.EMAIL_FROM || 'noreply@ticketbooking.com',
  BULLMQ_JOB_ATTEMPTS: parseInt(process.env.BULLMQ_JOB_ATTEMPTS, 10) || 3,
  BULLMQ_BACKOFF_DELAY_MS: parseInt(process.env.BULLMQ_BACKOFF_DELAY_MS, 10) || 5000,
  SEAT_HOLD_TTL_MINUTES: parseInt(process.env.SEAT_HOLD_TTL_MINUTES, 10) || 10,
  WAITLIST_OFFER_TTL_MINUTES: parseInt(process.env.WAITLIST_OFFER_TTL_MINUTES, 10) || 15,
  LOG_LEVEL: process.env.LOG_LEVEL || 'info',
  RESEND_API_KEY: process.env.RESEND_API_KEY || '',
  RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL || '',
  BREVO_API_KEY: process.env.BREVO_API_KEY || '',
  RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID || '',
  RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET || '',
  PARSE_API_KEY: process.env.PARSE_API_KEY || '',
  PARSE_BASE_URL: process.env.PARSE_BASE_URL || '',
};

function validateStartupEnv(values = process.env) {
  const missing = [];
  for (const name of ['DATABASE_URL', 'JWT_SECRET', 'JWT_REFRESH_SECRET']) {
    if (!values[name] || !values[name].trim()) missing.push(name);
  }
  if (values.DATABASE_URL && !/^postgres(?:ql)?:\/\//i.test(values.DATABASE_URL.trim())) {
    throw new Error('DATABASE_URL must be a PostgreSQL connection URL');
  }

  const hasRazorpayKeyId = Boolean(values.RAZORPAY_KEY_ID && values.RAZORPAY_KEY_ID.trim());
  const hasRazorpaySecret = Boolean(values.RAZORPAY_KEY_SECRET && values.RAZORPAY_KEY_SECRET.trim());
  if (hasRazorpayKeyId !== hasRazorpaySecret) {
    throw new Error('RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be configured together');
  }
  if (hasRazorpayKeyId && !/^rzp_test_/i.test(values.RAZORPAY_KEY_ID.trim())) {
    throw new Error('Only Razorpay test keys are permitted; RAZORPAY_KEY_ID must start with rzp_test_');
  }

  if (values.NODE_ENV === 'production') {
    for (const name of ['FRONTEND_URL']) {
      if (!values[name] || !values[name].trim()) missing.push(name);
    }

    for (const name of ['JWT_SECRET', 'JWT_REFRESH_SECRET']) {
      if (!values[name] || values[name].length < 32
        || /^(dev-|change-this)/i.test(values[name])) {
        if (!missing.includes(name)) missing.push(name);
      }
    }
    if (values.JWT_SECRET && values.JWT_SECRET === values.JWT_REFRESH_SECRET) {
      missing.push('distinct JWT_SECRET and JWT_REFRESH_SECRET');
    }
  }

  if (missing.length) {
    throw new Error(`Missing or unsafe required environment variables: ${missing.join(', ')}`);
  }
}

env.validateStartupEnv = validateStartupEnv;

module.exports = env;
