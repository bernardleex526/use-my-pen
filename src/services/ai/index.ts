/**
 * Public barrel for `src/services/ai` — shared contract with `ui-studio`.
 */

export {
  BUILTIN_PERSONAS,
  ANTI_GHOSTWRITING_GUARDRAIL,
  extractGlossaryTerms,
  buildContextBlock,
} from './prompts';

export {
  runChapterCritique,
  runRoundtableCritique,
  runOutlineDebate,
  runFollowUpChat,
  runSelectionCritique,
} from './editorial';

export {
  transcribeAndPolishAudio,
  AudioRecorderController,
} from './voice';

export {
  runResearchQuery,
} from './research';
