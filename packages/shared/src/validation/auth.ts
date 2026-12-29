import { z } from 'zod';

/** Platform password policy. Mirrors Supabase Auth's configured minimum. */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_POLICY_HINT =
  'At least 8 characters, with an uppercase letter, a lowercase letter and a number.';

export const emailSchema = z
  .string({ error: 'Email is required' })
  .trim()
  .min(1, 'Email is required')
  .max(254, 'Email is too long')
  .email('Enter a valid email address');

export const passwordSchema = z
  .string({ error: 'Password is required' })
  .min(1, 'Password is required')
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(72, 'Password must be 72 characters or fewer') // bcrypt input limit used by GoTrue
  .regex(/[A-Z]/, 'Password must contain an uppercase letter')
  .regex(/[a-z]/, 'Password must contain a lowercase letter')
  .regex(/[0-9]/, 'Password must contain a number');

export const displayNameSchema = z
  .string({ error: 'Name is required' })
  .trim()
  .min(2, 'Name must be at least 2 characters')
  .max(80, 'Name must be 80 characters or fewer');

/** Sign-in only checks presence; the policy is enforced at sign-up and reset. */
export const signInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required'),
});

/** Only what an account needs. The password is typed once: the field has a show button, and a reset is one tap away. */
export const signUpSchema = z.object({
  name: displayNameSchema,
  email: emailSchema,
  password: passwordSchema,
  acceptedTerms: z.literal(true, { error: 'Confirm you are 18 or older and agree to the Terms and Privacy Policy' }),
});

export const forgotPasswordSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z
  .object({
    password: passwordSchema,
    confirmPassword: z.string().min(1, 'Confirm your password'),
  })
  .refine((v) => v.password === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

export type SignInInput = z.infer<typeof signInSchema>;
export type SignUpInput = z.infer<typeof signUpSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

/** Returns the first policy error for a password, or null when it is valid. */
export function validatePassword(password: string): string | null {
  const result = passwordSchema.safeParse(password);
  return result.success ? null : (result.error.issues[0]?.message ?? 'Invalid password');
}

export interface PasswordCheck {
  label: string;
  met: boolean;
}

/** The password rules one by one, for a checklist that fills in while the member types. */
export const passwordChecks = (password: string): PasswordCheck[] => [
  { label: `At least ${PASSWORD_MIN_LENGTH} characters`, met: password.length >= PASSWORD_MIN_LENGTH },
  { label: 'An uppercase and a lowercase letter', met: /[A-Z]/.test(password) && /[a-z]/.test(password) },
  { label: 'A number', met: /[0-9]/.test(password) },
];

export type PasswordStrength = 'weak' | 'good' | 'strong';

/** 'weak' until it follows the rules; 'strong' when it is also long or uses a symbol as well. */
export const passwordStrength = (password: string): PasswordStrength => {
  if (validatePassword(password)) return 'weak';
  return password.length >= 14 || (password.length >= 10 && /[^A-Za-z0-9]/.test(password)) ? 'strong' : 'good';
};
