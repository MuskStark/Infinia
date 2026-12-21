/**
 * The built-in `learning` server (specs/happylearning 接口, S-07 R31): the
 * read-only Learning Progress viewer for the enterprise learning platform —
 * configuration and sealed PASSKEY management, progress, the course list and
 * the course detail. Its public surface — the definition factory, the tool
 * plumbing, the reaches-outside declaration and the host KV keys — is
 * exported here and re-exported from the package index as the learning
 * section.
 */

export { LEARNING_CONFIG_KEY, LEARNING_PASSKEY_KEY, handleLearningTool, type LearningToolContext } from './learning-handlers.js'
export {
  createLearningBuiltinDefinition,
  type LearningBuiltinOptions,
} from './learning-server.js'
export {
  LEARNING_APP_MIME,
  LEARNING_RESOURCE_URI,
  LEARNING_SERVER_ID,
  LEARNING_TOOLS,
  LearningToolError,
  learningErrorResult,
  learningReachesOutside,
  ok,
  parseArguments,
  sdkToolOf,
  uiMeta,
  type LearningShellErrorCode,
  type LearningToolAnnotations,
  type LearningToolDefinition,
  type LearningToolInputSchema,
} from './learning-tools.js'
