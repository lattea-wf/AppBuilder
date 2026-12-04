/**
 * 校验逻辑统一放在 @shared/validate，主进程与渲染进程共用同一套规则，
 * 避免「界面放行、后端拒绝」的不一致。
 */
export {
  validateAppName,
  validateConfig,
  validateDomain,
  validatePackageName,
  validateUrl,
  validateVersionName,
  derivePackageName,
  type ValidationIssue
} from '@shared/validate'
