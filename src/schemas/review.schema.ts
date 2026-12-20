import { Type, type Schema } from '@google/genai';
import { z } from 'zod';

export const RISK_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;

export const RiskSeveritySchema = z.enum(RISK_SEVERITIES);

export const RiskItemSchema = z
  .object({
    severity: RiskSeveritySchema,
    description: z.string().trim().min(1, 'Risk description cannot be empty'),
    suggestion: z.string().trim().min(1, 'Risk suggestion cannot be empty'),
  })
  .strict();

export const ReviewSchema = z
  .object({
    summary: z.string().trim().min(1, 'Summary cannot be empty'),
    risks: z.array(RiskItemSchema),
    releaseNote: z.string().trim().min(1, 'Release note cannot be empty'),
    approved: z.boolean(),
  })
  .strict();

export type RiskSeverity = z.infer<typeof RiskSeveritySchema>;
export type RiskItem = z.infer<typeof RiskItemSchema>;
export type ReviewResult = z.infer<typeof ReviewSchema>;

/**
 * Standard JSON Schema (Draft-07) equivalent of ReviewSchema.
 * Useful for documentation, external validators, or APIs expecting `responseJsonSchema`.
 */
export const reviewJsonSchema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  title: 'CodeReviewResult',
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'risks', 'releaseNote', 'approved'],
  properties: {
    summary: {
      type: 'string',
      minLength: 1,
      description: 'Concise executive summary of the changes and overall code quality.',
    },
    risks: {
      type: 'array',
      description: 'List of identified bugs, security issues, or code smells. Empty if none.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['severity', 'description', 'suggestion'],
        properties: {
          severity: {
            type: 'string',
            enum: [...RISK_SEVERITIES],
            description: 'Impact level of the finding.',
          },
          description: {
            type: 'string',
            minLength: 1,
            description: 'Clear explanation of the issue referencing the diff.',
          },
          suggestion: {
            type: 'string',
            minLength: 1,
            description: 'Concrete, actionable remediation step.',
          },
        },
      },
    },
    releaseNote: {
      type: 'string',
      minLength: 1,
      description: 'One-sentence changelog entry summarizing the change.',
    },
    approved: {
      type: 'boolean',
      description: 'False if any CRITICAL or HIGH risk is present; otherwise true.',
    },
  },
} as const;

/**
 * Gemini SDK Schema (`@google/genai`) used as `config.responseSchema`
 * to enforce Structured Output directly during model decoding.
 */
export const reviewResponseSchema: Schema = {
  type: Type.OBJECT,
  required: ['summary', 'risks', 'releaseNote', 'approved'],
  propertyOrdering: ['summary', 'risks', 'releaseNote', 'approved'],
  properties: {
    summary: {
      type: Type.STRING,
      description: 'Concise executive summary of the changes and overall code quality.',
    },
    risks: {
      type: Type.ARRAY,
      description: 'List of identified bugs, security issues, or code smells. Empty if none.',
      items: {
        type: Type.OBJECT,
        required: ['severity', 'description', 'suggestion'],
        propertyOrdering: ['severity', 'description', 'suggestion'],
        properties: {
          severity: {
            type: Type.STRING,
            enum: [...RISK_SEVERITIES],
            description: 'Impact level of the finding.',
          },
          description: {
            type: Type.STRING,
            description: 'Clear explanation of the issue referencing the diff.',
          },
          suggestion: {
            type: Type.STRING,
            description: 'Concrete, actionable remediation step.',
          },
        },
      },
    },
    releaseNote: {
      type: Type.STRING,
      description: 'One-sentence changelog entry summarizing the change.',
    },
    approved: {
      type: Type.BOOLEAN,
      description: 'False if any CRITICAL or HIGH risk is present; otherwise true.',
    },
  },
};

/**
 * Safely parses raw model output as JSON and validates it against ReviewSchema.
 */
export function parseAndValidateReview(rawText: string | undefined): ReviewResult {
  if (!rawText || rawText.trim().length === 0) {
    throw new Error('Gemini returned an empty response.');
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Model response is not valid JSON: ${message}`);
  }

  const validation = ReviewSchema.safeParse(parsedJson);
  if (!validation.success) {
    const details = validation.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Review output failed schema validation: ${details}`);
  }

  return validation.data;
}
