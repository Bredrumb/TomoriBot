export function isIdentityImpersonation(flags: { isUserImpersonation?: boolean; replyAsPersona?: boolean }): boolean {
  return flags.isUserImpersonation === true && flags.replyAsPersona !== true;
}
