import { z } from 'zod';

// Hosting dashboards often save an empty box as "", which should mean "not set".
const optional = <T extends z.ZodType>(type: T) => z.preprocess((v) => (v === '' ? undefined : v), type.optional());

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGODB_URI: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'must be at least 32 characters'),
  SESSION_HOURS: z.coerce.number().positive().max(720).default(12),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  // Used for dates printed on bills.
  SHOP_TIMEZONE: z.string().default('Asia/Kolkata'),
  // The built web app (client/dist). When set, this server also serves the app,
  // so shop and API share one address.
  CLIENT_DIR: z.string().optional(),
  // One log line per request. On by default in production.
  LOG_REQUESTS: z.enum(['0', '1']).optional(),

  // Automatic WhatsApp sending through Meta's official WhatsApp Cloud API.
  // Off unless the token, phone number id and template name are all set.
  WHATSAPP_ACCESS_TOKEN: optional(z.string().min(20)),
  WHATSAPP_PHONE_NUMBER_ID: optional(z.string().regex(/^\d+$/, 'digits only')),
  WHATSAPP_TEMPLATE_NAME: optional(z.string().regex(/^[a-z0-9_]+$/, 'lowercase letters, digits and _')),
  // The language codes the template was approved in.
  WHATSAPP_TEMPLATE_LANG_EN: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/).default('en'),
  WHATSAPP_TEMPLATE_LANG_HI: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/).default('hi'),
  WHATSAPP_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default('v27.0'),
  // For delivery updates (webhook). Both come from the Meta app dashboard.
  WHATSAPP_APP_SECRET: optional(z.string().min(16)),
  WHATSAPP_VERIFY_TOKEN: optional(z.string().min(16)),
}).superRefine((env, ctx) => {
  const parts = ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_TEMPLATE_NAME'] as const;
  const set = parts.filter((p) => env[p]);
  if (set.length > 0 && set.length < parts.length) {
    for (const p of parts.filter((p) => !env[p])) {
      ctx.addIssue({ code: 'custom', path: [p], message: `needed for WhatsApp sending (${set.join(', ')} is set)` });
    }
  }
});

export type Env = z.infer<typeof schema>;

/**
 * For command-line tools (backup, restore, create-owner), which only need the database.
 * The shop computer that runs nightly backups then never has to hold the login secret.
 */
export function loadDatabaseUri(source: NodeJS.ProcessEnv = process.env): string {
  const uri = source.MONGODB_URI?.trim();
  if (!uri) throw new Error('Set MONGODB_URI (in server/.env or the environment) first');
  return uri;
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${problems.join('\n')}`);
  }
  return result.data;
}
