import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createPlanFromPreset, planSchema } from '../plan/plan.ts'
import { moduleDetailsSchema, presetSchema } from '../schema/preset.ts'
import { buildExtractionPrompt } from './prompt.ts'
import { describeIssuesForLlm, extractJson, parseCustomPreset, slugify } from './response.ts'

const input = {
  universityName: 'Technische Universität Musterstadt',
  programmeName: 'Wirtschaftsinformatik',
  degree: 'msc',
  poVersion: 'PO 2025',
} as const

const example = JSON.parse(
  readFileSync(new URL('../../examples/informatik-bsc-example.json', import.meta.url), 'utf8'),
) as Record<string, unknown>

const withDetails = {
  ...example,
  modules: (example.modules as Record<string, unknown>[]).map((module, index) =>
    index === 0
      ? {
          ...module,
          details: {
            englishName: 'Programming Basics',
            responsible: ['Prof. Dr. Ada Lovelace'],
            languages: ['deutsch'],
            sws: 4,
            courses: [
              { type: 'Vorlesung', sws: 2 },
              { type: 'Übung', sws: 2 },
            ],
            workload: { totalHours: 240 },
            examForms: ['Klausur (90 Min.)'],
            literature: ['Knuth: The Art of Computer Programming'],
            additionalFields: [{ label: 'Prüfungsnummer', value: '1234' }],
          },
        }
      : module,
  ),
}

describe('extraction prompt', () => {
  const prompt = buildExtractionPrompt(input)

  it('names the programme and asks for one JSON object validated by the real schema', () => {
    expect(prompt).toContain('- University: Technische Universität Musterstadt')
    expect(prompt).toContain('- Degree: Master of Science (M.Sc.)')
    expect(prompt).toContain('- Examination regulations version: PO 2025')
    expect(prompt).toContain('save the JSON object as a downloadable file named `programme.json`')
    expect(prompt).toContain(
      'If you cannot create files, reply with exactly one JSON object in a single ```json code block',
    )
    const schemaBlock = prompt.slice(
      prompt.lastIndexOf('```json') + '```json'.length,
      prompt.lastIndexOf('```'),
    )
    const schema = JSON.parse(schemaBlock) as { properties: Record<string, unknown> }
    expect(Object.keys(schema.properties)).toEqual(
      expect.arrayContaining(['gradeRules', 'modules', 'examRules']),
    )
  })

  it('covers every planner feature and every module detail field', () => {
    for (const term of [
      'withdrawalDaysBeforeExam',
      'maxAttempts',
      'retakePassedExams',
      'supplementaryExamOnLastAttempt',
      'typicalSemester',
      'prerequisites',
      'anyOf',
      'requiresCredits',
      'elective',
      'internship',
      'alternativeGroup',
      'Betriebspraktikum',
      'codesAreOfficial',
      'allowedValues',
      'standardGrades',
      'finalRounding',
      'dropWorst',
      'keepBest',
      'roundResult',
      'factor',
      'areas',
    ]) {
      expect(prompt, term).toContain(term)
    }
    const detailFields = Object.keys(moduleDetailsSchema.shape)
    for (const field of detailFields) expect(prompt, field).toContain(`\`${field}\``)
  })

  it('contains an example that is itself a valid preset', () => {
    const exampleBlock = prompt.slice(prompt.indexOf('# Example'), prompt.indexOf('# JSON Schema'))
    const json = extractJson(exampleBlock)
    expect(json).not.toBeNull()
    expect(presetSchema.safeParse(JSON.parse(json ?? '')).success).toBe(true)

    // It keeps the rules the prompt states: every module in an area, every counted grade in the calculation.
    const result = parseCustomPreset(json ?? '', null, 'x')
    if (!result.success) throw new Error('the example is no valid answer')
    expect(result.notInAverage).toBeUndefined()
    expect(result.warnings.map((warning) => warning.kind)).not.toContain('modules_without_area')
  })
})

describe('update prompt', () => {
  it('asks to keep the codes of the current plan when updating', () => {
    const prompt = buildExtractionPrompt(input, {
      existingModules: [
        { code: 'INF-101', name: 'Grundlagen der Programmierung' },
        { code: 'MAT-101', name: 'Lineare Algebra I' },
      ],
    })
    expect(prompt).toContain('# Existing plan')
    expect(prompt).toContain('- `MAT-101`: Lineare Algebra I')
    expect(prompt).toContain('Keep exactly these codes for modules that continue')
    expect(prompt.indexOf('# Existing plan')).toBeLessThan(prompt.indexOf('# Output format'))
  })

  it('has no update section for a new programme', () => {
    expect(buildExtractionPrompt(input)).not.toContain('# Existing plan')
  })
})

describe('LLM answer', () => {
  it('finds the JSON in a fenced answer with chatter around it and applies the student input', () => {
    const answer = `Here is the result:\n\n\`\`\`json\n${JSON.stringify({ ...withDetails, transitions: [] })}\n\`\`\`\nLet me know!`
    const result = parseCustomPreset(answer, input, 'AB12')
    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.preset.id).toBe('custom/wirtschaftsinformatik-msc-ab12')
    expect(result.preset.university).toEqual({
      slug: 'technische-universitaet-musterstadt',
      name: 'Technische Universität Musterstadt',
    })
    expect(result.preset.programme).toEqual({
      slug: 'wirtschaftsinformatik-msc',
      name: 'Wirtschaftsinformatik',
      degree: 'msc',
    })
    expect(result.preset.poVersion).toBe('PO 2025')
    expect('transitions' in result.preset).toBe(false)
    expect(result.preset.modules[0]?.details?.courses).toHaveLength(2)
    expect(result.warnings).toContainEqual({
      kind: 'modules_without_details',
      codes: expect.arrayContaining(['INF-102']),
    })
  })

  it('accepts bare JSON and keeps the LLM PO version when the student gave none', () => {
    const result = parseCustomPreset(JSON.stringify(example), { ...input, poVersion: '' }, 'x')
    expect(result.success && result.preset.poVersion).toBe('PO 2024 (fiktiv)')
  })

  it('explains empty input, missing JSON and broken JSON', () => {
    expect(parseCustomPreset('  ', input, 'x')).toMatchObject({ success: false, reason: 'empty' })
    expect(parseCustomPreset('Sorry, I cannot read the PDF.', input, 'x')).toMatchObject({
      success: false,
      reason: 'no_json',
    })
    const broken = parseCustomPreset('```json\n{"modules": [1,]}\n```', input, 'x')
    expect(broken).toMatchObject({ success: false, reason: 'invalid_json' })
  })

  it('lists schema problems with paths and turns them into a follow-up for the LLM', () => {
    const modules = structuredClone(example.modules) as Record<string, unknown>[]
    modules[1] = { ...modules[1], credits: 'acht' }
    const result = parseCustomPreset(JSON.stringify({ ...example, modules }), input, 'x')
    expect(result.success).toBe(false)
    if (result.success) return
    expect(result.reason).toBe('invalid_preset')
    expect(result.issues.map((issue) => issue.path)).toContain('modules[1].credits')
    const followUp = describeIssuesForLlm(result)
    expect(followUp).toContain('- modules[1].credits:')
    expect(followUp).toContain('complete corrected JSON object')
  })

  it('names graded modules the grade calculation leaves out', () => {
    expect(parseCustomPreset(JSON.stringify(example), input, 'x')).not.toHaveProperty('notInAverage')
    const extra = { ...(example.modules as Record<string, unknown>[])[0], code: 'NEU-1' }
    const result = parseCustomPreset(
      JSON.stringify({ ...example, modules: [...(example.modules as unknown[]), extra] }),
      input,
      'x',
    )
    expect(result).toMatchObject({ success: true, notInAverage: ['NEU-1'] })
  })

  it('rejects codes the planner reserves and modules that require themselves', () => {
    const [first, ...others] = structuredClone(example.modules) as Record<string, unknown>[]
    const extra = { ...first, code: 'placeholder-wp1' }
    const own = { ...first, prerequisites: [{ anyOf: [first?.code, others[0]?.code] }] }
    const result = parseCustomPreset(
      JSON.stringify({ ...example, modules: [own, ...others, extra] }),
      input,
      'x',
    )
    expect(result).toMatchObject({
      success: false,
      reason: 'invalid_preset',
      issues: [{ path: 'modules[0].prerequisites' }, { path: `modules[${others.length + 1}].code` }],
    })
  })

  it('makes a plan that opens again when a text of the answer is blank', () => {
    const [first, ...others] = structuredClone(example.modules) as Record<string, unknown>[]
    const modules = [{ ...first, details: { remarks: ' ', content: 'Inhalt' } }, ...others]
    const result = parseCustomPreset(JSON.stringify({ ...example, modules }), input, 'x')
    if (!result.success) throw new Error('expected a preset')
    const plan = createPlanFromPreset(result.preset, {
      id: 'p',
      startTerm: { season: 'winter', year: 2026 },
      now: new Date('2026-09-13T10:00:00Z'),
    })
    expect(planSchema.safeParse(plan).success).toBe(true)
    expect(plan.modules[0]?.details).toEqual({ content: 'Inhalt' })
  })

  it('slugifies German names', () => {
    expect(slugify('Leibniz Universität Hannover', 'u')).toBe('leibniz-universitaet-hannover')
    expect(slugify('!!!', 'fallback')).toBe('fallback')
  })
})
