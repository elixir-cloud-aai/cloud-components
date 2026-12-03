/**
 * Public helpers of the GA4GH IO Schema support (`@elixir-cloud/wes/utils`):
 * schema checks and their validator, file reference checks, and how
 * descriptions are rendered.
 */
export {
  checkIoSchema,
  getIoSchemaValidator,
  setIoSchemaValidator,
  PROFILE_ID,
} from "../io-schema/validator.js";
export type {
  InputsValidator,
  IoSchemaCheck,
  IoSchemaValidator,
  ValidationError,
} from "../io-schema/validator.js";
export {
  checkFileValue,
  checkOutputUri,
  DEFAULT_ALLOWED_SCHEMES,
} from "../io-schema/files.js";
export {
  getDescriptionFormat,
  setDescriptionFormat,
} from "../io-schema/descriptions.js";
export type { DescriptionFormat } from "../io-schema/descriptions.js";
export { PROFILE_COMMIT, PROFILE_VERSION } from "../io-schema/profile.js";
