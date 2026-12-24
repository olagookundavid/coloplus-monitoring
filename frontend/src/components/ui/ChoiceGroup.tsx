export interface ChoiceGroupOption<T extends string = string> {
  value: T
  label: string
  /** Shown greyed out; the hint says why. */
  disabled?: boolean
  hint?: string
}

export interface ChoiceGroupProps<T extends string = string> {
  options: ChoiceGroupOption<T>[]
  value: T | null | undefined
  onChange: (value: T) => void
  'aria-label': string
}

// A small row of choices of which exactly one is on (Day / Week / Month,
// 15 min / 1 hour / 1 day): SegmentedToggle's look for more than two options.
// The row wraps on a narrow screen and every choice is a 44px tap target.
export function ChoiceGroup<T extends string = string>({
  options,
  value,
  onChange,
  'aria-label': ariaLabel,
}: ChoiceGroupProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="inline-flex max-w-full flex-wrap gap-1 rounded-lg border border-border bg-surface-subtle p-1"
    >
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={option.disabled}
            title={option.hint}
            onClick={() => onChange(option.value)}
            className={`min-h-11 rounded-md px-3 text-base font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9 sm:text-sm ${
              selected
                ? 'bg-surface text-primary-700 shadow-sm ring-1 ring-border'
                : 'bg-transparent text-text-muted hover:text-text'
            }`}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
