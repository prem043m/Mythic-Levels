import { describe, expect, it } from 'vitest'
import { getGateById } from '@/data/catalog'
import { ACTION_STATUSES, EVIDENCE_TYPES } from '@/data/requirements/schemaV1'
import { createSemanticInput, isTrustedSemanticInput, normalizeSemanticOutput, SEMANTIC_OUTPUT_VERSION } from '@/services/evaluation/semanticContract'

const gate = getGateById('beast-01')
const stage = gate.days[0]
const fields = {
  situation: 'Yesterday at my desk.',
  action: 'I turned off notifications and worked for twenty minutes.',
  difficulty: 'I felt distracted.',
  outcome: 'I finished two pages.',
  reflection: 'Putting my phone away helped.',
}

const makeInput = (options = {}) => createSemanticInput({
  gateId: gate.id,
  stageId: stage.id,
  fields,
  ...options,
})

const makeOutput = (overrides = {}) => ({
  schemaVersion: SEMANTIC_OUTPUT_VERSION,
  action: {
    status: 'COMPLETED',
    evidence: [{ field: 'action', quote: 'I turned off notifications' }],
  },
  requirements: [],
  ...overrides,
})

const errorCodes = (result) => result.errors.map((error) => error.code)
const freezeDeep = (value) => {
  Object.values(value).forEach((child) => {
    if (child && typeof child === 'object' && !Object.isFrozen(child)) freezeDeep(child)
  })
  return Object.freeze(value)
}

describe('semantic contract', () => {
  it('uses the existing domain enum exports without redefining them', () => {
    expect(ACTION_STATUSES).toEqual(['COMPLETED', 'ATTEMPTED', 'NOT_STARTED', 'SUCCESSFUL_RESISTANCE', 'UNCLEAR'])
    expect(EVIDENCE_TYPES).toEqual(['situation', 'action', 'difficulty', 'outcome', 'reflection'])
  })

  it('builds provider-independent input from canonical Gate/stage context and normalized known fields', () => {
    const result = makeInput({ fields: { ...fields, extra: 'not supported' } })
    expect(result.valid).toBe(false)
    expect(errorCodes(result)).toContain('UNSUPPORTED_FIELD')

    const valid = makeInput()
    expect(valid.valid).toBe(true)
    expect(valid.input).toEqual({
      schemaVersion: 'semantic-input-v1',
      context: {
        gate: {
          id: gate.id,
          name: gate.name,
          characteristic: gate.characteristic,
          capability: gate.capability,
          principle: gate.principle,
        },
        stage: {
          id: stage.id,
          phase: stage.phase,
          objective: stage.objective,
          task: stage.task,
        },
      },
      fields,
    })
    expect(Object.isFrozen(valid.input)).toBe(true)
    expect(valid.input).not.toHaveProperty('playerId')
    expect(valid.input).not.toHaveProperty('rewards')
  })

  it('trusts only the exact input object created by the semantic input builder', () => {
    const input = makeInput().input
    const clone = { ...input }
    const frozenClone = freezeDeep(structuredClone(input))
    const reconstructed = JSON.parse(JSON.stringify(input))

    expect(isTrustedSemanticInput(input)).toBe(true)
    expect(isTrustedSemanticInput(clone)).toBe(false)
    expect(isTrustedSemanticInput(frozenClone)).toBe(false)
    expect(isTrustedSemanticInput(reconstructed)).toBe(false)
  })

  it('rejects unknown Gate and non-member stage references', () => {
    expect(createSemanticInput({ gateId: 'beast-99', stageId: stage.id, fields }).errors)
      .toContainEqual({ code: 'INVALID_GATE_REFERENCE', path: '$.gateId' })
    expect(createSemanticInput({ gateId: gate.id, stageId: 'beast-01-boss', fields }).errors)
      .toContainEqual({ code: 'INVALID_STAGE_REFERENCE', path: '$.stageId' })
  })

  it('rejects caller-supplied registry definitions until a trusted production registry exists', () => {
    const result = makeInput({ registry: { registryVersion: 'gate-requirements-v1', requirements: [] } })
    expect(result.valid).toBe(false)
    expect(errorCodes(result)).toContain('UNSUPPORTED_FIELD')
  })

  it('normalizes valid categorical output and source-grounded evidence', () => {
    const input = makeInput()
    const result = normalizeSemanticOutput(makeOutput(), input.input)
    expect(result.valid).toBe(true)
    expect(result.value).toEqual({
      schemaVersion: SEMANTIC_OUTPUT_VERSION,
      action: {
        status: 'COMPLETED',
        evidence: [{ field: 'action', quote: 'I turned off notifications' }],
      },
      requirements: [],
    })
  })

  it('rejects invalid action enums and every unsupported requirement reference', () => {
    const input = makeInput()
    const invalidAction = normalizeSemanticOutput(makeOutput({
      action: { status: 'ACCEPTED', evidence: [{ field: 'action', quote: 'I turned off notifications' }] },
    }), input.input)
    expect(errorCodes(invalidAction)).toContain('INVALID_ACTION_STATUS')

    const requirement = normalizeSemanticOutput(makeOutput({
      requirements: [{ requirementId: 'invented-requirement' }],
    }), input.input)
    expect(errorCodes(requirement)).toContain('UNSUPPORTED_REQUIREMENT_REFERENCE')
  })

  it('rejects missing required output fields and malformed nested structures', () => {
    const input = makeInput().input
    const missing = normalizeSemanticOutput({
      schemaVersion: SEMANTIC_OUTPUT_VERSION,
      action: { status: 'COMPLETED', evidence: [{ field: 'action', quote: 'I turned off notifications' }] },
    }, input)
    expect(errorCodes(missing)).toContain('INVALID_ARRAY')

    const malformed = normalizeSemanticOutput(makeOutput({
      action: { status: 'COMPLETED', evidence: 'not-an-array' },
      requirements: [null],
    }), input)
    expect(errorCodes(malformed)).toContain('INVALID_ARRAY')
    expect(errorCodes(malformed)).toContain('UNSUPPORTED_REQUIREMENT_REFERENCE')
  })

  it('returns an explicit validation failure for malformed semantic input instead of throwing', () => {
    let result
    expect(() => {
      result = normalizeSemanticOutput(makeOutput(), null)
    }).not.toThrow()
    expect(result.valid).toBe(false)
    expect(errorCodes(result)).toContain('INVALID_SEMANTIC_INPUT')

    const malformed = JSON.parse(JSON.stringify(makeInput().input))
    malformed.registryContext = [null]
    expect(() => {
      result = normalizeSemanticOutput(makeOutput(), malformed)
    }).not.toThrow()
    expect(result.valid).toBe(false)
    expect(errorCodes(result)).toContain('INVALID_SEMANTIC_INPUT')
  })

  it('rejects fabricated quotations', () => {
    const input = makeInput().input
    const fabricated = normalizeSemanticOutput(makeOutput({
      action: { status: 'COMPLETED', evidence: [{ field: 'action', quote: 'I meditated for two hours' }] },
    }), input)
    expect(errorCodes(fabricated)).toContain('UNSUPPORTED_EVIDENCE')
  })

  it('rejects all requirement references and cannot use a cloned semantic input as trusted context', () => {
    const input = makeInput().input
    const unsupported = normalizeSemanticOutput(makeOutput({
      requirements: [{ requirementId: 'beast-01-stage-1-action' }],
    }), input)
    expect(errorCodes(unsupported)).toContain('UNSUPPORTED_REQUIREMENT_REFERENCE')

    const clonedInput = JSON.parse(JSON.stringify(input))
    const cloned = normalizeSemanticOutput(makeOutput(), clonedInput)
    expect(cloned.valid).toBe(false)
    expect(errorCodes(cloned)).toContain('INVALID_SEMANTIC_INPUT')
  })

  it('requires source evidence for non-unclear action status', () => {
    const noActionQuote = normalizeSemanticOutput(makeOutput({
      action: { status: 'ATTEMPTED', evidence: [] },
    }), makeInput().input)
    expect(errorCodes(noActionQuote)).toContain('UNSUPPORTED_ACTION_STATUS')
  })

  it('rejects score, decision, reward, and progression fields and produces no such output', () => {
    const input = makeInput().input
    const result = normalizeSemanticOutput(makeOutput({
      decision: 'ACCEPTED',
      dimensions: { actionSpecificity: 100 },
      confidence: 1,
      xp: 999,
      resources: { mp: 999 },
      unlockGate: true,
    }), input)
    expect(errorCodes(result)).toContain('UNSUPPORTED_FIELD')

    const normalized = normalizeSemanticOutput(makeOutput(), input).value
    expect(Object.keys(normalized)).toEqual(['schemaVersion', 'action', 'requirements'])
    expect(normalized).not.toHaveProperty('decision')
    expect(normalized).not.toHaveProperty('dimensions')
    expect(normalized).not.toHaveProperty('xp')
    expect(normalized).not.toHaveProperty('progression')
  })

  it('rejects repeated evidence and preserves exact Unicode and whitespace matching', () => {
    const input = createSemanticInput({
      gateId: gate.id,
      stageId: stage.id,
      fields: {
        situation: 'Yesterday at the desk.',
        action: 'I used café\tand tea.',
      },
    }).input
    const duplicate = normalizeSemanticOutput(makeOutput({
      action: {
        status: 'COMPLETED',
        evidence: [
          { field: 'action', quote: 'café\tand' },
          { field: 'action', quote: 'café\tand' },
        ],
      },
    }), input)
    expect(errorCodes(duplicate)).toContain('DUPLICATE_EVIDENCE')

    const alteredWhitespace = normalizeSemanticOutput(makeOutput({
      action: { status: 'COMPLETED', evidence: [{ field: 'action', quote: 'café and' }] },
    }), input)
    expect(errorCodes(alteredWhitespace)).toContain('UNSUPPORTED_EVIDENCE')

    const alteredUnicode = normalizeSemanticOutput(makeOutput({
      action: { status: 'COMPLETED', evidence: [{ field: 'action', quote: 'cafe\u0301' }] },
    }), input)
    expect(errorCodes(alteredUnicode)).toContain('UNSUPPORTED_EVIDENCE')

    const wrongField = normalizeSemanticOutput(makeOutput({
      action: { status: 'COMPLETED', evidence: [{ field: 'action', quote: 'Yesterday at the desk.' }] },
    }), input)
    expect(errorCodes(wrongField)).toContain('UNSUPPORTED_EVIDENCE')
  })

  it('sorts quotes with a deterministic UTF-16 code-unit order', () => {
    const input = createSemanticInput({
      gateId: gate.id,
      stageId: stage.id,
      fields: { action: 'z ä A 😀 \uE000' },
    }).input
    const result = normalizeSemanticOutput(makeOutput({
      action: {
        status: 'COMPLETED',
        evidence: [
          { field: 'action', quote: 'ä' },
          { field: 'action', quote: 'z' },
          { field: 'action', quote: 'A' },
          { field: 'action', quote: '😀' },
          { field: 'action', quote: '\uE000' },
        ],
      },
    }), input)
    expect(result.valid).toBe(true)
    expect(result.value.action.evidence.map((item) => item.quote)).toEqual(['A', 'z', 'ä', '😀', '\uE000'])
  })

  it('is deterministic and does not mutate provider output or the submitted fields', () => {
    const input = makeInput()
    const raw = makeOutput({
      action: {
        status: 'COMPLETED',
        evidence: [
          { field: 'outcome', quote: 'I finished two pages.' },
          { field: 'action', quote: 'I turned off notifications' },
        ],
      },
    })
    const rawBefore = JSON.stringify(raw)
    const fieldsBefore = JSON.stringify(fields)
    const first = normalizeSemanticOutput(raw, input.input)
    const second = normalizeSemanticOutput(raw, input.input)

    expect(first).toEqual(second)
    expect(first.value.action.evidence.map((item) => item.field)).toEqual(['action', 'outcome'])
    expect(JSON.stringify(raw)).toBe(rawBefore)
    expect(JSON.stringify(fields)).toBe(fieldsBefore)
  })
})
