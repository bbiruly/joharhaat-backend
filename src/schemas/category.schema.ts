import { z } from 'zod';

/**
 * A blank Hindi name is "no Hindi name": both admin forms send '' for an empty
 * field, and the service already stores '' as null. Anything typed must still
 * be 2 to 100 characters.
 */
const optionalHindiName = z
  .string()
  .trim()
  .max(100)
  .refine((value) => value === '' || value.length >= 2, 'Hindi name must be at least 2 characters.')
  .optional();

/** Body of POST /admin/categories and PUT /admin/categories/:id. */
export const categoryInput = z
  .object({
    name: z.string().trim().min(2).max(100),
    nameHi: optionalHindiName,
    description: z.string().trim().max(240).optional(),
    descriptionHi: z.string().trim().max(240).optional(),
    displayOrder: z.number().int().min(0).max(10_000),
    isFeatured: z.boolean(),
    brandId: z.string().trim().min(1).nullable().optional(),
  })
  .strict();
