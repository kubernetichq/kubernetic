import type { FieldSpec, Form, FormStep } from "@/api/idp"

export interface StepOfForm {
  /** Unset where the form has no `steps`: then its one step is every field. */
  step?: FormStep
  fields: FieldSpec[]
}

/**
 * A form's steps in order, each with its fields as the form orders them. A
 * field naming no step of the form is asked in the first, so none is lost.
 */
export function formSteps(form: Form): StepOfForm[] {
  const steps = form.spec.steps ?? []
  if (!steps.length) return [{ fields: form.spec.fields }]
  const names = new Set(steps.map((s) => s.name))
  return steps.map((step, i) => ({
    step,
    fields: form.spec.fields.filter((f) => f.step === step.name || (i === 0 && (f.step === undefined || !names.has(f.step)))),
  }))
}
