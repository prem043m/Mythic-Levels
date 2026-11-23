import { getGateById } from '@/data/catalog'
import { ACTION_STATUSES, EVIDENCE_TYPES } from '@/data/requirements/schemaV1'

export const SEMANTIC_INPUT_VERSION = 'semantic-input-v1'
export const SEMANTIC_OUTPUT_VERSION = 'semantic-output-v1'

const INPUT_KEYS = new Set(['gateId', 'stageId', 'fields'])
const OUTPUT_KEYS = new Set(['schemaVersion', 'action', 'requirements'])
const ACTION_KEYS = new Set(['status', 'evidence'])
const EVIDENCE_KEYS = new Set(['field', 'quote'])
const trustedInputs = new WeakSet()

export const isTrustedSemanticInput = (input) => trustedInputs.has(input)

const isRecord = (value) => value !== null
  && typeof value === 'object'
  && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key)
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0

function addError(errors, code, path) {
  errors.push({ code, path })
}

function checkKeys(value, allowed, errors, path) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) addError(errors, 'UNSUPPORTED_FIELD', `${path}.${key}`)
  }
}

function checkArray(value, errors, path) {
  if (!Array.isArray(value)) {
    addError(errors, 'INVALID_ARRAY', path)
    return false
  }
  for (let index = 0; index < value.length; index += 1) {
    if (!hasOwn(value, index)) addError(errors, 'SPARSE_ARRAY_ENTRY', `${path}[${index}]`)
  }
  return true
}

function freezeDeep(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freezeDeep)
    Object.freeze(value)
  }
  return value
}

function validateInputFields(fields, errors) {
  if (!isRecord(fields)) {
    addError(errors, 'INVALID_FIELDS', '$.fields')
    return {}
  }
  checkKeys(fields, new Set(EVIDENCE_TYPES), errors, '$.fields')
  const normalized = {}
  for (const [field, value] of Object.entries(fields)) {
    if (!EVIDENCE_TYPES.includes(field)) continue
    if (!isNonEmptyString(value)) {
      addError(errors, 'INVALID_FIELD_VALUE', `$.fields.${field}`)
      continue
    }
    normalized[field] = value
  }
  if (Object.keys(normalized).length === 0) addError(errors, 'MISSING_FIELDS', '$.fields')
  return normalized
}

/**
 * Builds a provider-independent request using canonical catalog context.
 */
export function createSemanticInput(options) {
  const errors = []
  if (!isRecord(options)) {
    return { valid: false, errors: [{ code: 'INVALID_INPUT', path: '$' }] }
  }
  checkKeys(options, INPUT_KEYS, errors, '$')

  const { gateId, stageId } = options
  const gate = typeof gateId === 'string' ? getGateById(gateId) : null
  if (!gate) addError(errors, 'INVALID_GATE_REFERENCE', '$.gateId')
  const stage = gate?.days.find((day) => day.id === stageId) || null
  if (!stage) addError(errors, 'INVALID_STAGE_REFERENCE', '$.stageId')

  const fields = validateInputFields(options.fields, errors)
  if (errors.length) return { valid: false, errors }

  const input = {
    schemaVersion: SEMANTIC_INPUT_VERSION,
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
  }
  freezeDeep(input)
  trustedInputs.add(input)
  return {
    valid: true,
    input,
  }
}

function normalizeEvidence(rawEvidence, input, allowedEvidenceTypes, errors, path) {
  if (!checkArray(rawEvidence, errors, path)) return []
  const evidence = []
  const seen = new Set()
  rawEvidence.forEach((claim, index) => {
    const claimPath = `${path}[${index}]`
    if (!isRecord(claim)) {
      addError(errors, 'INVALID_EVIDENCE', claimPath)
      return
    }
    checkKeys(claim, EVIDENCE_KEYS, errors, claimPath)
    if (!EVIDENCE_TYPES.includes(claim.field) || !allowedEvidenceTypes.includes(claim.field)) {
      addError(errors, 'INVALID_EVIDENCE_FIELD', `${claimPath}.field`)
      return
    }
    if (!isNonEmptyString(claim.quote)) {
      addError(errors, 'INVALID_QUOTE', `${claimPath}.quote`)
      return
    }
    const source = input.fields[claim.field]
    if (typeof source !== 'string' || !source.includes(claim.quote)) {
      addError(errors, 'UNSUPPORTED_EVIDENCE', `${claimPath}.quote`)
      return
    }
    const key = `${claim.field}\u0000${claim.quote}`
    if (seen.has(key)) {
      addError(errors, 'DUPLICATE_EVIDENCE', claimPath)
      return
    }
    seen.add(key)
    evidence.push({ field: claim.field, quote: claim.quote })
  })
  return evidence.sort((a, b) => {
    const fieldOrder = EVIDENCE_TYPES.indexOf(a.field) - EVIDENCE_TYPES.indexOf(b.field)
    if (fieldOrder !== 0) return fieldOrder
    if (a.quote < b.quote) return -1
    if (a.quote > b.quote) return 1
    return 0
  })
}

/**
 * Validates provider output and returns categorical action facts and exact source citations.
 * Citations establish text provenance, not truth or semantic entailment.
 * Requirement assessments remain disabled until a trusted production registry is available.
 */
export function normalizeSemanticOutput(raw, input) {
  const errors = []
  if (!isTrustedSemanticInput(input)
    || input.schemaVersion !== SEMANTIC_INPUT_VERSION
    || !isRecord(input.fields)) {
    addError(errors, 'INVALID_SEMANTIC_INPUT', '$input')
    return { valid: false, errors }
  }
  if (!isRecord(raw)) {
    addError(errors, 'INVALID_OUTPUT', '$')
    return { valid: false, errors }
  }
  checkKeys(raw, OUTPUT_KEYS, errors, '$')
  if (raw.schemaVersion !== SEMANTIC_OUTPUT_VERSION) {
    addError(errors, 'INVALID_SCHEMA_VERSION', '$.schemaVersion')
  }

  const normalizedAction = { status: null, evidence: [] }
  if (!isRecord(raw.action)) {
    addError(errors, 'INVALID_ACTION', '$.action')
  } else {
    checkKeys(raw.action, ACTION_KEYS, errors, '$.action')
    if (!ACTION_STATUSES.includes(raw.action.status)) {
      addError(errors, 'INVALID_ACTION_STATUS', '$.action.status')
    } else {
      normalizedAction.status = raw.action.status
    }
    normalizedAction.evidence = normalizeEvidence(
      raw.action.evidence,
      input,
      EVIDENCE_TYPES,
      errors,
      '$.action.evidence',
    )
    if (raw.action.status !== 'UNCLEAR' && normalizedAction.evidence.length === 0) {
      addError(errors, 'UNSUPPORTED_ACTION_STATUS', '$.action.evidence')
    }
  }

  if (checkArray(raw.requirements, errors, '$.requirements')) {
    raw.requirements.forEach((_, index) => {
      addError(errors, 'UNSUPPORTED_REQUIREMENT_REFERENCE', `$.requirements[${index}]`)
    })
  }

  if (errors.length) return { valid: false, errors }
  return {
    valid: true,
    value: {
      schemaVersion: SEMANTIC_OUTPUT_VERSION,
      action: normalizedAction,
      requirements: [],
    },
  }
}
