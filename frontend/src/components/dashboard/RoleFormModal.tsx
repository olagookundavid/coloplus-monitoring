import { useState, type FormEvent } from 'react'

import { useCreateRoleMutation, useRenameRoleMutation } from '../../hooks'
import { AuthApiError } from '../../services'
import type { RoleAccessRow } from '../../types'
import { toast } from '../../utils'
import { Button, Field, Input, Modal, Select } from '../ui'

export interface RoleFormModalProps {
  open: boolean
  onClose: () => void
  /** The role being renamed; omit to make a new one. */
  role?: RoleAccessRow
  /** The roles a new one can start from. */
  roles: RoleAccessRow[]
}

const MIN_NAME = 2
const MAX_NAME = 60

function nameProblem(name: string): string | undefined {
  const length = name.trim().length
  if (length < MIN_NAME) return `Enter a name of at least ${MIN_NAME} characters.`
  if (length > MAX_NAME) return `Use at most ${MAX_NAME} characters.`
  return undefined
}

// One dialog for adding a role and for renaming one. A new role can start from
// another role's permissions (the system copies everything except what is fixed)
// or from nothing; either way the administrator then switches boxes on the grid.
export function RoleFormModal({ open, onClose, role, roles }: RoleFormModalProps) {
  const createMutation = useCreateRoleMutation()
  const renameMutation = useRenameRoleMutation()
  const pending = createMutation.isPending || renameMutation.isPending
  const [name, setName] = useState(role?.name ?? '')
  const [copyFrom, setCopyFrom] = useState('')
  const [touched, setTouched] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  // The same instance is reused across opens: start fresh each time it opens.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setName(role?.name ?? '')
      setCopyFrom('')
      setTouched(false)
      setFormError(null)
    }
  }

  const problem = nameProblem(name)
  const renaming = Boolean(role)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTouched(true)
    setFormError(null)
    if (problem) return
    try {
      if (role) {
        await renameMutation.mutateAsync({ roleId: role.id, name: name.trim() })
        toast.success('Role renamed.')
      } else {
        await createMutation.mutateAsync({ name: name.trim(), copyFrom: copyFrom || undefined })
        toast.success(`${name.trim()} added. Choose what it can do below.`)
      }
      onClose()
    } catch (error) {
      setFormError(
        error instanceof AuthApiError
          ? error.message
          : 'Could not save the role. Check your connection and try again.'
      )
    }
  }

  return (
    <Modal
      open={open}
      onClose={pending ? undefined : onClose}
      eyebrow="Roles and access"
      title={renaming ? 'Rename role' : 'New role'}
      subtitle={
        renaming
          ? 'The new name shows everywhere the role is named. Nothing else changes.'
          : 'A role is a set of things a person may see and do. Give it a name, then choose what it allows.'
      }
      maxWidth="md"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" className="min-h-11" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="role-form" className="min-h-11" loading={pending}>
            {renaming ? 'Rename role' : 'Create role'}
          </Button>
        </div>
      }
    >
      <form id="role-form" noValidate onSubmit={submit} className="flex flex-col gap-4">
        {formError && (
          <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
            {formError}
          </p>
        )}
        <Field
          label="Role name"
          htmlFor="role-name"
          hint="For example: Regional manager"
          error={touched ? problem : undefined}
        >
          <Input
            id="role-name"
            value={name}
            maxLength={MAX_NAME}
            invalid={Boolean(touched && problem)}
            onChange={(event) => setName(event.target.value)}
            onBlur={() => setTouched(true)}
            autoFocus
          />
        </Field>
        {!renaming && (
          <Field
            label="Start from"
            htmlFor="role-copy-from"
            hint="Copies what that role allows. You can change it afterwards."
          >
            <Select
              id="role-copy-from"
              value={copyFrom}
              onChange={(event) => setCopyFrom(event.target.value)}
            >
              <option value="">Nothing: start empty</option>
              {roles.map((existing) => (
                <option key={existing.id} value={existing.id}>
                  {existing.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </form>
    </Modal>
  )
}
