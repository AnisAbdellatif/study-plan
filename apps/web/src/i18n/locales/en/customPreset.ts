import type { customPreset as de } from '../de/customPreset.ts'
import type { Messages } from '../types.ts'

export const customPreset = {
  copied: 'Copied',
  copyFailed: 'Copying didn’t work. Select the text and copy it yourself.',
  describe: {
    heading: '1. Describe your programme',
    university: 'University',
    programme: 'Degree programme',
    degree: 'Degree',
    poVersion: 'Examination regulations version (optional)',
    poVersionHint: 'e.g. PO 2024',
    generate: 'Create prompt',
    regenerate: 'Update prompt',
    changed: 'You changed your details. Update the prompt so it matches them.',
  },
  prompt: {
    heading: '2. Give the prompt to a language model',
    stepCopy: 'Copy the prompt or download it as a file.',
    stepOpen:
      'Open a language model of your choice that can read PDFs, for example ChatGPT, Claude, Gemini or Le Chat.',
    stepAttach:
      'Attach the examination regulations (Prüfungsordnung, with amendments and annexes) and the module handbook (Modulkatalog or Modulhandbuch), plus the recommended study plan if it’s a separate document.',
    stepSend: 'Send the prompt.',
    stepAnswer:
      'Download the JSON file if the language model created one and load it below with “Load answer file”. Otherwise copy the complete answer and paste it below.',
    label: 'Prompt',
    copy: 'Copy prompt',
    download: 'Download as file',
    english:
      'The prompt is in English on purpose, because language models follow English instructions most reliably. Names and texts still stay in the language of your documents.',
    privacy:
      'The study planner doesn’t send anything to a language model. You choose the model yourself. Check its privacy terms before you upload documents.',
  },
  answer: {
    heading: '3. Paste the answer',
    label: 'Answer from the language model',
    loadFile: 'Load answer file',
    fileHint:
      'If the language model created a file (usually programme.json), load it here instead of pasting the answer. University and programme then come from step 1.',
    fileInput: 'Choose a file with the answer',
    fileError: 'The file couldn’t be read.',
    check: 'Check answer',
  },
  errors: {
    title: 'The answer doesn’t fit yet',
    empty: 'The answer field is empty. Paste the complete answer from the language model.',
    no_json:
      'The answer doesn’t contain any JSON. Maybe the language model asked a question or couldn’t read the documents. Read its answer and ask it to provide the JSON.',
    invalid_json:
      'The JSON in the answer is broken, for example incomplete or missing quotes. Often the answer was cut off midway.',
    invalid_preset: 'The JSON doesn’t match the expected structure.',
    technicalDetails: 'Technical details:',
    more_one: 'and {{count}} more',
    more_other: 'and {{count}} more',
    report: 'Error report to select and copy',
    copyReport: 'Copy error report for the language model',
    reportHint: 'Send the error report in the same chat and paste the new answer above.',
  },
  preview: {
    title: 'The answer fits',
    intro: 'This is what the language model read from your documents:',
    programme: 'Degree programme',
    degree: 'Degree',
    university: 'University',
    poVersion: 'Examination regulations',
    handbookVersion: 'Module handbook',
    standardSemesters: 'Standard period of study',
    semesterCount_one: '{{count}} semester',
    semesterCount_other: '{{count}} semesters',
    totalCredits: 'Total credits',
    modules: 'Modules',
    moduleCount_one: '{{count}} module: {{graded}} graded, {{ungraded}} ungraded',
    moduleCount_other: '{{count}} modules: {{graded}} graded, {{ungraded}} ungraded',
    details: 'Module descriptions',
    detailsCount_one: '{{count}} of {{total}} modules have details from the module handbook',
    detailsCount_other: '{{count}} of {{total}} modules have details from the module handbook',
    areas: 'Areas',
    areaMin: '{{name}}: at least {{min}} {{label}}',
    areaRange: '{{name}}: {{min}} to {{max}} {{label}}',
    areaChoice: 'Pick one of: {{areas}}',
    areaChoiceOptional: 'Pick at most one of: {{areas}}',
    rounding: 'Final grade',
    examRules: 'Exams',
    withdrawal_one: 'Withdrawal up to {{count}} day before the exam',
    withdrawal_other: 'Withdrawal up to {{count}} days before the exam',
    attempts_one: '{{count}} attempt per exam',
    attempts_other: '{{count}} attempts per exam',
    warningsTitle: 'Please check',
    notes: 'Notes from the language model',
    checkHint:
      'Compare the result with your examination regulations. If something is wrong, describe the mistake to the language model in the same chat and paste the corrected answer above again.',
    downloadTemplate: 'Download template (JSON)',
  },
  warnings: {
    modules_without_area_one: '{{count}} module doesn’t belong to any area: {{codes}}',
    modules_without_area_other: '{{count}} modules don’t belong to any area: {{codes}}',
    modules_without_semester_one:
      '{{count}} module has no recommended semester and ends up under “Not planned”: {{codes}}',
    modules_without_semester_other:
      '{{count}} modules have no recommended semester and end up under “Not planned”: {{codes}}',
    modules_without_details_one: '{{count}} module has no details from the module handbook: {{codes}}',
    modules_without_details_other: '{{count}} modules have no details from the module handbook: {{codes}}',
    not_in_average_one:
      '{{count}} graded module is missing from the grade calculation and doesn’t count towards the average: {{codes}}',
    not_in_average_other:
      '{{count}} graded modules are missing from the grade calculation and don’t count towards the average: {{codes}}',
  },
  replace: {
    title: 'Replace this preset?',
    description:
      'The preset {{name}} gets the data from the file “{{file}}”. This can’t be undone. Existing plans stay as they are.',
    confirm: 'Replace',
  },
  create: {
    heading: '4. Create the plan',
    submit: 'Create plan',
  },
  update: {
    title: 'Update programme data',
    back: 'Back to your plan',
    intro:
      'Here a language model reads the current documents of your programme again. Before your plan changes, you see exactly what changes. Use this, for example:',
    whenNewPo: 'when new examination regulations apply to you,',
    whenHandbook: 'when the module handbook was updated,',
    whenCorrection: 'when something in your plan was read incorrectly.',
    describeIntro: 'These details come from your plan “{{plan}}”. Correct them if something changed.',
    poVersionHint:
      'Currently: {{poVersion}}. Leave the field empty and the language model takes the version from the new documents.',
    promptNote:
      'The prompt lists the modules of your plan. The language model keeps their module numbers so your results carry over.',
    changesHeading: '4. Review the changes',
    kept: 'Grades, placements and exam dates are kept wherever they still fit.',
    noChanges: 'This answer doesn’t change anything in your plan.',
    submit: 'Update plan',
    confirmTitle: 'Update your plan?',
    confirmDescription:
      'Your plan switches to the new programme data. Export it first if you want to keep the current version.',
    confirm: 'Update',
    announced: 'Plan updated to {{poVersion}}',
  },
} satisfies Messages<typeof de>
