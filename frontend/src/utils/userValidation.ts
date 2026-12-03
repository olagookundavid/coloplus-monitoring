import Joi from 'joi'

import type { StaffRole } from '../types'

export interface InviteUserFormValues {
  email: string
  name: string
  role: StaffRole
}

export const inviteUserSchema = Joi.object<InviteUserFormValues>({
  email: Joi.string()
    .trim()
    .email({ tlds: { allow: false } })
    .required()
    .messages({
      'string.empty': 'Enter an email address.',
      'string.email': 'Enter a valid email address.',
    }),
  name: Joi.string().trim().required().messages({
    'string.empty': 'Enter their full name.',
  }),
  // Roles are data the administrator manages; the server checks the id exists.
  role: Joi.string().trim().required().messages({
    'any.required': 'Choose a role.',
    'string.empty': 'Choose a role.',
  }),
})
